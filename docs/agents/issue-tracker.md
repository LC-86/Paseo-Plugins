# Issue tracker

任务和规格放在 `LC-86/Paseo-Plugins` 的 GitHub Issues。`gh` 从仓库的 `origin` 识别目标。

## 常用操作

- 读取任务用 `gh issue view <number> --json number,title,body,labels,comments`。
- 查询任务用 `gh issue list`，按需加 `--state` 和 `--label`。
- 经用户授权后，用 `gh issue create` 提交任务或规格，用 `gh issue comment` 补充信息，用 `gh issue edit` 更新标签和负责人，用 `gh issue close` 关闭任务。多行正文用 `--body-file`。
- 关联子 Issue 时，先用 `gh api repos/LC-86/Paseo-Plugins/issues/<child> --jq .id` 取得子 Issue 的数据库 ID，再执行 `gh api --method POST repos/LC-86/Paseo-Plugins/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>`。如果无法使用子 Issue，在子任务正文加上 `Part of #<parent>`。

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **常用操作**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). GitHub reports `issue_dependencies_summary.blocked_by` (open blockers only, the live gate). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (`issue_dependencies_summary.blocked_by > 0`, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body-file <answer-file>`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.
