# #15 正式 Web 回归入口

## 入口

```sh
scripts/prepare-host.sh /abs/new/checkout          # 已有 Paseo 源码时可跳过
scripts/web-regression.sh /abs/path/to/checkout
```

`web-regression.sh` 通过 `ai-test run --type web` 在**一次** Docker 运行中执行 `scripts/web-regression-stages.sh`，不依赖 npm 缓存，不用镜像预装 Chromium：

1. **install**：`npm ci --no-audit --no-fund && npm run build:app-deps`。失败：日志「依赖安装失败，未执行浏览器预检与用例」，非零退出。
2. **preflight**：用项目锁定的 Playwright 执行 `playwright install chromium`，再用同一 Playwright 实际 `chromium.launch` 并加载页面。失败：日志「预检失败，未执行用例」，不进入第 3 阶段。
3. **suite**：`npm run test:e2e --workspace=@getpaseo/app -- --workers=1 --retries=0 e2e/browser/agent-message-submission.spec.ts e2e/browser/composer-*.spec.ts`。不固定用例数；上述文件中新增用例自动纳入。失败：「用例执行失败（预检已通过）」。

日志以 `[web-regression] stage=<install|preflight|suite> ...` 标记阶段；结果沿用 ai-test（`AI_TEST_RESULT`、退出码、`console.log`）。默认 `NODE_OPTIONS=--max-old-space-size=3072`、`E2E_WORKERS=1`，不改共享预算；真实 Paseo 套件需要调用方已授权的 6 GiB 预算（默认 3g 会 OOM，见 issue-10 记录）。不改变应用包验收入口（`macos-evidence.mjs`）。

`WEB_REGRESSION_*` 环境变量（`INSTALL_CMD`、`SUITE_CMD`、`APP_DIR`、`BROWSER_INSTALL_CMD`、`TIMEOUT`、`PREFLIGHT_EXECUTABLE_OVERRIDE`）仅用于验证入口自身；后者强制预检使用指定可执行文件，是反例开关，日志会警告。

## 验证（真实 ai-test Docker，2026-12-01）

受默认 3g 预算限制，且未获 6 GiB 授权，**未在此运行真实 Paseo 套件**；入口用 `scripts/fixtures/web-regression`（Playwright 锁定 1.58.2 的最小工作区，镜像预装为 1.64.0）做端到端验证。命令均为 `scripts/web-regression.sh`，覆盖变量见各行。日志在 `docs/verification/issue-15-logs/`。

| 场景 | run dir（`~/.local/state/ai-test/runs/`） | 结果 |
| --- | --- | --- |
| 冷启动完整通过（无 npm 缓存）| `20261201-004105-521bb2` | PASS；三阶段 ok，下载 chromium-1208 后实际启动，`2 passed`，1 worker/0 retries |
| 预检反例：`PREFLIGHT_EXECUTABLE_OVERRIDE=/bin/false` | `20261201-004148-516883` | FAIL，退出 1；「预检失败，未执行用例」；无 `stage=suite`，套件命令首行 `touch artifacts/suite-started` 未执行（artifacts 为空）|
| 业务失败：`FIXTURE_BUSINESS_FAIL=1` | `20261201-004218-46cf03` | FAIL；预检 ok、`stage=suite FAILED`、「用例执行失败（预检已通过）」，`1 failed, 1 passed` |
| 安装失败：package.json 与锁文件不一致 | `20261201-004337-ffaa2e` | FAIL；`npm ci` EUSAGE，`stage=install FAILED`，无 preflight/suite，无 suite-started |

未覆盖：真实 Paseo 套件运行；npm 缓存冷暖对照（属 ai-test 侧，#14 其他子票）。
