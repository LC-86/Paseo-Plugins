# #23：重试后分别验接纳、历史、画面和续聊

这是对[原 B/J 记录](../issue-23-retry-followup/README.md)的追加，不是插件修复。两次运行均使用 `ai-test` 在 UTM 内启动日常 Paseo.app 0.18.1 的副本、独立 daemon/profile 和测试接收端。没有使用日常会话。这里只验证“首次明确拒绝 → 手动重试 → 同一会话续聊”，不覆盖送达状态未知的超时。

| 实包运行 | 段落批注接纳 | 刷新后相同历史 | 原图和行内引用的画面检查 | 刷新后同会话续聊 | 严格结果 / 版本判读 |
| --- | --- | --- | --- | --- | --- |
| `20261203-202542-2b05a0`（干净 `ca5b391`） | 1 次 | **2 条，FAIL** | PASS | 新正文接纳 1 次，回复可刷新回看 | B FAIL、J PASS；仅命中已批准的历史例外 |
| `20261203-202723-20072c`（临时故障注入） | 1 次 | **2 条，FAIL** | **FAIL** | 新正文接纳 1 次，回复可刷新回看 | B FAIL、J PASS；**不可按历史例外放行** |

第二次只在 `observe(stage)` 截取重试行画面之前临时抛出 `TEST ONLY: simulate unavailable viewport capture`。`viewport-fault/integration-results.json` 保留了该错误及后续 J 的独立结果；抛错语句未提交。两次命令都退出 **1**。`KNOWN_HISTORY_ONLY` 不会把 B 改成 PASS；`BLOCKED` 在这里表示不符合该例外，不是接收端拒绝了下一问。

## 怎样复查

- `node --test tests/retry-verdicts.test.mjs`：不启动 GUI、不联网。`retry-evidence.json` 是第一行实包运行的回执、持久历史、屏幕行数和各项观察结果，只移除了接收端临时 `cwd`。离线测试调用与 Mac 相同的判读函数，比对 `retry-verdicts.json`，并改动输入构造反例。它不重新验证截图或执行插件。
- `node scripts/verify-macos-passages-integration.mjs /Applications/Paseo.app --retry-followup`：重跑隔离实包。重试一经接纳即保留会话，画面检查不决定 J 能否运行。计数使用从 B 开始到新问题发送前，以及从新问题发送到本次观察结束的连续回执；没有发送的下一问标为 `UNVERIFIED`，不写作“接纳 0 次”。
- `integration-results.json` 给出各阶段结果，`paseo-verification.json` 固定应用、插件、脚本及判读模块指纹。原始截图和日志在 `~/.local/state/ai-test/runs/<运行号>/`。本记录不代替 #24/#25 的移动端验证。
