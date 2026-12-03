# #23 Mac 日常版复验（可读批注文本，不再替换消息行）

保留此前 [Web 记录](issue-23.md) 与 [Mac 旧记录](issue-20-macos.md)。本轮改动：用户消息不再被卡片替换；批注保存为可读文本（来源线索 + `>` 引文快照 + `My comment:`），宿主原消息行因此保留两图和技能/智能体引用。

运行：`node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app`，ai-test run `20261203-130102-6a80d4`（代码 `7223383`，clean），先前 `20261203-125641-6550cd`（`37edee6`，同样结论，无控制组）。证据在 [issue-23-mac/](issue-23-mac/)。总体 FAIL，原因仅 AC5。

| 阶段 | 结果 |
| --- | --- |
| A 纯文字两批注 | PASS（单条宿主行含两组批注，刷新后同） |
| B 图文+批注，provider 拒绝后手动重试 | FAIL，仅历史重复；其余断言见下 |
| C 无批注直发 | PASS |
| D 图文+批注直发，刷新 | PASS：原行 2 图、5 个行内引用顺序正确、引文与批注可读 |
| E 控制：同图文无批注，同拒绝+重试 | FAIL：同样重复 |
| F 控制：纯文字「plain retry control」，同拒绝+重试 | FAIL：同样重复 |

## AC 对照（B / 证据）

- AC3 拒绝与恢复：通过。provider 拒绝恰好一次，未接纳，无自动重发，草稿恢复后与保存时快照逐项相同（`B-restored-after-refusal.png`、`B-mixed-retry-receipts.json`）。
- AC4 接收端只接纳一次：通过。provider 共接纳 2 次 prompt（初始问题 + 该消息），文本含一组批注，红蓝两图按序、散列正确。
- AC6 图文完整：通过（发送后与刷新后，`B-fidelity.json`、`B-sent-reloaded.png`）。
- **AC5 历史不重复：未通过，宿主阻塞。** 拒绝发生时 daemon 时间线已记录该正文，重试后再记录一次（`B-fidelity.json`：afterRefusal 已有一条，retryTimeline 两条）。控制组 E（无批注）、F（纯文字、无图片、无批注）同样重复，说明与批注、图片、引用都无关，是宿主 0.18.1 对 provider 拒绝不回滚时间线用户消息。插件无公开接口阻止或回滚；用 transformer 隐藏一条会掩盖重复，未这么做。
- AC1/AC2（取消、保存、未发送退出后恢复）：A 阶段覆盖取消+保存；B 阶段覆盖图文草稿保存后重新打开同会话草稿相等。

## 未验证

Web/Docker 套件未重跑，`tests/web/*.spec.ts` 已按新格式改写但未执行；本机无 TypeScript，插件未做 tsc 检查（单测 12 项通过）。

> 更正：本记录中「AC1、AC2、AC6 通过」不成立，见 [issue-23-mac-position.md](issue-23-mac-position.md)。
