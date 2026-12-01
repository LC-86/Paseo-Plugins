#!/usr/bin/env bash
# 正式 Web 回归入口的行为测试：用可丢弃 fixture 项目（本地 file: 依赖，离线 npm ci）
# 驱动真实的 web-regression-stages.sh，不使用任何覆盖开关。
set -uo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
stages=$repo/scripts/web-regression-stages.sh
tmp=$(mktemp -d)
trap '[[ -n ${KEEP:-} ]] || rm -rf "$tmp"' EXIT
fail=0
check() { if ! eval "$2"; then echo "FAIL: $1"; fail=1; else echo "ok: $1"; fi; }

# make_fixture <dir> <browser: ok|bad> <install: ok|bad> <suite: ok|bad>
make_fixture() {
  local d=$1 browser=$2 install=$3 suite=$4
  mkdir -p "$d/packages/app/test-results" "$d/stub-playwright"
  cat > "$d/package.json" <<JSON
{"name":"fx","private":true,"workspaces":["packages/app"],
 "scripts":{"prepare":"git rev-parse --git-dir >/dev/null","build:server":"echo build:server >> \$FX_LOG","build:app-deps":"echo build:app-deps >> \$FX_LOG"}}
JSON
  cat > "$d/packages/app/package.json" <<JSON
{"name":"@getpaseo/app","private":true,
 "scripts":{"test:e2e":"node suite.js"},
 "devDependencies":{"playwright":"file:../../stub-playwright"}}
JSON
  printf "const config = {};\\n\\nmodule.exports = config;\\n" > "$d/packages/app/metro.config.cjs"
  cat > "$d/packages/app/suite.js" <<JS
const fs = require("fs");
fs.appendFileSync(process.env.FX_LOG, "suite-started\\nargs: " + process.argv.slice(2).join(" ") + "\\n");
fs.writeFileSync("test-results/trace.txt", "trace");
process.exit($([[ $suite == ok ]] && echo 0 || echo 1));
JS
  cat > "$d/stub-playwright/package.json" <<JSON
{"name":"playwright","version":"1.58.2","bin":{"playwright":"cli.js"},"main":"index.js"}
JSON
  printf '#!/usr/bin/env node\nconsole.log(process.argv[2]==="--version"?"Version 1.58.2":"installed "+process.argv.slice(2).join(" "));\n' > "$d/stub-playwright/cli.js"
  if [[ $browser == ok ]]; then
    cat > "$d/stub-playwright/index.js" <<'JS'
exports.chromium = { launch: async () => ({ version: () => "stub", newPage: async () => ({ goto: async () => {}, title: async () => "preflight" }), close: async () => {} }) };
JS
  else
    echo 'exports.chromium = { launch: async () => { throw new Error("cannot launch chromium"); } };' > "$d/stub-playwright/index.js"
  fi
  (cd "$d" && npm install --package-lock-only --offline --no-audit --no-fund >/dev/null 2>&1)
  [[ $install == ok ]] || echo '{"lockfileVersion":3}' > "$d/package-lock.json"
}

run() { # run <name> ; uses $tmp/<name> fixture
  local d=$tmp/$1
  (cd "$d" && NPM_LOGS_DIR=$d/npm-logs FX_LOG=$d/fx.log AI_TEST_ARTIFACTS=$d/artifacts bash "$stages" > "$d/out.log" 2>&1; echo $? > "$d/code")
}

# 1. 成功路径：三阶段顺序、构建顺序、正式参数
make_fixture "$tmp/ok" ok ok ok; mkdir -p "$tmp/ok/artifacts" "$tmp/ok/npm-logs"
# 冷跑：下载后同次安装又读取该包，不算跨运行复用。
printf '%s\n' 'npm http fetch GET 200 https://registry.example/a.tgz 7ms (cache miss)' 'npm http cache a@https://registry.example/a.tgz 0ms (cache hit)' > "$tmp/ok/npm-logs/sample.log"
run ok
check "success exits 0" '[[ $(cat $tmp/ok/code) == 0 ]]'
check "stages in order" 'grep -o "stage=[a-z]* start" $tmp/ok/out.log | tr "\n" " " | grep -q "stage=install start stage=preflight start stage=suite start"'
check "build:server then build:app-deps" '[[ $(grep -E "^build" $tmp/ok/fx.log | tr "\n" " ") == "build:server build:app-deps " ]]'
check "1 worker 0 retries" 'grep -q -- "--workers=1 --retries=0" $tmp/ok/fx.log'
check "success message" 'grep -q "完整套件通过" $tmp/ok/out.log'
check "artifacts exported" '[[ -f $tmp/ok/artifacts/test-results/trace.txt ]]'
# 套件选择：位置参数是正则，必须命中正式文件且不含 shell glob
args=$(grep '^args:' "$tmp/ok/fx.log" | sed 's/^args: //; s/--workers=1 --retries=0//')
sel=$(node -e '
  const args = process.argv[1].trim().split(/\s+/).filter(Boolean);
  const files = ["agent-message-submission","composer-attachments","composer-autocomplete","passage-comments","passage-draft-retry","composer-focus","composer-recall","agent-timeline-resume"].map(n=>"e2e/browser/"+n+".spec.ts");
  const res = args.map(a => new RegExp(a));
  console.log(files.filter(f => res.some(r => r.test(f))).map(f=>f.split("/")[2].replace(".spec.ts","")).join(","));
' "$args")
check "regex positional args select exactly the project files (got: $sel)" '[[ $sel == agent-message-submission,composer-attachments,composer-autocomplete,passage-comments,passage-draft-retry ]]'
check "Metro limited to 1 worker" '[[ $(cd $tmp/ok/packages/app && node -p "require(\"./metro.config.cjs\").maxWorkers") == 1 ]]'
check "no grep subset" '! grep -q -- "--grep" $tmp/ok/fx.log'

# 2. 预检反例：配套浏览器实际无法启动
make_fixture "$tmp/pre" bad ok ok; mkdir "$tmp/pre/artifacts"; run pre
check "preflight failure non-zero" '[[ $(cat $tmp/pre/code) != 0 ]]'
check "preflight message" 'grep -q "预检失败，未执行用例" $tmp/pre/out.log'
check "suite not started" '! grep -q suite-started $tmp/pre/fx.log && ! grep -q "stage=suite" $tmp/pre/out.log'
check "no success message" '! grep -q "完整套件通过" $tmp/pre/out.log'

# 3. 安装反例
make_fixture "$tmp/ins" ok bad ok; mkdir "$tmp/ins/artifacts"; run ins
check "install failure non-zero" '[[ $(cat $tmp/ins/code) != 0 ]]'
check "install stops before preflight" '! grep -q "stage=preflight" $tmp/ins/out.log && ! grep -qs suite-started $tmp/ins/fx.log'

# 4. 业务失败
make_fixture "$tmp/biz" ok ok bad; mkdir -p "$tmp/biz/artifacts" "$tmp/biz/npm-logs"
# 暖跑：同一个 URL 被读取两次，仍然只算一个包。
printf '%s\n' 'npm http cache a@https://registry.example/a.tgz 0ms (cache hit)' 'npm http cache a@https://registry.example/a.tgz 1ms (cache hit)' > "$tmp/biz/npm-logs/sample.log"
run biz
check "suite failure non-zero" '[[ $(cat $tmp/biz/code) != 0 ]]'
check "suite failure located at suite" 'grep -q "stage=suite FAILED" $tmp/biz/out.log && ! grep -q "预检失败" $tmp/biz/out.log && ! grep -q "完整套件通过" $tmp/biz/out.log'
check "artifacts exported on failure" '[[ -f $tmp/biz/artifacts/test-results/trace.txt ]]'

# 5. 调用方环境不能替换正式阶段命令或浏览器
make_fixture "$tmp/env" bad ok ok; mkdir "$tmp/env/artifacts"
(cd "$tmp/env" && FX_LOG=$tmp/env/fx.log AI_TEST_ARTIFACTS=$tmp/env/artifacts WEB_REGRESSION_SUITE_CMD=true WEB_REGRESSION_INSTALL_CMD=true WEB_REGRESSION_PREFLIGHT_EXECUTABLE_OVERRIDE=/bin/true bash "$stages" > "$tmp/env/out.log" 2>&1; echo $? > "$tmp/env/code")
check "env overrides ignored (bad browser still fails)" '[[ $(cat $tmp/env/code) != 0 ]] && ! grep -q "完整套件通过" $tmp/env/out.log'

# 6. 入口不向容器转发 WEB_REGRESSION_*
mkdir "$tmp/bin"; printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "%s/ai-test-args"\n' "$tmp" > "$tmp/bin/ai-test"; chmod +x "$tmp/bin/ai-test"
PATH=$tmp/bin:$PATH WEB_REGRESSION_SUITE_CMD=true "$repo/scripts/web-regression.sh" "$tmp/ok" >/dev/null 2>&1
check "entry does not forward WEB_REGRESSION_*" '! grep -q WEB_REGRESSION "$tmp/ai-test-args" && grep -q -- "--type" "$tmp/ai-test-args"'

# 7. 入口显式请求 ai-test 的 npm 下载缓存，不自带路径或存储
check "entry requests --npm-cache" 'grep -qx -- "--npm-cache" "$tmp/ai-test-args"'
check "entry passes no cache path" '! grep -Eq "npm_config_cache|npm-cache/|-v" "$tmp/ai-test-args"'

# 8. 安装阶段仍执行 npm ci，并输出可核对的缓存命中/未命中计数（不含耗时）
check "install runs npm ci with log dir" 'grep -q "npm ci" "$stages"'
check "cold fetch plus hit is one network tarball" 'grep -Fxq "[web-regression] npm-cache evidence: network_tarballs=1 cache_only_tarballs=0" "$tmp/ok/out.log"'
check "repeated warm hits are one cache-only tarball" 'grep -Fxq "[web-regression] npm-cache evidence: network_tarballs=0 cache_only_tarballs=1" "$tmp/biz/out.log"'
check "npm cache evidence has no timing" '! grep -E "npm-cache evidence" $tmp/ok/out.log | grep -Eq "[0-9]ms"'

exit $fail
