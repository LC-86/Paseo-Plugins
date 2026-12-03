# #20 局部验收：Mac 日常版段落批注

**2026-12-03：插件已在日常版实包运行；纯文字多批注通过，图文批注未通过。** 本轮只测 Mac。主 Mac 上的 `/Applications/Paseo.app`（0.18.1）只读打包；用 `ai-test macos-gui` 在 UTM 中运行副本，独立 daemon 和干净 profile，经 CLI 安装工作树插件与测试 provider，不传用户配置/凭据。不是在主 Mac 部署，也不是 Web 或 trial 代测。

最终运行 `20261203-122643-37c522`，工作树 `22e5a4c`（clean），测试退出码 1。签名核验、应用/插件 SHA-256 与 run ID 见 [paseo-verification.json](issue-20-macos/paseo-verification.json)；各阶段原始判定见 [integration-results.json](issue-20-macos/integration-results.json)。产品插件与 `cffccc2` 相同，CLI 确认 `running`。总结果不可记为 PASS。

| Mac 场景 | 结果 | 观察 |
| --- | --- | --- |
| A. 非空纯文字草稿，引用列表第二项和含缩进、空行的代码块 | **通过** | 先取消一次，再保存两组，前后文字不变；手动一次发送，测试 provider 逐字收到；两张卡片可分别展开，刷新后仍在，复制代码与原文相同。[截图](issue-20-macos/A-cards-reloaded.png) |
| B. 含两图、技能和 Agent 引用的草稿；拒绝后手动重试 | **部分动作通过，整体失败** | 草稿保存、重开、被拒后恢复。测试 provider 拒绝一次，无自动重发；手动重试后只接纳一次批注消息，[红、蓝两张图顺序和散列均正确](issue-20-macos/B-mixed-retry-receipts.json)。但是 daemon 时间线在拒绝后已记录一条该正文，重试后有两条相同正文；当前对话和刷新后均没有可查看的该批注卡片。时间线记录次数不是 provider 接纳次数。[观察与预期](issue-20-macos/B-fidelity.json) · [截图](issue-20-macos/B-no-card-reloaded.png) |
| C. 同样图文直接发送，不加批注 | **通过** | 宿主原行正常显示两图及智能体/技能引用，五个引用的顺序正确。[截图](issue-20-macos/C-host-row.png) |
| D. 同样图文加批注，第一次就成功，无拒绝 | **失败** | 接收端收到两图，刷新后批注卡片可展开。卡片所在行显示 **0 张原图、0 个行内引用**。这证明图文显示缺口并不需要重试才能复现。[观察](issue-20-macos/D-view.json) · [截图](issue-20-macos/D-mixed-first-send-reloaded.png) |

B 的失败点是**测试 provider** 拒绝发送，不同于 Web 在网关先拒绝的用例。未把两种拒绝视为相同，也未据此推断所有生产 provider 或所有发送失败都会导致重复历史。C/D 区分了原生图文显示和批注行显示。见 [Web #23 记录](issue-23.md)。

## 复跑与历史

```sh
node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app
```

原始 `summary.json`、`paseo-verification.json` 在 `AI_TEST_RUN_DIR`；`integration-results.json`、分阶段接收记录和截图在其 `artifacts/` 下。本次没有修改产品插件、宿主或用户安装，也没有重新运行 Web 全套。iOS、Android、跨设备不在本轮。

重启 UTM 前两次运行 `20261203-115135-cdec46`、`20261203-115920-037683` 均在 SSH 握手前 `INFRA_ERROR`，不计产品结果。重启后 `20261203-122125-63ce3f` 的 A 已通过；B 的测试统计串入 A 的接收记录，遗留拒绝标志影响 C。修正测试隔离（`6862dce`），并使拒绝历史与 provider 接纳分开取证、不中断后续显示检查（`a818c97`、`22e5a4c`），最终按上述四个阶段报告。没有通过放宽图片或卡片断言把缺口变成通过。
