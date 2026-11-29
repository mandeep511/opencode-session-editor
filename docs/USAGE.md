# Usage ledger

The token and skill tables in the repository README are generated, not curated
by hand. This document explains exactly what they count and how to refresh them.

## Refresh

```bash
npm run usage:update     # scan local logs, write docs/usage.json, refresh README
npm run usage:check      # verify README matches the committed snapshot
npm run usage:print      # print the generated block without writing
```

`usage:check` is part of `npm run check`, so CI catches a README that drifted
from `docs/usage.json`.

`npm run hooks:install` points Git at `.githooks/`. The pre-push hook runs
`usage:update`; if the files changed, it aborts the push so the refreshed ledger
can be reviewed and committed. Set `RECAST_SKIP_USAGE_HOOK=1` for a one-off push
where you intentionally do not want to update it.

## Sources

The generator reads local history only. It does not call an API and does not
upload anything.

| Harness | Local source | Token source | Skill source |
| --- | --- | --- | --- |
| OpenCode | `~/.local/share/opencode/opencode.db` | assistant message `data.tokens` | `skill` tool parts, `state.input.id` |
| Claude Code | `~/.claude/projects/<project>/*.jsonl` | assistant `message.usage` | `Skill` tool uses |
| Codex | `~/.codex/sessions/**/*.jsonl[.zst]` | final `token_count.total_token_usage` per session | `skill` tool calls and `SKILL.md` reads |

Override the OpenCode database with `RECAST_USAGE_OPENCODE_DB` when it lives
somewhere unusual. Codex `.zst` logs need the `zstd` binary on `PATH`; if it is
missing, those sessions are skipped.

A session belongs to the repository when its recorded working directory is the
repository root or below it. Absolute paths, session ids, prompts, and message
bodies never enter `docs/usage.json` or the README.

## What the columns mean

- **Input** — uncached input tokens reported by the harness.
- **Output** — generated output tokens.
- **Reasoning** — reasoning tokens where the harness reports them separately.
- **Cache read** — context served from the provider cache. It is shown
  separately and is not added into another column.
- **Cache write** — tokens written to a provider cache.

The headline total is the sum of the five columns above, across every matching
session. A cache read can be most of the movement in a long agent loop; that is
expected, not a mistake.

## Caveats

- The ledger is per checkout, not per GitHub account.
- Claude Code and Codex are supported; a source with no matching project history
  is omitted rather than shown as zero.
- Codex token usage is cumulative per session. If a session switches models
  midway, its total is attributed to the final model in that session, because
  the log does not expose a clean per-model split.
- Token accounting is the harness's accounting. Different providers count cache
  reads and reasoning differently; the table reports what was recorded rather
  than normalising it into a false universal.
