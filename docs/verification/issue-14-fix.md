# Issue #14 Spec 审查三项修复记录

ai-test 修复提交：`d920a68`（独立 worktree，基线 `4e81abf`）。Paseo 侧基线 `ef15ba2`。

## ① npm 缓存只持久化 `_cacache`

改动：`--npm-cache` 只把 `~/.local/state/ai-test/npm-cache/<哈希>/_cacache` 挂到容器 `/npm-cache/_cacache`（`npm_config_cache=/npm-cache`）。`_npx/`、`_logs/` 等其余目录落在容器临时层；哈希目录下已有的旧内容（如先前整目录挂载留下的 `_npx`、`_logs`）不会被暴露。`_cacache` 与其父目录用同一套「非符号链接、属当前用户」检查；统计只读该挂载目录，`summary.json` 的 `npm_cache.dir` 即挂载源。单元测试（`tests/test_npm_cache.py`）先红后绿，含「旧 `_npx` 不暴露、统计跟随挂载源」；并把测试里取最新 run 的方式改为按差集，消除同秒 run ID 随机排序导致的偶发失败。`test_stream_vm` 的 2 项失败在基线上即存在，与本改动无关。

实际 `npm exec` 路径（公开 CLI `cowsay@1.6.0`，真实 ai-test Docker Web，同一探针脚本 `npm exec --yes cowsay@1.6.0`；暖跑/对照加 `--offline`，未缓存即 `ENOTCACHED`）：

| 运行 | 起始 `/npm-cache/_npx` | 起始 `_cacache` 文件数 | 结果 |
| --- | --- | --- | --- |
| 默认（无 `--npm-cache`），项目 A | 不存在 | 0 | 下载 tarball（cache miss），执行成功 |
| `--npm-cache` 冷，项目 A | 不存在 | 0 | 下载 tarball，执行成功 |
| `--npm-cache` 暖，项目 A，`--offline` | **不存在**（`_npx` 未保留） | 63 | 全部 cache hit、零下载，执行成功 |
| `--npm-cache`，项目 B（另一目录），`--offline` | 不存在 | 0 | `ENOTCACHED`（跨项目不共享） |
| 默认，项目 A，`--offline` | 不存在 | 0 | `ENOTCACHED`（默认不持久化） |

宿主侧：新缓存目录只含 `_cacache`；先前 #17 留下的两个旧目录（含 `_logs`）按设计不再被挂载，未被动过。验证用的临时项目缓存已删除。

## ② 6g / 1 slot 环境重建

见 `docs/web-regression.md`：从 ai-test 仓库 `git archive HEAD` 导出一次性副本（`mktemp -d`），仅在副本 `config.json` 设 `slots=1`、`memory=6g`，用 `PATH="$AT:$PATH"` 让正式入口使用它；不依赖固定 `/tmp`、不改共享配置与默认值，并写明 3g 的局限。本次 ③ 即用该文档命令生成的副本运行（副本 `docker`: slots 1 / memory 6g / cpus 2，含 `--npm-cache`）。

## ③ 正式入口下的真实浏览器启动失败（有界，无 mock）

- 入口：未改动的 `scripts/web-regression.sh`（阶段脚本、参数、预算均不变），`PATH` 指向 ② 的 6g/1slot 副本。
- 夹具（最小 prepared-host 形状：根 workspace + `packages/app`，`playwright` 精确锁定 `1.58.2` 并生成 `package-lock.json`；`metro.config.cjs`；`build:server` 仅 echo；`test:e2e` 写入 `$AI_TEST_ARTIFACTS/suite-marker.txt`）。故障构造：夹具自己的 `build:app-deps` 在一次性容器内删除 `/usr/lib/**/libnss3.so*`，随后入口原样执行预检：下载锁定版本配套 Chromium（Chrome 145.0.7632.6 + headless shell），再 `chromium.launch()`，Playwright 真实抛出 `browserType.launch: Host system is missing dependencies to run browsers`（缺 libnss3）。没有 stub/覆盖 launch，没有改阶段。说明：该错误来自 Playwright 在启动 Chromium 前的宿主依赖校验，是真实 `launch()` 的拒绝，而非 Chromium 进程崩溃。
- run `20261201-122438-fa11c5`：`AI_TEST_RESULT=FAIL`，退出码 1。记录：`docs/verification/issue-14-fix/p3-launch-failure.summary.json`（status FAIL、exit_code 1、npm_cache 0→2 文件）与去除 npm http 行的 `p3-launch-failure.console.log`。
- 核对：`stage=install ok`（npm ci、build:server、build:app-deps；`find` 打印删除了 `libnss3.so`）→ `stage=preflight start` → Chromium 真实下载 → `browserType.launch` 失败 → `stage=preflight FAILED`、「预检失败，未执行用例」；日志无 `stage=suite`，artifacts 中无 `suite-marker.txt`（仅 memory-events、memory-peak、process-memory.log）；`memory.events` oom=0；清理：容器/网络已移除、leftover 0。
- 未运行 71 项套件，未做整套冷暖。
