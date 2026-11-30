#!/usr/bin/env bash
# 正式 Web 回归入口：对已 prepare-host 的 Paseo 源码，在一次 ai-test Docker 运行内
# 依次完成 npm ci、Chromium 启动预检、完整套件（1 worker、0 retries）。
set -euo pipefail

if [[ $# != 1 || $1 != /* || ! -d $1 ]]; then
  echo 'Usage: scripts/web-regression.sh <absolute path of prepared host checkout>' >&2
  exit 2
fi

repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
payload=$(base64 < "$repo/scripts/web-regression-stages.sh" | tr -d '\n')
envs=(--env NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=3072}" --env E2E_WORKERS=1)
for name in ${!WEB_REGRESSION_@}; do
  envs+=(--env "$name=${!name}")
done

exec ai-test run --type web --project "$1" --timeout "${WEB_REGRESSION_TIMEOUT:-3000}" "${envs[@]}" -- \
  "echo $payload | base64 -d > /tmp/web-regression-stages.sh && bash /tmp/web-regression-stages.sh"
