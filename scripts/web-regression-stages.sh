#!/usr/bin/env bash
# 在 ai-test Docker 容器内按「依赖安装 → 浏览器预检 → 用例执行」运行，工作目录为被测源码根。
# 阶段命令是正式入口的一部分，不接受环境变量替换。
set -uo pipefail

log() { echo "[web-regression] $*"; }

export_artifacts() {
  local dest=${AI_TEST_ARTIFACTS:-}
  [[ -n $dest ]] || return 0
  cp -R packages/app/test-results "$dest/" 2>/dev/null || true
  cat /sys/fs/cgroup/memory.peak > "$dest/memory-peak.txt" 2>/dev/null || true
  cat /sys/fs/cgroup/memory.events > "$dest/memory-events.txt" 2>/dev/null || true
}
trap export_artifacts EXIT

# 每 10 秒记录进程内存与 cgroup 用量，OOM（exit 137）时可定位占用者。
sample_memory() {
  local dest=${AI_TEST_ARTIFACTS:-}
  [[ -n $dest ]] || return 0
  while sleep 10; do
    {
      echo "== $(date +%T) cgroup=$(cat /sys/fs/cgroup/memory.current 2>/dev/null) anon=$(awk '/^anon /{print $2}' /sys/fs/cgroup/memory.stat 2>/dev/null)"
      ps -eo pid,rss,args --sort=-rss 2>/dev/null | head -8 | cut -c1-160
    } >> "$dest/process-memory.log"
  done
}
sample_memory &
sampler=$!
trap 'kill $sampler 2>/dev/null; export_artifacts' EXIT

# 以 npm 日志按 tarball URL 区分：经网络下载（fetch GET）与仅由缓存提供（只有 cache hit、无 fetch）。
# 只输出个数，不含耗时。冷启动时刚写入缓存的包会在同次安装内再被读到，因此不能把 hit 行直接当作复用。
npm_cache_evidence() {
  local dir=${NPM_LOGS_DIR:-/tmp/npm-logs} t fetched hits reused
  t=$(mktemp -d)
  cat "$dir"/*.log 2>/dev/null | grep -E 'http fetch GET .*\.tgz' | grep -oE 'https?://[^ ]+\.tgz' | sort -u > "$t/fetched"
  cat "$dir"/*.log 2>/dev/null | grep -E 'http cache .*\.tgz.*\(cache hit\)' | grep -oE 'https?://[^ ]+\.tgz' | sort -u > "$t/hits"
  fetched=$(wc -l < "$t/fetched" | tr -d ' ')
  reused=$(comm -13 "$t/fetched" "$t/hits" | wc -l | tr -d ' ')
  log "npm-cache evidence: network_tarballs=$fetched cache_only_tarballs=$reused"
  rm -rf "$t"
}

install_stage() {
  # ai-test 工作区不含 .git，而上游 prepare 脚本 (lefthook install) 需要 git 仓库。
  git init -q &&
    { npm_config_logs_dir=${NPM_LOGS_DIR:-/tmp/npm-logs} npm ci --no-audit --no-fund --loglevel=http; npm_ci=$?; npm_cache_evidence; [[ $npm_ci == 0 ]]; } &&
    npm run build:server &&
    npm run build:app-deps &&
    limit_metro_workers
}

# 默认 3g 容器预算下，Metro 按宿主核数（16）启动转换进程，预热后常驻并与 daemon、
# 浏览器一同触发 cgroup OOM（run 20261201-010316-00c178，exit 137）。只在一次性工作区
# 副本中把 Metro 限为 1 个 worker，不改变被测产品代码与共享预算。
limit_metro_workers() {
  local cfg=packages/app/metro.config.cjs
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    const text = fs.readFileSync(file, "utf8");
    const next = text.replace(/^module\.exports = config;$/m, "config.maxWorkers = 1;\nmodule.exports = config;");
    if (next === text) process.exit(1);
    fs.writeFileSync(file, next);
  ' "$cfg"
}

preflight_stage() {
  cd packages/app || return 1
  log "playwright $(npx --no-install playwright --version)"
  npx --no-install playwright install chromium || return 1
  # 实际启动并加载页面，不以版本字符串或文件存在代替。
  node -e '
    const { chromium } = require("playwright");
    (async () => {
      const browser = await chromium.launch();
      const page = await browser.newPage();
      await page.goto("data:text/html,<title>preflight</title>");
      const title = await page.title();
      console.log("chromium " + browser.version() + " launched, title=" + title);
      await browser.close();
      if (title !== "preflight") process.exit(1);
    })().catch((e) => { console.error(e); process.exit(1); });
  '
}

# Playwright 位置参数是对文件路径的正则（不是 shell glob）。
suite_stage() {
  npm run test:e2e --workspace=@getpaseo/app -- --workers=1 --retries=0 \
    'e2e/browser/(agent-message-submission|composer-attachments|composer-autocomplete|passage-comments|passage-draft-retry)\.spec\.ts$'
}

log "stage=install start (npm ci, build:server, build:app-deps)"
if ! (install_stage); then
  log "stage=install FAILED"
  log "依赖安装失败，未执行浏览器预检与用例"
  exit 1
fi
log "stage=install ok"

log "stage=preflight start (安装并启动锁定 Playwright 配套 Chromium)"
if ! (preflight_stage); then
  log "stage=preflight FAILED"
  log "预检失败，未执行用例"
  exit 1
fi
log "stage=preflight ok"

log "stage=suite start (用例执行, 1 worker, 0 retries)"
suite_stage
code=$?
if [[ $code != 0 ]]; then
  log "stage=suite FAILED exit=$code"
  log "用例执行失败（预检已通过）"
  exit "$code"
fi
log "stage=suite ok"
log "完整套件通过"
