# Web 回归：运行环境（6 GiB / 1 slot）

正式入口 `scripts/web-regression.sh <已 prepare-host 的 Paseo 源码绝对路径>` 通过 PATH 中的 `ai-test` 运行，并带 `--npm-cache`。
`--npm-cache` 要求 ai-test 含「只持久化 `_cacache`」的实现（提交 `d920a68` 或之后）。

## 为什么需要 6 GiB / 1 slot

默认配置是 4 slots / 3g。3g 下完整套件曾 cgroup OOM（exit 137，run `20261201-010316-00c178`）：Metro 预热、daemon 与浏览器同时常驻，峰值约 3.1–3.2 GB。阶段脚本把 Metro 限为 1 个 worker 只能降低峰值，**不能保证 3g 通过**；3g 下 OOM 或失败不得视为套件结论，也不要为此调大共享默认值。已授权的验收环境是 6g、1 slot（并行 slot 会叠加内存）。

## 从正确的 ai-test 代码重建 6g / 1 slot 环境

不修改共享配置（`~/.local/share/ai-test`、ai-test 仓库里的 `config.json`）、不修改默认值，也不依赖固定的 `/tmp` 路径：从 ai-test 仓库已提交的代码导出一份一次性副本，只在副本的 `config.json` 里改两项，并让这一次运行使用它。

```bash
# AI_TEST_SRC：含 --npm-cache 的 ai-test 仓库（git checkout）；提交 d920a68 或之后
AI_TEST_SRC=/path/to/ai-test-checkout
HOST=/abs/prepared-host-checkout

AT=$(mktemp -d "${TMPDIR:-/tmp}/ai-test-6g.XXXXXX")
git -C "$AI_TEST_SRC" archive HEAD | tar -x -C "$AT"
python3 - "$AT/config.json" <<'PY'
import json, sys
p = sys.argv[1]
c = json.load(open(p))
c["docker"]["slots"] = 1
c["docker"]["memory"] = "6g"
json.dump(c, open(p, "w"), indent=2)
PY
# 副本必须含 --npm-cache，否则不启动
grep -q -- '--npm-cache' "$AT/aitest/cli.py" &&
  PATH="$AT:$PATH" scripts/web-regression.sh "$HOST"
```

- `ai-test` 按脚本自身所在目录加载代码与 `config.json`，所以副本的配置只影响用 `PATH="$AT:$PATH"` 启动的这一次运行；`~/.local/state/ai-test` 下的运行记录、锁与 npm 缓存仍共用。
- 副本来自 `git archive HEAD`，只含已提交内容；未提交改动不会进入。
- 用完可 `rm -rf "$AT"`。
- 结果在 `AI_TEST_RUN_DIR` 的 `summary.json`；`memory.peak`、`memory.events` 在 `artifacts/`。
