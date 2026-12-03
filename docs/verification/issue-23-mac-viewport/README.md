# #23：成功重试消息的 Mac 屏幕取证

**AC6 的屏幕证据已补齐；AC5 仍失败，整轮不是 PASS。** UTM 内的 Mac 日常版 0.18.1，运行 `20261203-164117-5eb8c4`。这是新运行，不把上轮离屏的图片补算为可见。

被拒后、手动重试前，时间线已有用户行 `msg_1796287292599_h2elfvb8q`。测试接收端只接纳一次批注；前后时间线相减，重试新增的唯一同正文行是 `msg_1796287296252_skqryok3y`（[行身份](B-retry-identity.json)、[接收端记录](B-mixed-retry-receipts.json)）。两个时点都按该新 ID 定位，不按正文或 DOM 中最后一行猜。截图前滚动整条消息及两图入视口，保留完整视口，不拼接、裁剪或修改样式。

| 时点 | 原始全视口 PNG | 同条消息的像素与内容 |
| --- | --- | --- |
| 重试发送成功后 | [发送后](B-sent-sent.png) | [取样记录](B-viewport-sent.json) |
| 同会话刷新后 | [刷新后](B-sent-reloaded.png) | [取样记录](B-viewport-reloaded.json) |

两图均为 1100×820 的客户端视口。用独立的 Pillow 解码所存 PNG：两份截图的 `(508,311)` 均为纯红，`(909,311)` 均为纯蓝。采样坐标来自该消息中两个缩略图的位置；测的是**实际截图**，非原图文件或离屏 canvas。两个时点的页面加载时间戳不同，两份 PNG 的 SHA-256 也不同。截图可直接看到「调查员」、`review`、`summarize`、红/蓝缩略图、`Cleanup rules` 下第二个列表的第二项、引文与批注；上方仍能看到首次拒绝的提示。

**限制**：历史中的被拒行未消失；重试后同正文有两行。图文取证没有过滤或放宽历史断言，[B-fidelity](B-fidelity.json) 和 [整轮结果](integration-results.json) 保留失败。

复跑：在本票工作树执行 `node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app`。运行时 HEAD 为 `09ae0c6`，尚未提交的差异仅为 Mac 取证脚本（其散列见[运行指纹](paseo-verification.json)）；应用、产品插件和测试接收端指纹与上轮一致。未修改或安装主机上的应用或插件。
