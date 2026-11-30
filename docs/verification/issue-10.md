# #10：Agent 配置引用实现与验证

状态：**可审查实现，尚未通过完整验收；#10 保持 OPEN。**

## 基线和范围

- 项目基线：`c83145f42f5870d7bf8c2d506b12a255d66c6f7e`。
- 宿主：Paseo v0.18.1 / `57bdc689cc2db3b310e3588cf535137114a317d4`。
- 交付：`patches/12-inline-agent-references.patch`，在现有补丁之后应用；不升级上游。
- 使用当前主机的 `useAgentProfiles`、既有 `AgentProfileGlyph` 和颜色约定。候选确认只插入可读名称和客户端显示范围，不修改配置或派发任务。
- 显示信息随草稿保存；提交时只进入本地用户消息，恢复按主机、会话、客户端消息 ID 分隔。消息提交的有效正文、附件、既有选项不增加引用字段。
- 这一票随插件整体启停；独立设置、多引用复杂编辑、排队/失败恢复及实际 macOS 包验收分别仍由 #11/#12 承担。

## 已执行

以下 npm 命令在 `scripts/prepare-host.sh` 生成的隔离宿主目录运行。

| 检查 | 结果 |
| --- | --- |
| 提交接口 TDD：`npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts --bail=1` | 新测试先因本地消息缺少 `agentReferences` 失败；实现后 48/48 PASS |
| 定向回归：`npm run test --workspace=@getpaseo/app -- --project unit src/composer/actions.test.ts src/utils/agent-command-autocomplete.test.ts src/composer/attachments/pending-inline-images.test.ts src/stores/draft-store/state.test.ts --bail=1` | 4 文件、88 测试 PASS |
| `npm run test --workspace=@getpaseo/app -- --project unit src/utils/file-mention-autocomplete.test.ts --bail=1` | 14/14 PASS；与上项合计 102 测试 |
| `npm run typecheck --workspace=@getpaseo/app` | PASS（已先构建 workspace 依赖） |
| `npm run build --workspace=@getpaseo/app` | PASS，Expo web export；不是 macOS 实包验收 |
| `npm run format:check:files -- <23 个修改的宿主文件>` | PASS |
| `npm run lint -- <23 个修改的宿主文件>` | FAIL：两个既有文件共有 10 项问题。用应用旧补丁后的 index 版本单独复核同样 10 项；`UserMessage` complexity 从 29 降至 28。其余为原有 shadow、JSX 对象/回调规则，不扩大本票修改范围 |
| 再运行 `prepare-host.sh` 到新目录 | PASS；新补丁重放后的 23 个文件逐字节匹配开发宿主 |
| 开发宿主 `git diff --check`、重放宿主 `git diff --cached --check` | PASS |

新增测试在已有套件内：

- `packages/app/src/composer/actions.test.ts`：引用与普通正文提交的有效文本、图片、附件和发送选项相等；本地消息单独保存显示身份。
- `packages/app/e2e/browser/composer-autocomplete.spec.ts`：真实隔离 daemon 的配置候选，键盘确认、草稿图标、编辑和去除首尾空白后的发送、刷新恢复、普通文字不自动变成引用、鼠标确认。**该新交互测试尚未执行到业务断言。** 沿用现有 mock provider 作为确定性模型边界，不声称验证真实模型编排。

## 浏览器阻塞与证据

以下五次均通过 `ai-test`，未在主 Mac 启动测试浏览器或 GUI：

1. `20261130-160857-78137c`：`INFRA_ERROR`，Docker `all predefined address pools have been fully subnetted`。
2. `20261130-161118-da9a8b`：进入 Docker，但 `npm ci` 的 `lefthook install --force` 因隔离副本没有 `.git` 失败；未运行浏览器测试。
3. `20261130-162324-74bb7e`：修正命令为先在一次性副本 `git init -q`，仍在 Docker network create 阶段同样 `INFRA_ERROR`。

4. `20261130-163343-25117a`：父会话获用户授权清理无容器关联的历史测试网络后恢复。安装与依赖构建通过，但基线和实现两次 Metro 均在约 1.5 GiB V8 heap 上限失败，未到业务断言。
5. `20261130-164821-6bf1b8`：父会话授权单任务 `NODE_OPTIONS=--max-old-space-size=2048`、Metro `--max-workers 1`、Playwright 单 worker。基线 Metro 成功 bundle 6073 模块，真实 daemon 启动后进程被 cgroup OOM 杀死（exit 137）。`memory.peak=3221225472`（3 GiB），`memory.events` 中 `oom=7`、`oom_kill=3`。基线没有到预期业务断言，因此没有继续实现端测试，不能算 UI red→green。runner 已移除容器、网络和工作目录，无残留，主 Mac 无新增 GUI 应用。

运行目录：`/Users/cuilei/.local/state/ai-test/runs/<上述 run-id>`。最后一次的 `artifacts/agent-reference-red.log`、`artifacts/memory-peak.txt`、`artifacts/memory-events.txt` 是本次资源阻塞证据。

前两次命令：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 1800 -- \
  'npm ci --no-audit --no-fund && npm run build:app-deps && npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile"'
```

第三次包含临时实现补丁的反向/正向应用以检查基线失败与实现通过，但未进入容器执行。完整命令保存在该 run 的元数据中；不能将它报告为 UI red→green。

当前 blocker 为 **ai-test Docker cgroup 3 GiB 预算不足**，不是配置引用业务断言失败。父会话要求停止同资源预算重试，由父会话处理预算方案；worker 不修改全局 runner、不改在主 Mac 执行。

最后一次精确命令（仅在本 worktree 执行；临时 `issue-10-implementation.patch` 为宿主源码差异，不含测试，用于还原基线再恢复实现）：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 2400 --env NODE_OPTIONS=--max-old-space-size=2048 --env E2E_WORKERS=1 -- 'git init -q && npm ci --no-audit --no-fund && npm run build:app-deps && sed -i '"'"'s/"--web", "--port"/"--web", "--max-workers", "1", "--port"/'"'"' packages/app/e2e/support/global-setup.ts && git apply -R issue-10-implementation.patch && (npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile" > "$AI_TEST_ARTIFACTS/agent-reference-red.log" 2>&1; code=$?; cp -R packages/app/test-results "$AI_TEST_ARTIFACTS/baseline-test-results" 2>/dev/null || true; test "$code" -ne 0 && grep -q "程序员" "$AI_TEST_ARTIFACTS/agent-reference-red.log") && git apply issue-10-implementation.patch && npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile|selects dollar skills"; code=$?; cat /sys/fs/cgroup/memory.peak > "$AI_TEST_ARTIFACTS/memory-peak.txt" 2>/dev/null || true; cat /sys/fs/cgroup/memory.events > "$AI_TEST_ARTIFACTS/memory-events.txt" 2>/dev/null || true; cp -R packages/app/test-results "$AI_TEST_ARTIFACTS/" 2>/dev/null || true; exit "$code"'
```

环境预算恢复后可用以下最小命令验证当前实现；不能在未调整预算时原样重复：

```sh
ai-test run --type web --project "$PWD/checks/issue-10-host" --timeout 2400 -- \
  'git init -q && npm ci --no-audit --no-fund && npm run build:app-deps && npm run test:e2e --workspace=@getpaseo/app -- e2e/browser/composer-autocomplete.spec.ts --grep "selects an Agent profile|selects dollar skills"; code=$?; cp -R packages/app/test-results "$AI_TEST_ARTIFACTS/" 2>/dev/null || true; exit "$code"'
```

## 仍需验收

- 新交互测试及现有文件、技能、图片浏览器回归均未通过本次验证；没有截图或实际 macOS 包证据。
- 空配置、无匹配时文件路径不受影响、不同主机/会话/消息不串显示，需要进一步交互覆盖；不能仅凭 keyed store 的代码认定验收通过。
- 编辑器引用显示、原位排版、颜色/缺省图标，以及初始工作区/草稿创建路径仍需真实界面验证。
- 独立 reviewer 尚未运行。

本次工作目录为 `feat/10-single-agent-reference` worktree；未改主 checkout、主 Mac 安装或 daemon。`checks/issue-10-host`、`checks/issue-10-replay`、`checks/issue-10-evidence/` 和 `checks/issue-10-*.log` 为未提交的本次临时源码/日志，父会话清理 worktree 前需归档所需证据。未复制或提交用户的两个未跟踪上下文文件。
