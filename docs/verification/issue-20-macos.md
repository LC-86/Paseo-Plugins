# #20 段落批注：Mac 实包集成验收（重点 #23）

状态：**未执行——ai-test macOS 虚拟机不可达，没有任何 Mac 实包验收结果。** 下列只是已准备好、可复跑的脚本，**没有产生通过或失败的产品证据**。

## 阻塞（INFRA_ERROR，非产品失败）

- `20261203-115135-cdec46`、`20261203-115920-037683`：`虚拟机 AI-Test-macOS 在 180 秒内未能通过 SSH 连接；utmctl status 报告 started；SSH LocalHostName exit=255`。
- 直接核对：`ping 192.168.64.2` 100% 丢包；`ai-test doctor` 在本机无输出地挂起（已终止）。`ai-test status` 无占用锁，也无其他 macOS 任务。
- 按 ai-test 规则不改在主 Mac 桌面运行；也未擅自重启/修复 VM（宿主级操作）。需要用户处理 UTM 虚拟机 `AI-Test-macOS` 后重跑下面的命令。

## 已准备（本提交）

- `scripts/verify-macos-passages-integration.mjs <Paseo.app>`：对**只读的安装包副本**（默认 `/Applications/Paseo.app`，本机核对为 0.18.1）取 `app.asar`/`CodeResources`/renderer 指纹、`codesign --verify`，把 .app 压缩包、插件源码、recorder 夹具传入 VM（不传用户数据/凭据，主 Mac 不启动该 App、不动主 daemon），并在 `paseo-verification.json` 写入 app 指纹、插件/夹具/脚本/压缩包 SHA-256、项目 HEAD/dirty 状态与 run ID。
- `scripts/smoke-macos-passages-integration.mjs`（在 VM 内）：全新 daemon home 与 profile，由 App 自管 daemon；用 CLI 安装当前工作树插件与 recorder（`plugin ls` 与指纹写入 `plugins.json`，断言插件 `running`）。三个阶段互相独立，前一阶段失败不影响后续阶段取证，结果写 `integration-results.json`：
  - **A 纯文字**：非空草稿 `前文。后文。`；先取消一次，再依次批注第二个列表项和含空行/缩进的代码块；一次 Enter；断言 provider 边界收到的文字逐字等于草稿、只多一次接纳；两张卡片，分别展开、卡片内 Copy code 得到原代码；刷新后重复。
  - **B 图文**：智能体引用 + `/review` `$summarize` 技能 + 两张可区分图片（粘贴，走 App 真实附件存储）+ 批注；取消/保存/刷新恢复；recorder 以标志文件让 provider 明确拒绝（不接纳、不产生用户消息），核对草稿逐项恢复、无自动重发；删除标志后手动重试，核对 provider 收到一次、图片 `[红, 蓝]` 顺序与字节哈希；刷新后卡片与原图/引用是否共存（预期因 #23 已记录的契约缺口**失败**，不会被当作成功；断言失败时 `B-fidelity.json` 保留观察）。
  - **C 对照**：同一混排草稿不加批注，断言宿主原行引用顺序与两张图。
- `tests/web-fixtures/prompt-recorder-provider/`：夹具增加 `review`/`summarize` 技能命令、`t23-reject` 标志拒绝、`t23-reply.txt` 自定义回复（均为增量，默认行为不变；**Web 回归未在此改动后重跑**）。

## 复跑

```sh
node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app
```

结果在 `AI_TEST_RUN_DIR`（`summary.json`、`paseo-verification.json`、`integration-results.json`、截图）。若 `/Applications/Paseo.app` 因故不可用，可改用 #21 的已签名 trial（需自行指定其路径；该脚本以 `<name>.app` 的 Helper 名称推导，未对 trial 名称做过验证）。

## 未验证

脚本本身未在 VM 内执行过：选择器、provider 拒绝是否让宿主按“明确失败”恢复草稿、命令列表是否生成技能引用、粘贴图片进入行内等均为**未验证假设**。iPhone/Android 与跨设备已按用户要求延期。AC4 的已知缺口见 `issue-23.md`，结论不变。
