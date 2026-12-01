# #23：已有图文草稿中批注，失败后恢复重发

父规格 #20。新增 `tests/web/passage-draft-retry.spec.ts`、测试专用 provider 夹具 `tests/web-fixtures/prompt-recorder-provider/`，并让 `prepare-host.sh` 复制夹具、正式 Web 回归选择包含本 spec。插件与宿主补丁未改，未关 Issue。宿主 v0.18.1（`57bdc68`）+ `patches/00–15`，集成基线含 #22（`036e665`）。

## 结论：AC1–AC3 通过；AC4 “原图文正常”**未满足**（已知缺口，已用局部断言记录，不再用整条 `test.fail`）

发送成功后，含批注的消息显示为插件卡片，**同一条消息里的两张原图、智能体引用、技能引用的行内展示消失**（`web/sent-card.png`）。同样的草稿去掉批注后，宿主原行完整显示（`web/host-row-control.png`；用例断言引用顺序 `[p23-investigator, image:before.png, skill:review, skill:summarize, image:after.png]` 且 2 个 `sent-inline-image`）。

### 契约核查（版本、实际投影、公开 SDK）

| 路径 | v0.18.1（本仓库固定） | v0.18.2（上游，未采用） |
| --- | --- | --- |
| 协议 `user_message` | `{text, messageId?, clientMessageId?}`，无图片字段 | 增加 `images?: UploadedImage[]`（id/fileName/mimeType…） |
| `app/src/plugins/timeline/projection.ts:35` 实际传给 transformer | 只有 `text`、`messageId`、`clientMessageId` | 同样只传这三项，**不传 images**（已读取 v0.18.2 同一文件核对） |
| transformer 返回 | 只能返回 `type:"plugin"` 项并整体替换该行（`parseTransformResult`）；返回 `undefined` 则保留宿主原行；不能“卡片 + 原行” | 同 |
| 渲染器 props | `PluginTimelineItemProps`：agentId、item.data、timestamp、主题等，**没有源消息或图片** | 同 |
| 公开 SDK `paseo.agents.ref(id).timeline.refetch()` 取 canonical 时间线 | 条目无图片、无引用标记（协议类型没有该字段） | 协议类型含 images，但本仓库不能升级；且投影不传，插件另取需自行按 messageId 匹配，未验证 |
| `PluginComposer`（同消息 compose） | 只暴露 `prompt` 与**本插件自己的**附件；看不到宿主图片，也没有发送前后钩子 | 同 |
| 服务端 `addHook`/provider | 不在本票实现范围；无从把“宿主本地图片存储”交给客户端渲染 | — |

所以在 v0.18.1 的已发布契约内，没有可靠方式让同一行既显示卡片又保留图文：卡片渲染器拿不到图片与引用身份；转为 `undefined` 才能保住它们，但那就没有卡片。我没有把它说成对所有插件方案“绝对不可能”——v0.18.2 已加协议字段，若上游投影把 `images` 传给 transformer 并支持“保留原行”，才可能解决；那属于宿主/升级决策。

### 需要用户决策

对同一条含批注的消息，transformer 的输入（文本、ids）**无法区分“带图片/行内引用”与“不带”**，而宿主原行的显示不同。可选：
1. 保持现状：卡片替换原行（有卡片，丢失图文展示；接收端内容不受影响）。
2. #21/#22 的卡片整体改为回退宿主原行（保住图文，但没有卡片，批注显示为原始标签文字）——整体退回，我没有擅自做。
3. 升级宿主/上游补丁让 transformer 能看到 images 或保留原行（超出本票，需单独决策）。
我没有用文字猜测（“调查员”“/review”）去推断混排信号做保真回退：文本里没有可靠信号。

## 已通过的验证（Web/Docker，run `20261202-000917-960f98`：2 passed，**两项均为真实通过，不含 expected-failure**）

测试专用 provider（`t23-recorder`，经已发布插件 `registerProvider` 安装，不改宿主）在 provider 边界记录收到的 prompt 各部分（文本原文、图片 mimeType/字节数/SHA-256）。两张图为可区分的 1×1 红(before.png)/蓝(after.png) PNG。

主用例（失败+重试）：
- 草稿：调查员、before.png、/review、/summarize、after.png 行内，光标在“前文。后文。”之间。取消后草稿文字、引用顺序、图片预览数与之前相等；保存后只在原光标处插入一组引文+批注，其余相等，无发送。
- 切到新会话再回来、整页 reload（附件存储桩存 localStorage）后草稿相等；输入再删除后不变。
- 第一次 Enter：wire 为 `[红, 蓝]` 两张图、attachments 为空、文字含一组批注，顺序 调查员<review<summarize<引文。网关返回明确拒绝：错误提示出现，草稿与发送前逐项相等；3 秒内无二次发送；provider 只收到过 `Explain draft handling.`（未接纳）；界面和 daemon 时间线均无该消息。
- 手动 Enter：第 2 次请求与第 1 次文字/图片/附件相同，放行。provider 边界总共 2 次 prompt（含最初提问），最后一次文字与 wire 逐字相同，图片 `[sha(红), sha(蓝)]` 顺序与字节一致，非图片部分只有 1 个文本；daemon 时间线只新增 1 条；再等待 2 秒不再有请求。界面 1 张卡片，“查看引文”展开为引用原文，reload 后仍然如此。
- 已知缺口局部断言：发送后卡片行内引用数=0、`sent-inline-image`=0、无 `user-message` 行。这些断言记录当前行为，缺口修复后会变红，需同步更新；用例附带 `known-gap` 注解。

对照用例（宿主原行）：同一草稿不加批注，provider 同样收到 `[红, 蓝]`，宿主原行显示五个引用且顺序正确、2 张图。

## 限制

- 仅 Web（Docker）；Mac 原生、iPhone/Android 未验证。
- 草稿开头的空白在失败恢复后被去掉（既有发送/恢复的 trim，与批注无关），用例草稿不以空白开头。
- 夹具 provider 是测试专用，provider 边界证据只对该夹具的“收到的输入”成立，不代表真实 Claude/Codex 的内部处理。
- 夹具曾缺少 `prompt.image` 能力，导致带图消息不被 provider 接纳（但 daemon 时间线仍出现该消息）；已补，不是产品缺陷。
- 环境：默认 3g 下 npm ci/Metro 多次 cgroup OOM（runs 205623、211659、213129 等，不计结论），按 `docs/web-regression.md` 使用一次性 6g/1 slot 副本。

## 正式入口 `scripts/web-regression.sh`（提交 `864dc77` 内容，6g/1 slot 副本，三次）

选择 5 个 spec（含 #22 `passage-comments` 与本票 `passage-draft-retry`）。**没有得到一次完整全绿**：

| run | 结果 | 失败 |
| --- | --- | --- |
| `20261202-001651-fb025d` | 71 passed / 2 skipped / 2 failed | 宿主 `composer-autocomplete.spec.ts:714`（斜杠命令浮层高度 220 未低于 180）；`composer-autocomplete.spec.ts:1107`（图片后插入智能体引用的顺序颠倒） |
| `20261202-003124-cf84b5` | 72 passed / 2 skipped / 1 failed | 仅 `:714`（与 #22 记录 `20261201-220143-251855` 同一用例，#22 复跑通过，判断为偶发） |
| `20261202-004536-124aab` | 71 passed / 2 skipped / 2 failed（13.9 分钟，机器负载高） | `composer-attachments.spec.ts:63`（图片引用与文字顺序）；`passage-comments.spec.ts:270`（#22 用例，“Copy code”被浮层拦截点击，240 秒超时） |

本票的两个用例（`passage-draft-retry.spec.ts` 主用例、宿主原行对照）在三次正式运行及三次私有单 spec 运行中**全部真实通过**，没有 expected-failure（本版已无 `test.fail`）。失败的均为非本票用例，失败点各不相同（光标/浮层/点击拦截类时序），且每次不同；我没有改动或绕过它们，也不把它们算作通过。#22 的 `:270` 超时属于 #22 的用例，建议由 #22 负责人复核是否为偶发。
