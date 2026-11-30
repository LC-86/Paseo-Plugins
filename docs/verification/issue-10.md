# #10：Agent 配置引用实现与验证

状态：**本轮隔离浏览器 red→green 与定向回归通过，待独立 review；#10 保持 OPEN。**

## 基线和范围

- 项目基线：`c83145f42f5870d7bf8c2d506b12a255d66c6f7e`。
- 宿主：Paseo v0.18.1 / `57bdc689cc2db3b310e3588cf535137114a317d4`。
- 交付：`patches/12-inline-agent-references.patch`，在现有补丁之后应用；不升级上游。
- 使用当前主机的 `useAgentProfiles`、既有 `AgentProfileGlyph` 和颜色约定。候选确认只插入可读名称和客户端显示范围，不修改配置或派发任务。
- 显示信息随草稿保存；提交时只进入本地用户消息，恢复按主机、会话、客户端消息 ID 分隔。消息提交的有效正文、附件、既有选项不增加引用字段。
- 这一票随插件整体启停；独立设置、多引用复杂编辑、排队/失败恢复及实际 macOS 包验收分别仍由 #11/#12 承担。

## 已执行

以下 npm 命令在 `scripts/prepare-host.sh` 生成的隔离宿主目录运行。

| 检查 | 结果 |
| --- | --- |
| 提交接口 TDD：`npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts --bail=1` | 新测试先因本地消息缺少 `agentReferences` 失败；实现后 48/48 PASS |
| 定向回归：`npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts src/utils/agent-command-autocomplete.test.ts src/composer/attachments/pending-inline-images.test.ts src/stores/draft-store/state.test.ts --bail=1` | 4 文件、88 测试 PASS |
| `npm run test --workspace=@getpaseo/app -- --project unit src/utils/file-mention-autocomplete.test.ts --bail=1` | 14/14 PASS；与上项合计 102 测试 |
| `npm run typecheck --workspace=@getpaseo/app` | PASS（已先构建 workspace 依赖） |
| `npm run build --workspace=@getpaseo/app` | PASS，Expo web export；不是 macOS 实包验收 |
| `npm run format:check:files -- <23 个修改的宿主文件>` | PASS |
| `npm run lint -- <23 个修改的宿主文件>` | FAIL：两个既有文件共有 10 项问题。用应用旧补丁后的 index 版本单独复核同样 10 项；`UserMessage` complexity 从 29 降至 28。其余为原有 shadow、JSX 对象/回调规则，不扩大本票修改范围 |
| 再运行 `prepare-host.sh` 到新目录 | PASS；新补丁重放后的 23 个文件逐字节匹配开发宿主 |
| 开发宿主 `git diff --check`、重放宿主 `git diff --cached --check` | PASS |

新增测试在已有套件内：

- `packages/app/src/composer/actions.test.ts`：引用与普通正文提交的有效文本、图片、附件和发送选项相等；本地消息单独保存显示身份。
- `packages/app/e2e/browser/composer-autocomplete.spec.ts`：真实隔离 daemon 的配置候选，键盘确认、草稿图标、编辑和去除首尾空白后的发送、刷新恢复、普通文字不自动变成引用、鼠标确认。基线已到预期候选缺失断言，实现端结果见下方续跑记录。 沿用现有 mock provider 作为确定性模型边界，不声称验证真实模型编排。

## 早期浏览器阻塞与证据（3 GiB）

以下五次均通过 `ai-test`，未在主 Mac 启动测试浏览器或 GUI：

1. `20261130-160857-78137c`：`INFRA_ERROR`，Docker `all predefined address pools have been fully subnetted`。
2. `20261130-161118-da9a8b`：进入 Docker，但 `npm ci` 的 `lefthook install --force` 因隔离副本没有 `.git` 失败；未运行浏览器测试。
3. `20261130-162324-74bb7e`：修正命令为先在一次性副本 `git init -q`，仍在 Docker network create 阶段同样 `INFRA_ERROR`。

4. `20261130-163343-25117a`：父会话获用户授权清理无容器关联的历史测试网络后恢复。安装与依赖构建通过，但基线和实现两次 Metro 均在约 1.5 GiB V8 heap 上限失败，未到业务断言。
5. `20261130-164821-6bf1b8`：父会话授权单任务 `NODE_OPTIONS=--max-old-space-size=2048`、Metro `--max-workers 1`、Playwright 单 worker。基线 Metro 成功 bundle 6073 模块，真实 daemon 启动后进程被 cgroup OOM 杀死（exit 137）。`memory.peak=3221225472`（3 GiB），`memory.events` 中 `oom=7`、`oom_kill=3`。基线没有到预期业务断言，因此没有继续实现端测试，不能算 UI red→green。runner 已移除容器、网络和工作目录，无残留，主 Mac 无新增 GUI 应用。

运行目录：`/Users/cuilei/.local/state/ai-test/runs/<上述 run-id>`。最后一次的 `artifacts/agent-reference-red.log`、`artifacts/memory-peak.txt`、`artifacts/memory-events.txt` 是本次资源阻塞证据。

前两次命令：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 1800 -- \
  'npm ci --no-audit --no-fund && npm run build:app-deps && npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile"'
```

第三次包含临时实现补丁的反向/正向应用以检查基线失败与实现通过，但未进入容器执行。完整命令保存在该 run 的元数据中；不能将它报告为 UI red→green。

早期 blocker 为 **ai-test Docker cgroup 3 GiB 预算不足**，不是配置引用业务断言失败。当时停止同预算重试；后由父会话临时提供 6 GiB/单任务预算，续跑记录见下。worker 不修改全局 runner、不改在主 Mac 执行。

3 GiB 阶段最后一次精确命令（仅在本 worktree 执行；临时 `issue-10-implementation.patch` 为宿主源码差异，不含测试，用于还原基线再恢复实现）：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 2400 --env NODE_OPTIONS=--max-old-space-size=2048 --env E2E_WORKERS=1 -- 'git init -q && npm ci --no-audit --no-fund && npm run build:app-deps && sed -i '"'"'s/"--web", "--port"/"--web", "--max-workers", "1", "--port"/'"'"' packages/app/e2e/support/global-setup.ts && git apply -R issue-10-implementation.patch && (npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile" > "$AI_TEST_ARTIFACTS/agent-reference-red.log" 2>&1; code=$?; cp -R packages/app/test-results "$AI_TEST_ARTIFACTS/baseline-test-results" 2>/dev/null || true; test "$code" -ne 0 && grep -q "程序员" "$AI_TEST_ARTIFACTS/agent-reference-red.log") && git apply issue-10-implementation.patch && npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile|selects dollar skills"; code=$?; cat /sys/fs/cgroup/memory.peak > "$AI_TEST_ARTIFACTS/memory-peak.txt" 2>/dev/null || true; cat /sys/fs/cgroup/memory.events > "$AI_TEST_ARTIFACTS/memory-events.txt" 2>/dev/null || true; cp -R packages/app/test-results "$AI_TEST_ARTIFACTS/" 2>/dev/null || true; exit "$code"'
```

## 6 GiB 隔离续跑

父会话暂时把共享 ai-test 配置改为 6 GiB、单并发，CPU 保持 2；worker 使用 3072 MiB Node heap、Metro/Playwright 单 worker，没有修改全局配置或主 Mac。指定的 `20261130-170044-d5f1cc` 未被中断，本任务正常排队。

- `20261130-170546-951f43`：只在排队阶段取消自己的任务，以在下一命令补上 daemon teardown 所需 CLI/server 构建；未运行测试。
- `20261130-170957-79e9da`：构建、Metro、隔离 daemon 成功，浏览器启动失败。镜像自带 Playwright 1.64.0，而项目锁定 1.58.2，缺少 `chromium_headless_shell-1208`。runner 报 FAIL，但属于测试依赖错误，未到业务断言。`memory.peak=5580185600`，OOM/oom_kill 均 0。
- `20261130-173234-64ed8d`：经父会话授权，在一次性容器中用已安装的 Playwright 1.58.2 CLI 安装 Chromium，并在耗时构建前验证版本和实际启动。基线首次达到预期失败：`@程序` 后 `composer-autocomplete-popover` 中找不到「程序员」候选。`memory.peak=5640581120`，OOM/oom_kill 均 0。shell 对带 ANSI 的错误标题匹配过严，未进入实现端；已改为匹配稳定的 Locator/Expected 行，不能据此声称完整 red→green。

本轮补充已有 `composer-autocomplete.spec.ts`：

- 空配置与名称无匹配时不出现 Agent 候选；Agent/Files 同菜单分组；鼠标和 Tab 仍能完成文件引用；读取不改变配置。
- 两个真实隔离主机使用相同配置 ID、不同名称和样式；候选仅来自当前主机，显式颜色和图标可见；普通同名消息不升级，另一会话不串显示，跨主机后返回原会话恢复原消息。
- 主路径失败时，在清理测试工作区前保留截图，避免自动失败截图只剩 “Workspace unavailable”。

`20261130-175149-859e55`：基线达到预期失败；实现端 6 个交互用例中 4 PASS（图片、技能、文件/email、空配置/无匹配回退），2 FAIL（确认后无草稿引用）。`memory.peak=5818527744`，OOM/oom_kill 均 0。不是基础设施故障：`draft-store/index.ts` 的 `createDraftRecord` 漏复制 `agentReferences`，保存即丢弃身份。已增加同源 `index.test.ts`，先复现缺字段 RED，再补上这一字段的保存，9 文件/115 单测 GREEN；随后以下隔离浏览器复验也通过，不以单测替代界面验证。

最终单测和本轮修改文件的 lint 命令（在开发宿主执行）：

```sh
npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts src/utils/agent-command-autocomplete.test.ts src/composer/attachments/pending-inline-images.test.ts src/utils/file-mention-autocomplete.test.ts src/stores/draft-store --bail=1
npm run lint -- packages/app/src/stores/draft-store/index.ts packages/app/src/stores/draft-store/index.test.ts packages/app/e2e/browser/composer-autocomplete.spec.ts
```

本轮最终 app typecheck、Expo web export、25 文件格式检查和本轮新增/修改的 3 个文件 lint 均 PASS。首次 `prepare-host.sh` 到 `checks/issue-10-resume-replay` 重放 23 文件逐字节一致；最后再从 GitHub clone 在 120 秒超时，改从已验证的上游 Git 对象建立全新本地 clone（HEAD 仍为 `57bdc689cc2db3b310e3588cf535137114a317d4`），按原顺序应用全部补丁。`checks/issue-10-final-replay-local` 的 25 个变更文件与开发宿主逐字节一致，cached diff check PASS。

**`20261130-181616-64bc79`：PASS。** 基线仍在缺少「程序员」候选的预期业务断言处 RED；恢复实现后，6 个浏览器用例全部 GREEN（0 retries），耗时 1.1 分钟：图片、Agent 主路径及刷新恢复、空配置/无匹配文件回退、跨主机/会话/消息隔离、技能、文件/email。`memory.peak=5505794048`，OOM/oom_kill 均 0。runner 已清理容器/网络/工作目录并释放锁；父会话已确认把共享 ai-test 配置恢复为原 4 slots / 3g。本轮不再启动浏览器测试。精确容器脚本保留在 `checks/issue-10-host/issue-10-verify.sh`，其版本检查禁止升级 Playwright；本次 shell 命令为：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 3000 \
  --env NODE_OPTIONS=--max-old-space-size=3072 --env E2E_WORKERS=1 \
  --env ELECTRON_SKIP_BINARY_DOWNLOAD=1 -- 'bash issue-10-verify.sh'
```

已完成续跑的完整元数据、控制台和 artifacts 已复制到 `checks/issue-10-evidence/<run-id>/`，最终 run 还保留了实际容器脚本。最终证据：

- `artifacts/agent-reference-red.log` 与 `artifacts/baseline-test-results/.../agent-reference-failure.png`：真实基线缺少配置候选。
- `console.log`：6/6 浏览器用例通过。
- `artifacts/test-results/composer-autocomplete-Comp-9b07d-restores-its-sent-reference-browser/agent-reference-draft.png` 与 `agent-reference-sent.png`：已查看，草稿和发送消息均为蓝色「代码图标 + 程序员」原位显示。
- `artifacts/memory-peak.txt`、`memory-events.txt` 和 `summary.json`：无 OOM；主 Mac 没有新增 GUI 应用或测试浏览器窗口。
- `checks/issue-10-draft-save-red.log` / `issue-10-draft-save-green.log`：保存草稿漏字段的单测 RED→GREEN，最终 115/115。
- `checks/issue-10-resume-typecheck.log`、`issue-10-final-build.log`、`issue-10-fix-lint-format.log`：最终静态检查与 web export。

这是实际隔离 daemon + Chromium 的交互通过，模型边界仍为既有确定性 mock provider；不是实际模型编排或 macOS 包验收。

## #10 有界验收补缺（integration `4a30a61`）

按父会话要求先合入 `feat/9-agent-references`（fast-forward 到 `4a30a610dd177ac220fea1852c82ec681e2c5994`），重新读取 #10：OPEN、无评论，不写 tracker。原先的缺省外观和初始创建属于未测边界，不能直接转交 #11。

本轮先补自动测试，单元和真实界面均首次通过：确认此前是覆盖缺口，而非需要修改实现的行为缺失。

- `composer/draft/create-flow.test.ts` 增加两个参数化用例：新会话草稿提交、已有初始工作区 attempt 继续创建。真实 hook → submission writer → 本地 sent reference store 保留显示身份；选择引用与普通等价正文的有效创建字段一致。首次运行即通过，因此不伪称本轮修复 RED→GREEN。
- `composer-autocomplete.spec.ts` 增加两个真实创建路径：全局 New workspace（worktree）和已有工作区的新会话草稿。前者不配置 icon/color，后者配置未知 icon/color，验证沿用既有缺省规则而非新增校验。
- 两条界面路径都检查候选的名称、`codex · gpt-5` 辅助信息、Codex provider mark 的实际 SVG、muted glyph 色 `#71717a`、草稿与已发送消息文字继承父颜色；确认不改变主模型、host profiles 或实际 agent 列表，仍能编辑正文，创建成功后刷新恢复。

本机检查：10 文件/122 单测、typecheck、两个修改测试文件 lint、26 文件格式检查均 PASS；新建 `checks/issue-10-gap-replay` 从已验证上游 Git 对象重放全部补丁，26 文件逐字节一致，cached diff check PASS。生产代码未变，不新增架构或产品语义。

父会话重新提供已授权 6g/单并发预算；`20261130-184259-d2d37f` 使用上文同一 runner，正常排队，不中断既有任务。**PASS：旧基线按预期缺少 Agent 候选，恢复实现后 8/8 浏览器用例通过，0 retries，1.3 分钟。** 新增两条创建路径分别 6.2s / 6.1s。`memory.peak=5511876608`，OOM/oom_kill 均 0；runner 已清理并释放锁，已立即通知父会话恢复共享预算，本轮不再启动浏览器。

最终证据保留在 `checks/issue-10-evidence/20261130-184259-d2d37f/`（metadata、console、runner、artifacts、实际脚本）。新增两条路径各有 candidate/draft/restored 截图；候选与草稿实际显示既有 Codex 标识和缺省样式。刷新截图时视口已跟随 mock 回复滚动，恢复后用户消息的名称、SVG 与计算样式以自动 DOM 断言验证，不把滚动到回复末尾的截图描述成用户消息特写。本机输出为 `checks/issue-10-gap-units.log`、`issue-10-gap-static.log` 和 `issue-10-gap-replay.log`。

本轮本机单测命令在上一轮基础上增加真实创建 hook suite：

```sh
npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts src/utils/agent-command-autocomplete.test.ts src/composer/attachments/pending-inline-images.test.ts src/utils/file-mention-autocomplete.test.ts src/stores/draft-store src/composer/draft/create-flow.test.ts --bail=1
```

### #10 Acceptance criteria 对照（按 issue 原顺序）

测试简称（均位于现有 suite）：B1=`selects an Agent profile…`；B2=`keeps file completion with empty and unmatched Agent profiles`；B3=`isolates Agent profile candidates…`；B4/B5=`uses default Agent profile appearance through new workspace / new conversation draft creation and refresh`。B1–B5 与文件/技能/图片回归本轮均在 `20261130-184259-d2d37f` 通过。

| AC | 对应证据 |
| --- | --- |
| 1 当前 host 配置、不混入其他来源、读取不变更 | B3 两个真实 host 的同 ID 不同 profile；B2/B3 配置读前后相等；`use-agent-autocomplete.ts` 的 `useAgentProfiles` 是唯一 Agent 候选源，不取运行中 agent 或原生角色列表 |
| 2 Agent/文件分组、名称筛选、文件搜索选择 | B1/B2 的 `@程序`、`@README`、Agent/Files 分组和文件鼠标/Tab 选择 |
| 3 空配置/无匹配不造候选、普通编辑仍可用 | B2，包含运行中清空 host profiles、文件回退和普通正文 |
| 4 名称/图标/辅助信息、显式和缺省样式 | B3 显式 code/blue；B4/B5 实际 Codex provider mark、muted 色、模型描述、缺省/未知字段不改配置 |
| 5 鼠标/键盘确认、当前位置身份关联 | B1 Tab 和鼠标；B3 鼠标；B4/B5 前缀正文中的 Tab 选择 |
| 6 草稿图标+名称/颜色、协调原位排版、无执行状态 | B1/B3 显式色；B4/B5 继承正文色；draft/sent 截图及既有技能/图片回归；引用数据仅包含显示身份和范围 |
| 7 展开/确认不创建或派发、不改主代理配置、可修改正文 | B1 无用户消息；B4/B5 确认前后真实 agent ID 列表、主模型选择、host profiles 相同，确认后再输入正文才提交 |
| 8 普通同名文本不自动升级、仍可发送 | B1 批量填入同名纯文本不生成引用；B3 同一/另一会话发送同名纯文本仍无引用 |
| 9 有效正文/附件/发送选项相等、不传执行快照 | `composer/actions.test.ts` 引用/纯文本对照；本轮 create-flow 对照及真实 writer/store handoff；运输调用没有新增引用字段 |
| 10 成功后的原位显示、刷新/重开恢复 | B1 刷新；B3 切换主机/会话后重开；B4/B5 从创建前草稿到成功发送及刷新 |
| 11 对应 host/session/message 恢复、不串普通消息 | B3 的双 host、双会话和同会话两条同名正文；sent store 按三元键索引 |
| 12 不改编排/权限/并发/重试/回传、不加审批 | 显示数据不进入传输执行选项；AC9 对照、B4/B5 主模型保持不变；本轮只补测试，不改执行代码，不依赖随机模型编排判定 |
| 13 复用集成与提交对照，完整选择→草稿→发送→刷新 | B1 + B4/B5，真实隔离 daemon/Chromium；断言可见 DOM、有效请求数据及实际 agent 状态，非内部函数调用次数 |
| 14 文件/技能/图片回归及隔离验证证据 | 同一 runner 的既有 3 项回归 + B1–B5；命令、日志、截图和资源记录保留在 checks，不在主 Mac 启动 GUI |

## 仍需验收

- 本次指定的 #10 缺省图标/颜色、初始工作区、新会话草稿覆盖缺口已补齐，无已知未修复行为缺陷；仍由父会话最终整合 review，不由 worker 关闭 issue。
- 实际模型边界沿用既有 deterministic mock provider；不声称验证随机模型编排，也不以其结果作为本票判据。
- 主题/实包属于 #12，本轮未扩展；#11 的多引用复杂编辑不在此票。

本次工作目录为 `feat/10-single-agent-reference` worktree；未改主 checkout、主 Mac 安装或 daemon。`checks/issue-10-host`、各 `checks/issue-10-*-replay*`、`checks/issue-10-replay`、`checks/issue-10-evidence/` 和 `checks/issue-10-*.log` 为未提交的本次临时源码/日志，父会话清理 worktree 前需归档所需证据。未复制或提交用户的两个未跟踪上下文文件。
