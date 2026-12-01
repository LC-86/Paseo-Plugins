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

## 6 GiB/1 slot 验收（用户授权的临时预算；独立 ai-test 副本 `/tmp/pp14-validation.c5MctJNa`，共享安装与 config 未改）

- 命令：`PATH=/tmp/pp14-validation.c5MctJNa:$PATH scripts/web-regression.sh /Users/cuilei/.paseo/worktrees/31e8lff2/impl-15-host-checkout`，串行单次，无 npm 缓存，未重试。
- 留存的 prepared host checkout：`/Users/cuilei/.paseo/worktrees/31e8lff2/impl-15-host-checkout`（Paseo v0.18.1 / `57bdc689cc2db3b310e3588cf535137114a317d4` + 全部补丁；`package-lock.json` SHA-256 `b2eb25b3cb5cab4f76b4b80a482f5870d6befcd16cbe5a1d0203bdc327a5b9a8`）。注意 ai-test 在副本中运行，此目录未被容器修改。
- run **`20261201-085422-df14ff`**：**FAIL，退出 1**。
  - install ok（git init、npm ci、build:server、build:app-deps）；preflight ok（Playwright 1.58.2，实际启动 Chromium）；suite 执行：`Running 71 tests using 1 worker`，**68 passed、1 failed、2 skipped**，8.7 分钟。
  - memory：`memory.peak=6442471424`，`oom=0`、`oom_kill=0`。此前 3g 下 OOM 的阻塞在 6 GiB 下消除。
  - 日志定位到用例执行阶段（`stage=suite FAILED exit=1`，「用例执行失败（预检已通过）」），非预检/安装。
- 失败用例（业务失败，非基础设施）：`e2e/browser/composer-attachments.spec.ts:63` “places picked and dropped images in the draft and keeps their thumbnails independent”，第 149 行 `expect(input).toHaveText(/^one two test\.png.*three$/)`，实际为 `test.png · 70 B×one two three`：选图后引用插入在文首而非光标处（“one two |three”）。截图/trace 在 run `artifacts/test-results/composer-attachments-Compo-4c3b3-heir-thumbnails-independent-browser/`。
- 2 个 skipped 为 `composer-attachments.spec.ts:279`、`:306`（上游用例自身跳过）。
- 范围说明：`composer-attachments.spec.ts` 此前没有任何记录的运行覆盖（#9 的 17 项 grep 只含另外两个文件），故不能判断此失败是否早于本票；未缩减范围、未修改用例或产品代码。需由 #9/#14 的所有者判断是产品回归、环境相关还是陈旧测试。
- 结论：#15 的三阶段入口行为已在真实运行中验证（含 6 GiB 通过预检并执行完整 71 项），但**完整套件未通过**，入口如实非零退出。

## 带诊断的单次完整验收（基线 38de215，6GiB/1 slot）

- 输入：#17 原 prepared host 的复制 `/tmp/impl15-diag-host`（原目录未改动；`package-lock.json` SHA-256 仍为 `b2eb25b3cb5cab4f76b4b80a482f5870d6befcd16cbe5a1d0203bdc327a5b9a8`）。唯一差异是 `composer-attachments.spec.ts` 的只读取证：`docs/verification/issue-15-diagnostics.patch`（SHA-256 `4e2ad3e9a2d74a7cdab4b1f2a43956b175c4bba34f52eeffc4ae405b9b6bc697`）。它在 `:63` 用例设光标后/打开选图器前、选图器打开、选图器内按 End 后、插图后断言前各记录一次焦点与 selection 偏移（不记录输入内容），写入 `$AI_TEST_ARTIFACTS/selection-diagnostics.jsonl`，并 `test.use({ trace: "retain-on-failure" })`（容器 `CI` 已设，配置默认只在首次重试保留 trace）。不改交互、等待、范围与断言。
- 复现：`cp -R <prepared host> /tmp/impl15-diag-host && (cd /tmp/impl15-diag-host && patch -p1 < <repo>/docs/verification/issue-15-diagnostics.patch)`，再 `PATH=/tmp/pp14-validation.c5MctJNa:$PATH scripts/web-regression.sh /tmp/impl15-diag-host`（补丁以 a/b 为前缀的 unified diff 作用于 `packages/app/e2e/browser/composer-attachments.spec.ts`，需 `patch -p1`）。无 npm 缓存，1 worker，0 retries，仅运行一次。
- run **`20261201-103050-7826fa`**：**PASS，退出 0**。三阶段日志 install ok / preflight ok / suite ok、「完整套件通过」；`Running 71 tests using 1 worker`，**69 passed、2 skipped（`composer-attachments` 的两个上游跳过），0 failed**，9.1 分钟；`summary.json` status=PASS、exit_code=0；`memory.peak=6442467328`，oom/oom_kill=0；产物含 `selection-diagnostics.jsonl`、`memory-*`、`process-memory.log`（1323 行）、`test-results/`（PASS 不产生 trace）。
- 诊断（`issue-15-selection-diagnostics.jsonl`，PASS 也留存）：设光标后 anchor/focus 偏移均为 8（文本长 13，对应「one two 」后、`three` 前，焦点在编辑器）；选图器打开时焦点离开编辑器（selection 不在编辑器内）；选图器内按 End 后偏移 13；插图后焦点在编辑器，selection 偏移 29（编辑器文本长 29，位于末尾），用例断言通过。
- **不能据此宣称原失败已修复**：此前 run `20261201-085422-df14ff` 在同一用例上失败（引用出现在文首），本次在加入只读取证、相同源码与默认配置下通过，两次间无产品修改。未证明原因；可能是时序相关的不稳定，也可能受取证的额外 `evaluate` 调用影响。本次没有保留失败现场，故诊断无法解释那次文首插入。未再重跑，原失败仍无定论。
