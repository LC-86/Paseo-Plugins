# #20 第二轮规格复审：嵌套代码制表位、多行链接标题

在 `6131887` 复现 N1/N2，新增两项针对性断言在基线均为红。修复后的三组新增回归与其余单测合计 **25/25**；入口自检 26/26，固定 SDK strict TypeScript 通过。

- **N1：** 列表中 Python 的两条 `print` 原应同级。直接把带 tab 的围栏移到第 0 列会把四列缩进变为六列。选中这样的代码块时，只移除整制表位的结构缩进；回复行、预览和发送快照保留有效制表位及其字面 tab。选中父项时，移除列表结构后会改变宽度的前导 tab 按原列宽展开，代码正文内部的 tab 不作替换。
- **N2：** 对下一行开始的标题，只在解析器确认为完整链接标题时归入定义。正文仍从原字符串取回，不使用试解析文本作引文；没有闭合、被空行打断或结束后仍有非空文字的候选不因引号而隐藏。

## Mac 日常版实包

脚本 `node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app`，UTM 隔离副本，干净提交 `35e7f6f`，run `20261203-191430-d37ce1`。[指纹](paseo-verification.json) · [全部结果](integration-results.json)。

**I 通过。** 在真实回复及[批注预览](I-python-preview.png)分别点复制代码，读取 VM 剪贴板，两次都是 `if True:` 下两条缩进四个空格的 `print`；整轮复制仍是原始 Markdown。用 Python `ast.parse` 核对该代码为同一 `if` 下的两条调用。链接的 `title` 为预期的两行、地址正确；标题未出现在可见正文，后面的正文仍可批注。不打开外部网站。[接收记录](I-markdown-boundaries-receipts.json)中，五组批注保存不发送，一次手动提交后一条批注消息被接纳；Python 引文按原制表位保留字面 tab。

**A/C/D/G/H 通过，B/E/F 失败；整轮结果仍是 FAIL。** 明确拒绝后重试的历史重复是 #23 AC5，本轮没有改变该断言或宿主。未新增手机、跨设备或真实流式验收结论。此前 `20261203-191239-08bf3f` 的鼠标定位尝试查找整段 `if True:`，实际语法高亮分为多个元素；最终只改为悬停屏幕上的 `True`，仍点原复制按钮、从剪贴板逐字验证。

## 宿主解析器对照（不打开 GUI）

`node docs/verification/issue-20-markdown-round2/compare-md4c.mjs /path/to/react-native-enriched-markdown/src/web/wasm/md4c.js`。使用 `react-native-enriched-markdown@0.18.1`，WASM 包装文件 SHA-256 `283fd63c07be6e764d5b07de5ba1af949c4757b22a83250ae6072488a9807fd9`。336 组列表/围栏/制表位组合的原文、显示、预览和引文所得代码树相同；7 组有效及无效链接标题的显示树与原文解析相同。它是本组样例的回归，不是对任意 Markdown 的一致性证明；解析器只用于验收，不是插件的运行依赖。
