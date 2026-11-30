# #12：独立 Agent 引用显示与 macOS 交付验收

2026-11-30：下列15项功能验收已实际完成；独立审查由父会话负责，**不关闭 Issue**。这是配置选择与展示优化，不是新的任务派发或 Agent 管理机制。

## 来源与边界

- 工作树：`/Users/cuilei/.paseo/worktrees/31e8lff2/feat-12-agent-reference-delivery`；分支 `feat/12-agent-reference-delivery`。
- 构建项目 HEAD：`a61deccdb96bed43de2c285121d879dbdb3a8762`，工作树 **dirty**；完整应用候选由本次插件源码及 `patches/00…14` 组成。构建前冻结输入清单在 `checks/issue-12-build-inputs/source-sha256.txt`，包含补丁、daily profile 和插件设置文件的 SHA-256；插件完整归档为同目录 `plugin.tgz`。没有将未提交状态冒充 clean。
- 本票补丁 `patches/14-agent-reference-delivery.patch` SHA-256：`6e4594a8fb16b42f35297ad4e819d37aa0164d7e89114b5ff93d4335d5e6e03c`；最终交付与已验候选一致。
- 固定上游 **Paseo v0.18.1 / `57bdc689cc2db3b310e3588cf535137114a317d4`**，两个包的 `CFBundleShortVersionString` 均为 `0.18.1`。不升级上游。
- `prepare-host.sh` 在 trial/daily 两个全新 checkout 完整重放补丁，12个本票宿主文件均与浏览器候选逐字节相同，cached diff check PASS；日志 `checks/issue-12-{trial,daily}-replay.log`。
- 源码未在第五轮浏览器、打包或原生验证期间修改。原生 runner 仅修正测试 CLI 配置路径（见失败记录），不改变包；最终 runner 的独立 `smokeSha256` 记录在验证结果中。
- 独立开关复用既有 version 1 device settings/revision 保存；SDK字段 optional/default-on。队列、草稿、失败恢复只保存 `AgentReference` 显示范围；不加入执行配置、传输字段、自动重试、审批或调度规则。
- 主 Mac 的安装与 daemon 不变。日常替换的现有 `/Applications/Paseo.app` 只读归档到 VM；所有应用启动、插件安装、daemon 操作及 GUI 截图均在 ai-test VM 内执行。没有复制凭据。

## 15 AC 对照

| AC | 当前证据 | 结果 |
| --- | --- | --- |
| 1 独立设置、保存恢复、不改变技能/图片 | 浏览器 `persists the independent Agent display switch…`；trial/daily 原生设置刷新 | PASS |
| 2 关闭候选/特殊显示，可读编辑发送 | 同一浏览器用例：关闭后普通草稿发送、无Agent候选；混合用例关闭后的拒绝与恢复 | PASS |
| 3 停用插件保留正文附件 | `retries a mixed Agent composer draft…`：回到 textarea、两图保留、成功发送同一正文/附件 | PASS |
| 4 文件/技能/图片及任务不受影响 | 关闭后 `@README` 文件候选；混合两图/技能；运行中切换不增 send/create/cancel/archive/resume 请求、running 状态不变 | PASS |
| 5 历史可读，不重新发送 | 开关用例核对原历史正文、消息数保持1，只有用户发送后变2；无历史引用特殊显示 | PASS |
| 6 正常queue/取回/发送身份位置 | actions边界、HostRuntime自动drain（含无引用）；混合UI前导空白、两Agent、两技能、两图、中文标点、取回编辑再提交 | PASS |
| 7 失败恢复两侧与成功后关联 | 同一混合UI启用/关闭分别拒绝、恢复身份或普通文字、两图不丢；再启用身份回来；最终成功仅1条对应消息、附件清空 | PASS |
| 8 原提交/拒绝/排队/模糊失败语义 | 既有提交suite第三轮39 PASS；最终无Agent混合及ambiguous Steer回归PASS；本地身份不进入wire的actions/runtime断言 | PASS |
| 9 配置机制不变，无执行快照 | 原 `daemon.agentProfiles` 配置机制、原设备设置；补丁仅传递名字/图标/颜色/范围等显示身份，不改provider运行配置 | PASS |
| 10 复用现有测试与无Agent路径 | 既有actions/migration/runtime单测与两条既有浏览器suite；267单测、最终13浏览器项均有日志 | PASS |
| 11 实际试用包完整消息、浅深窄配对截图 | trial VM `20261130-220306-cc7f65`：同一消息draft/sent/restored × light/dark/narrow九图，两个实际原生thumbnail读取与刷新 | PASS |
| 12 隔离流程与真实结果 | 浏览器Docker、原生UTM均经既有ai-test；失败及修正单独记录，不引用历史PASS冒充 | PASS |
| 13 两包来源/状态/指纹/功能一致 | 既有build脚本实际生成两包；两包renderer SHA-256完全一致，签名验证通过；原生分别验证 | PASS |
| 14 日常替换保留状态 | VM `20261130-220331-c4dec0`：原daemon pid/startedAt/serverId/home/listen不变，workspace/plugin/未发送draft保留 | PASS |
| 15 交付说明与限制 | 本文包路径、指纹、运行ID、配对图、失败记录、边界与限制 | PASS |

## 构建产物

均位于上述工作树（未复制或安装到主 Mac）：

- Trial：`checks/issue-12-trial-build/packages/desktop/release/mac-arm64/Paseo Composer Trial.app`
- Daily：`checks/issue-12-daily-build/packages/desktop/release/mac-arm64/Paseo.app`
- 每个 `.app` 旁有同名 `.app.build.json`。汇总 `checks/issue-12-packages.json`；构建日志 `checks/issue-12-{trial,daily}-build.log`。

实际命令：

```sh
NODE_OPTIONS=--max-old-space-size=3072 scripts/build-macos.sh trial "$PWD/checks/issue-12-trial-build"
NODE_OPTIONS=--max-old-space-size=3072 scripts/build-macos.sh daily "$PWD/checks/issue-12-daily-build"
node scripts/macos-evidence.mjs verify references "$PWD/checks/issue-12-trial-build/packages/desktop/release/mac-arm64/Paseo Composer Trial.app"
node scripts/macos-evidence.mjs verify replacement "$PWD/checks/issue-12-daily-build/packages/desktop/release/mac-arm64/Paseo.app" /Applications/Paseo.app
```

共同 renderer SHA-256：`1c1f787c6d7b1f6d8b6c18b1ff8102ca5f57883944a7fdc98a2da8ca18a6e384`

| 指纹 | Trial | Daily |
| --- | --- | --- |
| app.asar | `5124e3f09dca6256a0c553345e8bccec7c455f31f9bce25ab2370540b3279a09` | `a1aeca7e62ea9189c5e1650d3065c584bcdd31af46af020febe8ed395f8e011a` |
| CodeResources | `4d21f0b9fd29a741163580bbd61acbc739c09a174c4bb9e0072eaa59ad272291` | `5d481aa457d9bed3f1a03b6ab2b6579e580585dea9d1d37d8fcfac49dc24e24a` |
| VM候选归档 | `9310ea7f3c1fcd5fe3ce422cfd4c45884de1e05d3c0730a627df6c55b3923c5c` | `d272b393b1b78f5dbb1f35ac4fdc244a757bfc995fd325bb5c57b46f90bcb693` |
| 验证脚本 | `e54e6eb5ff21dedb1ad34def57a1286992724f3ba8d4d5e9de721db3cb0fdc11` | `919c2aead0a79ba7a223f3f7390bc3c58aabeefa8ee2aec7de2f4a5e59bf93d0` |

被替换旧包归档 SHA-256：`b1e8cfc1858ef87d618ba6b25faa20f9018f2b21bc09bc11eb9ee6507947673d`。差异为既有trial/daily桌面交付配置；renderer完全相同。`macos-evidence.mjs` 在归档前后重新核对包指纹，并执行 `codesign --verify --deep --strict`。

## 最终自动化结果

- 浏览器 **`20261130-215330-3cfbdf`：13/13 PASS，0 retries，3.3m**。包含独立开关、运行中切换、完整混合queue/恢复、无Agent混合/ambiguous Steer，以及既有多引用、IME、两图、隔离和刷新用例。第五轮自然完成，无取消或重复启动；之后不再重跑已通过回归。
- 原生trial **`20261130-220306-cc7f65`：PASS**。
- 原生daily replacement **`20261130-220331-c4dec0`：PASS**。沿用原换包流程；还验证新候选中的两配置选择、图标、独立关闭、偏好刷新、普通草稿及不变daemon PID。
- 实现过程单测 **13文件/267 PASS**，`checks/round4-units.log`；该轮早于最后的queue空白入口修正，后者由最终浏览器混合用例验证，不冒充全套单测在最后入口变更后重跑。
- 最终 app typecheck、12宿主修改文件lint、diff check PASS：`checks/final-{typecheck,lint}.log`。插件单独typecheck已通过；两个最终实际production桌面构建通过。
- 两个新建包checkout的完整补丁重放及12修改文件字节比较 PASS。
- 浏览器资源使用父会话授权的临时6GiB/1slot、Node3072、Metro/PW单worker、锁定Playwright1.58.2。22:00浏览器结束后已立即通知父恢复Docker共享配置；worker未改全局配置。原生同样锁定1.58.2，经VM桌面锁串行运行。

原始运行目录：`/Users/cuilei/.local/state/ai-test/runs/<runId>/`。本任务归档：`checks/issue-12-evidence/<runId>/`，含summary、runner/console日志、artifacts，原生另有 `paseo-verification.json` 将构建指纹、归档、脚本及运行结果关联。`checks` 与包/依赖/测试产物不提交。

## 原生配对截图与人工查看

同一消息包含蓝色搜索图标「代码调查员」、红色代码图标「审核员」、`ask-matt`技能、中文标点、`image.png`与`detail.png`两张不同PNG。

目录：`checks/issue-12-evidence/20261130-220306-cc7f65/artifacts/`

| 视图 | 草稿 | 已发送 | 刷新后 |
| --- | --- | --- | --- |
| 浅色1100×820 | `agent-references-draft-light.png` | `agent-references-sent-light.png` | `agent-references-restored-light.png` |
| 深色1100×820 | `agent-references-draft-dark.png` | `agent-references-sent-dark.png` | `agent-references-restored-dark.png` |
| 窄视口430×820 | `agent-references-draft-narrow.png` | `agent-references-sent-narrow.png` | `agent-references-restored-narrow.png` |

已逐张打开以上九张实际截图：两个名称/图标/颜色可区分，技能和两图均在正确顺序与位置；窄视口自然换行，无重叠或被裁掉的引用。草稿有两张不同预览；发送及刷新后行内仍有山景/绿色缩略图。自动化同时检查 `img.complete && naturalWidth > 0`、两图与两Agent可见/位于视口、不同颜色及技能/图片基线样式，而不只是检查占位标签。

Daily目录 `checks/issue-12-evidence/20261130-220331-c4dec0/artifacts/` 的三图也已打开检查：

- `paseo-daily-restored-draft.png`：旧未发正文在替换后完整保留。
- `paseo-daily-agent-references.png`：在同一草稿追加两引用，名称/图标/颜色正确。
- `paseo-daily-agent-display-disabled.png`：关闭后普通名称正文与原草稿均保留。

## 真实失败及修复链

| 证据 | 观察与处理 |
| --- | --- |
| `queue-red.log` → `queue-green.log` | 既有actions新增queue取回测试真实RED：未保存身份；补齐本地显示字段后GREEN |
| `queue-send-red.log` → `queue-send-green.log` | 拒绝后队列保留，成功发送的本地行缺身份；补齐send-now/drain传递后GREEN，wire不带身份 |
| Browser `20261130-205002-47eeeb` | 独立开关不存在的真实RED；实现既有设置schema/UI/宿主读取。默认失败截图晚于清理，不当作缺开关的截图证明 |
| Browser `20261130-210532-4a646a` | 2PASS/2FAIL；queue正文延迟发布导致身份按空文本映射丢失；改为正文/身份原子恢复 |
| Browser `20261130-213138-1a5473` | 39PASS/3FAIL；队列取回通过，接着拒绝恢复缺身份，补回捕获的显示范围；另一项测试错误期待有草稿时仍有Stop按钮，改为原running tab状态，不改任务行为 |
| `migration-red.log` → `migration-green.log` | 开关刷新暴露strict持久化schema漏字段、整份草稿被拒绝。新增既有migration测试先读取undefined RED，再接纳/恢复显示范围7/7 GREEN，覆盖另一普通草稿不被丢弃 |
| Browser `20261130-214517-c80121` | 12PASS/1FAIL；新增前导空白覆盖揭示queue payload已trim但身份仍raw-relative，按原草稿偏移复制范围修复；最终第五轮13/13 GREEN |
| VM `20261130-220119-fac3ff`、`20261130-220159-8a94a1` | 原生测试fixture误用CLI路径 `agentProfiles`；实际CLI使用 `daemon.agentProfiles`（与runtime API顶层不同）。仅修正runner，原包不变；不是产品RED。之后两原生验收均PASS |

上述日志在 `checks/`，运行证据均已归档。此前模型连接 `ENOTFOUND chatgpt.com` 是提供方故障，不计产品失败。

## 限制与交付说明

- 两个产物沿用现有arm64本地 `.app`、ad-hoc签名、未notarize的流程；没有新增DMG发布、自动安装、更新服务或公开下载地址。
- mock provider用于隔离的消息发送/历史fixture；原生图片通过实际macOS包的附件路径读写与刷新验证。未使用真实模型凭据，未把模型执行效果作为显示功能验收。
- 窄图为真实Electron应用的430px渲染视口，不宣称验证其他操作系统或所有物理窗口尺寸。
- 独立审查/集成由父会话负责。只在本票分支交付，不反向合并integration、不关闭Issue、不改其他任务。
