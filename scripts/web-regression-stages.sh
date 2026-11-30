#!/usr/bin/env bash
# 在 ai-test Docker 容器内按「依赖安装 → 浏览器预检 → 用例执行」顺序运行。
# 由 scripts/web-regression.sh 传入；各阶段命令可用 WEB_REGRESSION_* 覆盖（仅供验证入口本身）。
set -uo pipefail

app_dir=${WEB_REGRESSION_APP_DIR:-packages/app}
install_cmd=${WEB_REGRESSION_INSTALL_CMD:-npm ci --no-audit --no-fund && npm run build:app-deps}
browser_install_cmd=${WEB_REGRESSION_BROWSER_INSTALL_CMD:-npx --no-install playwright install chromium}
suite_cmd=${WEB_REGRESSION_SUITE_CMD:-npm run test:e2e --workspace=@getpaseo/app -- --workers=1 --retries=0 e2e/browser/agent-message-submission.spec.ts e2e/browser/composer-*.spec.ts}
override=${WEB_REGRESSION_PREFLIGHT_EXECUTABLE_OVERRIDE:-}

log() { echo "[web-regression] $*"; }

stage() {
  local name=$1 label=$2
  shift 2
  log "stage=$name start ($label)"
  bash -c "$1"
  local code=$?
  if [[ $code != 0 ]]; then
    log "stage=$name FAILED exit=$code"
    return "$code"
  fi
  log "stage=$name ok"
}

preflight() {
  cd "$app_dir" || return 1
  log "playwright version: $(npx --no-install playwright --version)"
  bash -c "$browser_install_cmd" || return 1
  if [[ -n $override ]]; then
    log "WARNING: 反例验证：预检使用覆盖的浏览器可执行文件 $override"
  fi
  # 实际启动并加载页面，而不是检查文件或版本字符串。
  WEB_REGRESSION_EXE=$override node -e '
    const { chromium } = require("playwright");
    (async () => {
      const exe = process.env.WEB_REGRESSION_EXE || undefined;
      const browser = await chromium.launch({ executablePath: exe });
      const page = await browser.newPage();
      await page.goto("data:text/html,<title>preflight</title>");
      const title = await page.title();
      console.log("chromium " + browser.version() + " launched, title=" + title);
      await browser.close();
      if (title !== "preflight") process.exit(1);
    })().catch((e) => { console.error(e); process.exit(1); });
  '
}

stage install "npm ci 及依赖构建" "$install_cmd" || {
  log "依赖安装失败，未执行浏览器预检与用例"
  exit 1
}

log "stage=preflight start (安装并启动锁定 Playwright 配套 Chromium)"
if ! (preflight); then
  log "stage=preflight FAILED"
  log "预检失败，未执行用例"
  exit 1
fi
log "stage=preflight ok"

log "stage=suite start (用例执行, 1 worker, 0 retries)"
bash -c "$suite_cmd"
code=$?
if [[ $code != 0 ]]; then
  log "stage=suite FAILED exit=$code"
  log "用例执行失败（预检已通过）"
  exit "$code"
fi
log "stage=suite ok"
log "完整套件通过"
