# #23：已有图文草稿中批注，失败后恢复重发

父规格 #20。只新增 `tests/web/passage-draft-retry.spec.ts` 并把它加入正式 Web 回归选择；插件、宿主补丁未改，未关 Issue。基线 `0062d19`，宿主 v0.18.1（`57bdc68`）+ `patches/00–15`。

## 结论：未完全通过

**AC1–AC3 通过；AC4 的“原图文正常”未满足。** 发送成功后，含批注的用户消息被 #21 的 `user_message` transformer 整行替换为插件卡片：同一条消息里的**两张原图、智能体引用、两个技能引用的行内展示全部消失**，只剩正文纯文字（“调查员 看图 然后 /review first /summarize second 前文。”）+ 卡片 + “后文。”。证据 `web/sent-message-fidelity.png`；去掉 `test.fail` 后的断言 run `20261201-234043-828b5f`：`referenceOrder(sent)` 期望 `[p23-investigator, image:before.png, skill:review, skill:summarize, image:after.png]`，实际 `[]`。

原因：已发布的 `addTimelineTransformer` 只收到 `{type, text}`，只能返回 plugin 项，替换整行；插件渲染器的 props 也拿不到图片/引用。不改宿主、不加宿主 API，插件无法既显示卡片又保留原行。这不是“普通原文回退”：回退（transformer 返回 undefined）会保住图文和行内展示但没有卡片；当前行为是有卡片、丢图文展示。发送给接收端的内容（文本与 wire 图片）不受影响。

## 已通过（`keeps a mixed draft…`，正式用例）

草稿：调查员（智能体引用）、before.png、/review、/summarize、after.png 行内，光标在“前文。后文。”之间。
- 取消后草稿文字、引用顺序、图片预览数与原来逐项相等；保存后只在原光标处插入一组引文+批注（去掉该段等于原文），其余字段相等，期间无发送。
- 切到新会话再回来、整页 reload（附件存储桩用 localStorage 保存）后草稿快照相等；输入再删除字符后不变。
- 第一次发送：wire 含 2 张图、attachments 为空、文字含一组批注且顺序 调查员<review<summarize<引文。网关返回明确拒绝：错误提示出现，草稿快照与发送前逐项相等，3 秒内无二次自动发送，守护进程时间线无该消息，界面无该消息。
- 手动再次 Enter：第 2 次请求与第 1 次文字/图片/附件相同，放行；接收端时间线只新增 1 条 user_message，文字与 wire 逐字相同（真实接收内容，非模型回复）；再等 2 秒仍只有 2 次请求。界面 1 张卡片、批注文字、“查看引文”展开为引用原文，reload 后仍如此。
- 通过的 run `20261201-233357-132c2f`（2 passed：主用例 + 预期失败的 fidelity 用例）。截图 `web/`。

## 已知缺口用例

`test.fail("shows the original images and inline references…")` 断言发送后同一消息仍有原图与行内引用；目前按预期失败。缺口修复后它会因“意外通过”变红，需删除 `test.fail`。

## 观察 / 限制

- 草稿文字开头的空白在失败恢复后被去掉（既有发送/恢复路径的 trim，与批注无关）；用例草稿因此不以空白开头，未单独验证该行为。
- mock provider 只记录文本，接收端无法观察图片；图片只在 wire 层核对（2 张，数据一致，两次请求相同）。
- 仅 Web（Docker）。Mac 原生、iPhone/Android 未验证。
- 环境：默认 ai-test 3g 下 npm ci/Metro 多次 cgroup OOM（runs 205623、211659、213129 等，不计结论）；按 `docs/web-regression.md` 用一次性副本 6g/1 slot 跑。诊断 run 仅选本 spec（私有阶段脚本，同正式命令仅改文件正则）；正式入口完整套件**未跑**，只改了选择正则与 `scripts/web-regression.test.sh`（本机 PASS）。早期失败（测试自身问题：图片引用文字含大小、恢复空白、`user-message` 包含先前提问）均已修正，产品代码未改。
