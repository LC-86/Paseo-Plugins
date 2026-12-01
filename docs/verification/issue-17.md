# Issue #17：正式 Web 入口启用 npm 缓存，真实套件冷暖验收

## 变更

- `scripts/web-regression.sh` 向 `ai-test run` 增加 `--npm-cache`（缓存位置与隔离由 ai-test 管理，入口不传路径、不挂卷）。
- `scripts/web-regression-stages.sh`：`npm ci` 仍每次执行；其 npm 日志（`npm_config_logs_dir`）按 tarball URL 统计并打印一行 `npm-cache evidence: network_tarballs=N cache_only_tarballs=M`（只有个数，无耗时）。冷启动时刚下载的包会在同次安装内再被读到，所以只把「仅 cache hit、无 fetch」的包计为复用。
- `scripts/web-regression.test.sh` 增加入口参数与证据行断言（先红后绿，全部通过）。

## 验收条件

- 集成基线 `2626936`（`feat/14-web-regression`，已是最新）；本分支提交 `1bdcd16`。
- ai-test：临时副本 `/tmp/pp14-validation.c5MctJNa`（4e81abf，6g / 1 slot）。真实套件选项未改（1 worker、0 retries、三个 spec 正则）。
- 输入：原 prepared host `/Users/cuilei/.paseo/worktrees/31e8lff2/impl-15-host-checkout`（未被修改，lock SHA-256 `b2eb25b3cb5cab4f76b4b80a482f5870d6befcd16cbe5a1d0203bdc327a5b9a8`）的一次忠实副本 `/tmp/impl17-hostB-12475`；冷暖两次使用同一路径、同一源码与锁文件（缓存按项目真实路径隔离，故路径唯一即保证冷启）。不复用 node_modules/浏览器/结果（ai-test 每次新工作区）。

## 冷暖运行

| | run | 结果 | npm 证据 | ai-test summary 缓存 before→after |
| --- | --- | --- | --- | --- |
| 冷 | `20261201-112554-56d6cb` | PASS，退出 0 | network_tarballs=2318 cache_only=0 | 0 文件 → 2320 文件 / 1214311075 B |
| 暖 | `20261201-115102-142346` | PASS，退出 0 | network_tarballs=0 cache_only=2318 | 2320 → 2320（digest 不变，`38359142…745e`） |

两次均：stage install ok（npm ci、build:server、build:app-deps）→ preflight ok（Chromium 实际启动）→ suite ok；`Running 71 tests using 1 worker`，69 passed、2 skipped（上游跳过）、0 failed；oom/oom_kill=0。暖跑 2318 个 tarball 全由缓存提供、零网络下载；耗时不作为证据。

## 此前一次被保留的失败（不计入验收）

- run `20261201-110107-f88ff1`（提交 `3fbe7ac`，路径 `/tmp/impl17-host-90598`，冷缓存）：install/preflight ok，suite FAIL（68 passed / 1 failed / 2 skipped）。失败用例 `composer-autocomplete.spec.ts:1107` “edits mixed Agent references with IME, two images and skills…”，`:1215` 期望引用顺序 `["代码调查员","审核员"]`，实际 `["审核员","代码调查员"]`——与 #15 记录的“引用插入位置不稳定”同类现象（非图片缩略图断言）。未重试。
- 该次的证据行把冷启动内部的 hit 误计（hit=miss=2719），故修正证据统计后在新的唯一路径上重新做了冷暖一对；失败原因仍无定论，属 #14/#9 所有者判断。
- 已知 #15 失败（`composer-attachments.spec.ts:63`）在本次两次验收中未再现。
