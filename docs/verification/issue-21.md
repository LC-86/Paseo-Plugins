# #21：引用第二个列表项，完成一次段落批注

2026-12-01。父规格 #20。本票只改插件与测试，未改宿主补丁、未用私有接口；**不关闭 Issue**，独立审查与三端门槛由父规格负责。

## 结论

只用已公开的插件接口（`addTimelineTransformer` / `addTimelineRenderer`、`useComposers().insertText` / `focus()`），可以在已有助手回复的第二个列表项旁提供「引用」，同时保住流式 Markdown、列表、代码块和原有复制功能。Web 与 Mac 试用包均按 #21 的 5 条验收实际跑通；没有发现契约阻塞。

官方 iPhone、Android App **未验证**（不在本票验收内，属于 #20 的三端门槛）。

## 实现

- `plugins/composer-enhancement/shared/passage-comments.ts`：把回复切成正文段落、列表项、代码块（标题、分隔线、引用块、表格可显示但不可引用）；流式回复的最后一块仍在增长，暂不可引用。保存的批注是普通文字 `<passage-comment><quote>…</quote><comment>…</comment></passage-comment>`，Agent 与已发送卡片读同一段文字；手写的「引文：/批注：」不会被识别成卡片。
- `plugins/composer-enhancement/client/passage-comments.tsx`：助手回复逐块用宿主的 `Markdown` 渲染，每块旁一个「引用」按钮（桌面悬停或键盘焦点时显示，触屏常显）；点开后就地显示引文预览与批注框，取消不写草稿，保存在原输入框光标处插入文字并聚焦输入框，不发送。已发送消息里每组批注显示为紧凑卡片，「查看引文」展开引用当时的快照。
- 测试：`tests/passage-comments.test.ts`（9 个单测）；`tests/web/passage-comments.spec.ts`（由 `prepare-host.sh` 复制进宿主浏览器套件，加入正式 Web 回归选择）；`scripts/smoke-macos-passages.mjs`（`node scripts/macos-evidence.mjs verify passages <trial.app>`）。

## 验收对照

| AC | 证据 | 结果 |
| --- | --- | --- |
| 1 流式回复中悬停/键盘触达第二项「引用」；增长时 Markdown、列表、代码块、复制可用，不重复 | Web 与 Mac：最后一段未到时，第二项按钮唯一、悬停后不透明度 0→1，第一项保持 0；从第一项 Tab 到第二项；3 个 listitem；宿主原助手行被替换（Web `assistant-message` 计数 0）。代码块闭合、末段仍在增长时点「Copy code」，剪贴板为原代码；完成后「Copy turn」得到 Agent 原文（Mac 用 VM `pbpaste` 读取系统剪贴板）。回复区、按钮、末段各 1 个 | PASS |
| 2 预览第二项；取消不改非空草稿；保存在原光标插入、前后不变、不发送 | 草稿 `前文。后文。`，光标在两句之间。预览含第二项、不含第一/三项；填写后取消，草稿不变；保存后草稿逐字等于 `前文。` + 批注文字 + `后文。`；Web 未出现发送帧，Mac 接收端仍只有首条提示 | PASS |
| 3 按原发送键，接收端收到区分清楚的引文与批注，无相邻项 | 按 Enter 发送。mock provider 把它实际收到的 prompt 作为本轮 user_message 记入时间线；Web 与 Mac 读到的正是保存的那段文字，不含第一、三项。Web 同时核对 WebSocket 只发出这一条 `send_agent_message_request` | PASS |
| 4 只有一次用户发送；卡片可单独展开「查看引文」，内容为引用时原文 | 发送后 1 条批注消息、1 张卡片，展开后引文为第二项；刷新后再展开相同。Mac 另有深色截图 | PASS |
| 5 隔离 Web 回归或 Mac 对话验收复现 | 见下 | PASS |

## 运行记录

- **Mac**（UTM VM，macOS 27.0.1，ai-test `macos-gui`）：run `20261201-202441-9a0c6a` PASS，`docs/verification/issue-21/mac/paseo-verification.json`。试用包由 `scripts/build-macos-trial.sh` 从 `fc63d90`（clean，宿主补丁与本分支相同）构建，fingerprint 已核对、codesign 通过；被测插件从本分支 `12ead6b` 的源码目录按「从来源安装」装入，`pluginSha256 540f560c…` 与该提交插件目录一致。截图在 `docs/verification/issue-21/mac/`（流式悬停、键盘焦点、批注框、草稿、发送后、刷新后、深色）。
- **Web 正式入口**（`scripts/web-regression.sh`，6g / 1 slot，Docker）：在 `12ead6b` 上 run `20261201-202842-3b2f3b` PASS：72 个用例 70 passed、2 skipped（上游跳过）、0 failed，含 `passage-comments.spec.ts`；宿主里的插件目录与 spec 和该提交逐字节一致；npm 缓存 network_tarballs=0、cache_only=2318；oom_kill=0。截图在 `docs/verification/issue-21/web/`。此前 run `20261201-201122-60cbfc`（插件只差格式化和一行注释）同样 70 passed / 2 skipped / 0 failed。
- **本机**：9 个单测 PASS；`scripts/web-regression.test.sh` 26 项 PASS；插件以 strict tsc 对构建宿主依赖类型检查 PASS；改动文件 oxfmt PASS。

## 失败与环境记录（不计入验收）

- run `20261201-193056-6cb4da`（前任代理启动）：首个 `react` packument 连续 3 次 ECONNRESET 后，npm 的 peer 解析退化，报 `npm ci` 锁文件不同步（`expo-constants@57.0.22` 等）。同一锁文件随后在 `20261201-194928-58d4f0` 安装成功，属网络故障，不是锁文件或接口问题。
- 首次构建试用包从 GitHub clone 时 `early EOF`；改用本机已验证的 v0.18.1 对象（`prepare-host.sh` 仍校验上游提交 `57bdc68`）后构建成功。
- Mac 前两次失败：`20261201-201104-cf140c` 等末段的默认 5 秒超时过短；`20261201-201249-b3b93d` 是 VM 的 C locale 让 `pbpaste` 把中文输出成 `?`（其余内容一致）。均为测试脚本问题，已修正，产品代码未改。

## 限制

- 只验证了本票的单项流程。#20 的代码块批注、同一草稿多组批注、发送失败恢复、技能/图片/智能体引用混排、其他设备显示等不在本票范围，未验证。
- iPhone、Android：未验证。
