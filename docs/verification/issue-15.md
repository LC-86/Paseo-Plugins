# #15 正式 Web 回归入口

```sh
scripts/prepare-host.sh /abs/new/checkout
scripts/web-regression.sh /abs/path/to/checkout
scripts/web-regression.test.sh      # 入口行为测试（本地、离线、可丢弃 fixture）
```

`web-regression.sh` 在一次 `ai-test run --type web`（默认预算，`NODE_OPTIONS=--max-old-space-size=3072`、`E2E_WORKERS=1`）内执行固定的 `web-regression-stages.sh`；**不接受任何环境变量覆盖阶段命令或浏览器**。

1. install：`git init -q`（ai-test 工作区无 .git，上游 `prepare` 的 lefthook 需要）→ `npm ci` → `build:server` → `build:app-deps` → 在一次性副本中把 Metro 限为 1 worker。
2. preflight：项目锁定的 Playwright `install chromium`，再实际 `chromium.launch` 并加载页面。失败：「预检失败，未执行用例」。
3. suite：`playwright test --project=browser --workers=1 --retries=0 'e2e/browser/(agent-message-submission|composer-attachments|composer-autocomplete)\.spec\.ts$'`（位置参数是正则）。

退出时导出 `test-results`、`memory-peak/events`，并每 10 秒记录 `process-memory.log`（cgroup 与进程 RSS）。

## 与 #9 最终运行 `20261130-232543-26d74e` 核对

- 它不是完整文件：命令为 `playwright test --project=browser e2e/browser/composer-autocomplete.spec.ts e2e/browser/agent-message-submission.spec.ts --grep <4 个 title 的 | 组合>`，17 项，是 #9 回归子集；而且 `.spec.ts` 位置参数是正则（`.` 任意字符，无 `$`）。本入口改为三个项目修改过的 spec 文件完整运行（真实运行显示 **71 tests**），范围**大于** #9 的 17 项，不是缩减。
- 构建：`build:server`（含 client/protocol/relay/highlight/plugin/server/cli）→ `build:app-deps`，入口一致。
- 产物：#9 导出 `memory-events/peak` 与 `test-results/`；入口一致。
- Metro：#9 的 console.log 无 `--max-workers` 痕迹，不能证明当时限了 worker；其 ai-test 预算为 6 GiB（`memory.peak`＝6442450944）。
- 预检：#9 先下载匹配 Chromium 并 `Locked Chromium launch PASS`，一致。

## 反例（本地 fixture，`web-regression.test.sh`，19 项断言全部通过）

无覆盖开关；预检反例是 fixture 里配套 Playwright 的 `chromium.launch` 实际抛错，安装反例是锁文件无效，业务失败是 fixture 套件退出 1。含：阶段顺序、构建顺序、`--workers=1 --retries=0`、正则选择恰为三文件、无 `--grep`、预检失败时套件未启动且无成功消息、环境变量覆盖被忽略、入口不转发 `WEB_REGRESSION_*`、失败时仍导出产物、Metro maxWorkers=1、上游 prepare 需要 git。修复前对旧入口 10 项失败。

## 默认预算下真实运行（ai-test 默认 3g/4 slots，未改资源）

| run | 结论 |
| --- | --- |
| `20261201-004728-2548d8` | install 失败：`lefthook install` 无 git 仓库 → 补 `git init`（对应测试已加） |
| `20261201-010316-00c178` | 越过预检，`Running 71 tests using 1 worker` 后 `Killed`，exit 137；memory.peak=3221340160，oom=4、oom_kill=2 |
| `20261201-012849-c381fc` | 加 Metro 1 worker 后同样 137；oom_kill=2 |
| `20261201-015744-f7d487` | `process-memory.log`：Metro（`expo start`）单进程 RSS 在预热时 0.96→1.95→2.55 GB，cgroup 3.1–3.2 GB（anon 2.7 GB）；之后 daemon 0.43 GB、compiler-worker 0.25 GB、Playwright 0.24 GB，随即 OOM；oom_kill=2 |
| `20261201-020235-45edae` | 试验全局 1536MiB 堆：`tsc` 构建堆溢出（install 失败），证明构建需要 3072 |
| `20261201-020528-c71075` | 仅套件阶段 1536MiB 堆：Metro 自身 `heap out of memory`，exit 1；Metro 打包 6078 模块本身需 >1.5 GiB 堆 |

**结论：默认 3g 下真实 71 项套件未跑通，是有证据的资源阻塞，不是套件失败。** 瓶颈是 Metro 预热/打包（单进程约 2.5 GB RSS）加 daemon、浏览器同处一个 3g cgroup；Metro 1 worker 与堆上限两种项目级办法均无效。尚未尝试且不改预算的方向：改变被测 Paseo 的 Metro/e2e 启动方式（如预先导出静态 bundle 后用静态服务，改动 e2e global-setup，属较大的上游变更，需另行决定）；#9 之所以通过，是借助父会话临时授权的 6 GiB。入口不会因此返回成功：阻塞时按套件失败非零退出。
