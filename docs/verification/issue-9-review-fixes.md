# #9 审查修复验证

2026-11-30，工作分支 `fix/9-review-findings`。本次工作线程验证通过；父会话的独立 verifier/reviewer 与 integration 合并仍是后续门禁，不据此关闭 Issue。

## 四项发现及 RED/GREEN

| 发现 | 根因与最小修复 | 实际验证 |
| --- | --- | --- |
| P2 仅 Agent 增强开启时删除最后引用丢撤销 | 按增强启用状态保持编辑器挂载，不按引用数量卸载 | `20261130-222449-5b1a47` RED → `20261130-222945-cae2ba` GREEN；最终浏览器及最新实际 trial 包均通过最后引用删除/undo/redo；浏览器另含全关闭 textarea/普通发送反分支 |
| P2 新工作区切主机串引用身份 | 显式选择的本地显示范围记录可选 `sourceServerId`；显示、直接发送和队列入口过滤当前主机 | `20261130-223638-dbbc81` 同 ID/name 的 A→B 实际 RED；最终浏览器通过 B刷新重开、返回A、B编辑后不能复活A身份、B发送及已发送消息刷新 |
| P2 工作区已创建但 Agent 启动失败丢引用 | 既有 pending handoff 遗漏显示范围；补传并随正文恢复。另修复 child layout 在旧空doc应用引用、parent随后 owner replaceText 恢复正文的顺序：替换后复用既有引用/装饰 effects 按新doc同步，保持 imperative handle 稳定 | `20261130-225102-b13bf9` RED；仅补 handoff 后 `20261130-230034-03e37b` 开启分支仍真实 RED（正文/两图恢复但引用0），关闭分支PASS；最终开启/关闭两分支均通过两引用+两图恢复、原重试成功及发送后刷新 |
| P3 三处 trim 坐标平移重复 | 现有引用模块提取 `trimAgentReferenceRanges(rawText, references)`，明确 raw→trim 坐标，三个既有入口复用 | 公共 queue 接口新增无前导空白及空格/tab/换行两分支；重构前后53项均PASS；纳入最终270单测 |

`sourceServerId` 只属于客户端显示，不进入任务协议正文或执行配置。保留宿主原正文/附件跨主机归属行为；无来源的新工作区历史引用降级普通文字，可靠 host-scoped 会话草稿兼容旧数据。没有新增创建、重试、派发或通用引用框架。

### 诊断纠正与失败记录

- 两次疑似“新工作区刷新后空草稿”（224238/225102）并非已确认 hydration 缺陷：持久化正文/引用完整，失败前截图实际在宿主 startup 恢复的旧会话。测试改为通过既有 New workspace 入口重开并选择B。**未修改持久化 hydration、启动路由或主机选择持久化。** 上述 owner replacement 是另一项已确认的 live editor 同步修复。
- 首轮17项 `230034-03e37b` 为15PASS/2FAIL，沿用默认2 PW workers。跨host测试最终刷新前未等待发送确认；补等原有 `aria-busy=false` 后最终完整GREEN。该轮开启 handoff 的失败不是测试误判，按上表补修。最终明确单worker，不将旧轮冒充合规最终证据。
- 中间包 trial VM `233143-c55043` 在新增 Agent-only undo通过后，混合流程首个Agent菜单超时。发现 owner 补修改变 imperative handle identity，违反原输入ref只随挂/卸载改变的约束，改用 latest callback ref 保持稳定；未更改 native runner，最新包完整GREEN。保留原失败截图，不单独声称该超时只有这一种可能原因。
- 旧候选 VM `231359-285540`、`231525-dfacbd` 的PASS真实但已经过期；中间两轮包及其旧 renderer（3cb88454…、195b9332…）均不作为本次最终交付。

## 最终回归与同源证据

- 固定 Paseo **v0.18.1**，上游 `57bdc689cc2db3b310e3588cf535137114a317d4`，未升级宿主。
- 浏览器 **`20261130-232543-26d74e`：17/17 PASS，4.0m，1 worker，retries=0**。原13项混合编辑、IME、两图、技能、同名/重复引用、会话/主机、默认样式、队列编辑/禁用、普通发送、模糊Steer等回归及新增四项全部通过。
- ai-test Docker使用临时授权6GiB/1slot，Node heap3072、Metro1 worker；npm ci后使用锁定 **Playwright1.58.2** 安装及启动预检 Chromium，不借用镜像预装浏览器。memory.events 的 oom/oom_kill均0。23:42 GUI结束即通知父恢复预算，worker未修改共享配置。
- 最新 **13文件270单测PASS**（原267+2 trim分支+1来源/历史存储变体）；app typecheck PASS；11修改文件 oxlint 0 warnings/errors；native脚本 `node --check` PASS。
- 两个全新构建均完整重放00–15及对应profile；11修改宿主文件分别与工作宿主、实际最终浏览器副本逐字节一致。两份 cached diff check、root/host diff check、两包 deep/strict codesign 均PASS。
- 日志：`checks/stable-owner-{units,typecheck,lint}.log`、`final-single-worker-web-run.log`、`stable-{browser,trial,daily}-source-parity.txt`、`stable-build-integrity-{before,after}.log`、`issue-9-stable-{trial,daily}-{build,vm}.log`。

## 最终实际双包

以下路径均相对仓库根目录；不是旧 #12 或前两轮候选包。

- Trial：`checks/issue-9-stable-trial-build/packages/desktop/release/mac-arm64/Paseo Composer Trial.app`
- Daily：`checks/issue-9-stable-daily-build/packages/desktop/release/mac-arm64/Paseo.app`
- 各有同路径 `.app.build.json`；汇总 `checks/issue-9-stable-packages.json`。
- 构建发生在提交前：metadata 如实为 projectCommit **`79cdd02a9bf4e8a575b977ba31e578e885e868e5` + dirty**，并非声称该基线已包含补丁。实际生产输入以补丁15 **SHA-256 `8cb9f8682cb8d201ae416f0f42e377bc9218ecc51e0262b0b2db51aaa7bed7c6`** 及11文件逐字节证据绑定；最终提交包含同一补丁。
- 冻结输入 `checks/issue-9-stable-build-inputs/` 保存补丁、profile/构建及验证脚本指纹、HEAD/status、插件归档、browser runner；构建前后hash全部一致。最终浏览器取得锁并复制源码后、双包构建及VM期间无后续生产修改。

共同 renderer SHA-256：**`9bcc2f9df9d442b6226c5c96a437bca01309b8b0ddd0ee9edd2dec06bfb01465`**。

| 指纹 | Trial | Daily |
| --- | --- | --- |
| CodeResources | `6f1b93743217917f33507528c31ae3c540ce44146cedb51c4556681e20780ad2` | `b2ececaa59e5155e1f80fcbd250f2a282469a461f3ba802bdaaa39b71ccd8673` |
| app.asar | `5124e3f09dca6256a0c553345e8bccec7c455f31f9bce25ab2370540b3279a09` | `a1aeca7e62ea9189c5e1650d3065c584bcdd31af46af020febe8ed395f8e011a` |
| VM候选zip | `745f553e02de4db6d22e012350f1db38c54a0855596a50edb9481c6459b137f3` | `3c598ef828abe6ff643274d9eb51c3b863889316c90cf365d29194282a3466a7` |
| smoke脚本 | `c6aa687af8f4670d23fe9636cd947221a22e8b6acffc771cae73023a47cdd725` | `919c2aead0a79ba7a223f3f7390bc3c58aabeefa8ee2aec7de2f4a5e59bf93d0` |

app.asar含未修改的桌面/daemon部分，故可与旧包相同；本次客户端变化在app-dist，必须核对新renderer及CodeResources，不能仅以ASAR认定新包。

## 最新实际包 VM 与截图

- Trial **`20261130-234745-0753af` PASS**：Agent-only删除最后引用/Meta-Z/redo；原混合两Agent、技能、两张不同原生图片、中文标点，同一消息 draft/sent/restored × light/dark/narrow。
- Daily replacement **`20261130-234929-59d8a4` PASS**：旧daemon的PID/startedAt/serverId/home/listen不变；workspace、已装插件和未发草稿保留；Agent显示及独立开关刷新正确。
- 两项串行，使用既有隔离VM。旧包仅只读归档供VM，SHA-256 `eeaffb5824be6fcf34b299b98e97ecea2c5a89b6af2bdca9d815ff064ebc03c5`；没有在主Mac安装、启动或更新候选app/daemon。
- 已逐张打开最新trial的 `agent-only-last-reference-undo.png` 和九张 `agent-references-{draft,sent,restored}-{light,dark,narrow}.png`：undo后蓝色搜索图标/名称恢复；混合引用图标、颜色和两种图片可辨，正文及中文标点位置正确，窄视口换行无引用重叠/裁切。
- 已逐张打开最新daily的 `paseo-daily-{restored-draft,agent-references,agent-display-disabled}.png`：原正文完整保留，增强开启有两种图标/颜色，关闭后普通文字可读。
- 每个 `paseo-verification.json` 关联实际包指纹、归档、脚本及run结果。原始目录 `~/.local/state/ai-test/runs/<runId>/` 的完整结果副本在 `checks/issue-9-evidence/<runId>/`；重打包保留的 `candidate.zip`（以及daily的 `current.zip`）SHA-256与实际VM输入记录完全相同。
- 新工作区跨主机/启动失败分支由同源浏览器覆盖，不冒充原生VM分支覆盖。

执行的包/VM命令：

```sh
NODE_OPTIONS=--max-old-space-size=3072 scripts/build-macos.sh trial "$PWD/checks/issue-9-stable-trial-build"
NODE_OPTIONS=--max-old-space-size=3072 scripts/build-macos.sh daily "$PWD/checks/issue-9-stable-daily-build"
node scripts/macos-evidence.mjs verify references "$PWD/checks/issue-9-stable-trial-build/packages/desktop/release/mac-arm64/Paseo Composer Trial.app"
node scripts/macos-evidence.mjs verify replacement "$PWD/checks/issue-9-stable-daily-build/packages/desktop/release/mac-arm64/Paseo.app" /Applications/Paseo.app
```

## 交付边界

仍为arm64本地 `.app`、ad-hoc签名、未notarize；不新增DMG、自动安装或任务派发机制。隔离mock provider验证交互与提交边界，不证明真实模型编排效果。所有checks/历史失败保留供父归档；不写tracker、不关闭票，最终独立复审与integration合并由父负责。
