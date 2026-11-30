# #11：多 Agent 引用与混合编辑

状态：**实现与本票自动化验证完成；待父会话独立审查及合入 integration。#11 保持 OPEN。**

## 基线与范围

- 分支 `feat/11-mixed-agent-references`，integration 基线 `19591fe042218a6f0311f86797c0df454f357bd3`。
- 宿主固定 v0.18.1 / `57bdc689cc2db3b310e3588cf535137114a317d4`，不升级。
- 开始与恢复时读取 #9/#11 全文与评论、native dependencies，#10 CLOSED、#11 `blocked_by=0`；已领取 #11，不关闭或改其他票。
- 宿主位于本 worktree `checks/issue-11-host`。从 #10 宿主的只读 Git 对象 clone 到新目录，确认固定 HEAD，按 `prepare-host.sh` 顺序应用全部补丁并复制本仓库插件；只读复制前票依赖供本机检查，未修改前票或主 checkout。
- 交付增量为 `patches/13-mixed-agent-references.patch`，应用在 #10 补丁之后；最终版本已完整重放。
- 仅输入选择与显示，不引入派发语义。#12 独立开关、queue/失败恢复、实包不在本票。

## 测试边界（#9 已批准）

1. 既有 `composer-autocomplete.spec.ts` 真实交互链路：选择、多身份编辑、混合内容、发送、刷新。验证可见结果，不调用编辑器私有 API。
2. 既有 `composer/actions.test.ts` 提交接口：与等价纯文本比较完整有效正文、图片、结构化附件及发送选项；本地显示身份不进入任务请求。

## RED→GREEN 与实现

- 提交边界新增多身份/同名/重复引用、技能、两张图片、文件正文和结构化附件的对照。首次运行的显式附件期望误用了旧 github_pr 格式（实际既有行为是 forge_change_request）；校正预期后 49/49 PASS，生产发送代码未改，不把测试期望修正称为产品 RED→GREEN。
- `20261130-191425-717f02`：真实隔离浏览器 RED。同名不同 ID 的两项候选及重复引用均可选择；删除末尾一处后 Ctrl+Z 把整条草稿清空，蓝色引用数实际 0、期望 2。失败截图确认空草稿，不是测试依赖问题。
- 最小修复：既有 CodeMirror 补全替换隔离历史分组；引用身份通过事务精确变更映射及 `invertedEffects` 随原有 undo/redo 恢复；经既有编辑回调保存到草稿。不是按文本名称重新猜身份，不新增执行快照或传输字段。
- `20261130-193113-578068`：runner **9/9 PASS，0 retries**。新增同名/重复引用选择、删除和撤销与 #10 的八项回归通过。后续发现此时 redo 只检查数量，未发现测试小写 Shift+z 实际又执行 undo；不把该轮记为 redo 验收证据。峰值 `6442467328`，`oom=0`、`oom_kill=0`，runner 已清理。
- 后续扩展原同名用例：鼠标选区替换周围中文、普通同名文本混排，以及同名不同身份发送刷新外观。此扩展在 `20261130-200548-475482` 的鼠标替换/undo处走通，在 redo 全文断言处失败，原因见最新记录。
- 新增混合用例：真实 CDP IME 组合输入不会确认候选；多个 Agent + 技能 + 两图 + 文件 + 中文，切换会话后的删除引用 undo/redo，发送与刷新后顺序、身份、图标颜色检查。`20261130-194843-c9cba4` 已完成 9 PASS / 1 业务 RED：跨会话后 undo 恢复了末尾名称，却未恢复该引用身份（期望 3 个，实际 2 个）。前面的真实 IME、两图/技能/文件、会话草稿恢复断言均已走通。

## 已执行本机检查

在 `checks/issue-11-host`：

```sh
npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts src/utils/agent-command-autocomplete.test.ts src/composer/attachments/pending-inline-images.test.ts src/utils/file-mention-autocomplete.test.ts src/stores/draft-store src/composer/draft/create-flow.test.ts --bail=1
npm run typecheck --workspace=@getpaseo/app
npm run build --workspace=@getpaseo/app
npm run lint -- packages/app/e2e/browser/composer-autocomplete.spec.ts packages/app/src/composer/actions.test.ts packages/app/src/composer/input/enhanced-editor.web.tsx packages/app/src/composer/attachments/inline-image-positions.ts packages/app/src/composer/draft/input-draft.ts packages/app/src/stores/draft-store/index.ts packages/app/src/stores/draft-store/state.ts
```

- 10 文件 / 123 单测 PASS；typecheck、Expo web export、7 文件 lint / format PASS。
- 本机只读复制依赖时最初遗漏 workspace 嵌套 node_modules，plugin 构建报告 ACP 类型不匹配；补全本 worktree 副本后通过，没有更改依赖版本。
- 初次 lint 的 3 项新规则问题已修正；后续新增测试的 callback nesting 同样修正，当前测试文件 lint PASS。
- 最终 `checks/issue-11-complete-replay` 从固定上游 Git 对象重新 clone，按全部补丁顺序重放，7 个增量文件逐字节一致，cached diff check PASS。最终 patch 与实际通过的两条新增测试源码一致。

## 隔离执行

父会话安排已授权 6 GiB/单并发预算；worker 不修改全局配置。所有 GUI 均通过 ai-test，锁定 Playwright 1.58.2，容器内安装匹配 Chromium 并先验证可启动，Node heap 3072 MiB，Metro/Playwright 单 worker。每次 npm ci 约 10 分钟，不以该等待冒充业务失败。

```sh
ai-test run --type web --project "$PWD/checks/issue-11-host" --timeout 3000 \
  --env NODE_OPTIONS=--max-old-space-size=3072 --env E2E_WORKERS=1 \
  --env ELECTRON_SKIP_BINARY_DOWNLOAD=1 -- 'bash issue-11-verify.sh'
```

脚本在本 worktree `checks/issue-11-host/issue-11-verify.sh`。完成 run 的完整证据保留在 `checks/issue-11-evidence/<run-id>/`；本机日志在 `checks/issue-11-*.log`。`checks/issue-11-working-checkpoint.diff` 保存最新宿主增量；这些源码、依赖、日志、截图均不提交。

## 最新验证记录

- `20261130-200548-475482`：9 PASS / 2 FAIL，0 retries。#10 八项及原普通编辑/富文本粘贴/undo/redo 回归通过。混合路径中的跨会话引用 undo 已通过，证明保留 EditorState 的修复生效。
- 新失败暴露测试键表示错误：Playwright `Control+Shift+z` 保持小写 `key=z`，CodeMirror 优先匹配 `Ctrl-z`（undo）；真实 Shift+Z 发送大写 Z。它使同名用例 redo 全文错误，并使混合用例退回尚未确认的 `@`，最终 Enter 完成文件而非发送。已将测试改为 `Control+Shift+Z` 并增加全文断言，没有为错误测试修改生产行为。
- AC4 增加明确的已有后缀插入：先写「看图； 复查。」，光标左移到「复查。」前，插入审核员，检查前后正文和调查员身份均保留。该补测没有对应生产修改，在最终 run 首次通过，不伪称额外产品 RED→GREEN。
- 最新生产代码的 Expo export、123 单测、app typecheck、7 文件 lint/format 均 PASS。`checks/issue-11-complete-replay` 全新 clone 重放全部补丁，7 文件逐字节一致，cached diff check PASS。
- **`20261130-202424-19b8a3`：PASS，2/2，0 retries，1.6 分钟。** 同名/重复引用完整用例 6.2s，混合完整用例 8.2s。覆盖正确 redo、鼠标与键盘选区、真实 CDP IME、已有后缀中间插入、会话切换、发送与刷新。生产代码与上一轮9项既有回归通过时相同，合计 **11 个不同浏览器用例通过（跨两次 run，不是单次11/11）**。
- 最终峰值 `6354141184`，`max=0`、`oom=0`、`oom_kill=0`。runner 已清理容器、网络、临时工作区并释放锁；`summary.json` 确认主 Mac 无新增 GUI 应用/测试浏览器窗口。已立即通知父恢复共享预算，本票不再启动 GUI。

## AC 矩阵

B1 = `edits independent repeated and same-name Agent references with undo and redo`；B2 = `edits mixed Agent references with IME, two images and skills across conversations and refresh`；U = `submits mixed repeated and same-name Agent references exactly like plain task text`。

| AC | 自动化与可观察证据 | 当前状态 |
| --- | --- | --- |
| 1 多配置身份、名称、图标、颜色、位置 | B1 独立 blue/red IDs；B2 investigator/reviewer、SVG、计算色与草稿/发送 DOM 顺序 | PASS |
| 2 不同名称/同名不同身份、辅助信息 | B1 同名两行及不同模型描述、不同图标色；B2 不同名称 | PASS |
| 3 同一配置重复引用独立删除 | B1 两个 blue、一个 red，删除末尾一处且配置读回未变；B2 删除末尾 investigator | PASS |
| 4 开头/中间/结尾，周边中文标点 | B2 开头 investigator、已有「复查。」后缀前 reviewer、末尾重复 investigator，再编辑前缀和尾部选区 | PASS |
| 5 鼠标/键盘选区、删除、undo/redo、IME | B1 真实鼠标拖选「调查」替换；B2 Shift+Arrow 选区、真实 CDP composition + composing Enter 不确认不发送；跨会话 undo | PASS |
| 6 Agent+技能+两图+文件混合编辑 | B2 $tdd、before.png/after.png、原 @README 文件菜单，草稿顺序与各附件名 | PASS |
| 7 普通名称不升级、正常任务文本 | B1/B2 insertText 普通审核员，不增加引用数量；U 完整有效正文对照 | PASS |
| 8 会话切换恢复、不串引用 | B2 新会话没有旧引用/图片，返回恢复两图/身份，撤销恢复第三引用 | PASS |
| 9 发送/刷新原位共同显示 | B1 同名 IDs/色/SVG 刷新；B2 Agent/技能/两图顺序及图片名刷新，配对截图 | PASS |
| 10 已删引用不复现，邻近编辑不串身份 | B1/B2 第三引用删除后仅余两项；修改周边文本和技能图片混排后发送刷新 | PASS |
| 11 完整混合链路及等价提交 | B2 + U；真实 daemon/Chromium，非内部函数计数 | PASS |
| 12 不新增执行规则/派发 | 生产 diff 仅编辑器/草稿显示信息；U 完整正文、两图、结构化附件、activeTurnBehavior 对照，传输不带引用字段 | PASS |
| 13 自动化与隔离证据本票交付 | 同源既有两套 suite，所有 GUI 经 ai-test，日志/截图/资源保留本 worktree | PASS |

## 最终证据与边界

- 最终 patch SHA256：`9c0de888ccc2450ecfb3907c1613e0f78b2a5d8bbf58946404822460d027f078`。
- `checks/issue-11-evidence/20261130-202424-19b8a3/` 保存完整 `artifacts`、`console.log`、`runner.log`、`summary.json` 及实际 runner `issue-11-verify.sh`。旧回归结果在 `checks/issue-11-evidence/20261130-200548-475482/`；两个真实 RED 也分别归档，不用旧通过掩盖失败。
- 已实际查看最终 `mixed-agent-draft.png`、`mixed-agent-sent.png`、`mixed-agent-restored.png`：蓝色调查员、紫色 tdd、before.png、红色审核员、after.png 保持正文顺序，普通审核员仍是普通文字，文件正文和中文标点保留；删除的第三个调查员没有重新出现。发送及刷新截图已滚动至用户消息。
- 图片边界沿用既有模拟原生文件桥：两份真实 PNG 编码通过原发送路径，提交边界比较对应图片数据与附件；浏览器断言引用的文件名、顺序及数量。刷新截图的图片按钮使用既有预览不可用图标回退，不把模拟文件系统的缩略图结果称为 macOS 原生存储验收。原生存储/实包属于 #12，未修改这些机制。
- 最新本机证据：`checks/issue-11-final-units.log`、`issue-11-final-typecheck.log`、`issue-11-final-build.log`、`issue-11-final-lint.log`、`issue-11-final-format.log`、`issue-11-complete-replay.log`。最后测试改动另有 `issue-11-final-test-lint.log`。
- `checks/issue-11-host`、各 replay、日志、截图和中间 checkpoint 是本 worktree 临时产物，不提交；父会话清理 worktree 前应归档需要长期保留的证据。一次早期证据复制碰上 runner 清理其临时 work 的告警不影响持久 artifacts，临时 work 副本不作为验收证据。
- 本分支基于并包含最新已核对 integration tip `19591fe042218a6f0311f86797c0df454f357bd3`；由 worker 在本分支合入 tip，不自行写入 integration。父会话负责独立审查与后续 merger。

模型边界沿用既有 deterministic mock provider；不声称实际模型编排或 macOS 实包已验收。#12 的开关、queue/失败恢复、主题/窄窗口与实包未扩大到本票。主 Mac 安装、daemon、用户原 checkout 的未跟踪文件均未触碰。独立 review 由父会话另派，本记录不是独立 review。
