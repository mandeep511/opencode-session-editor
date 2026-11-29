# Agent storage map

Recast reads three local agent stores. They have different guarantees, and the
UI does not flatten those differences away.

## Detection order

| Source | CLI / data | Desktop | Windows Store |
| --- | --- | --- | --- |
| OpenCode | `~/.local/share/opencode/opencode.db` | `%LOCALAPPDATA%\Programs\ai.opencode.desktop` | — |
| Claude Code | `$CLAUDE_CONFIG_DIR` or `~/.claude` | `%APPDATA%\Claude`, `%LOCALAPPDATA%\Claude` (Windows); `~/Library/Application Support/Claude` (macOS); `~/.config/Claude` (Linux) | `%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude` |
| Codex | `$CODEX_HOME` or `~/.codex` | `%APPDATA%\Codex`, `%LOCALAPPDATA%\Codex`; `~/Library/Application Support/Codex` (macOS); `~/.config/Codex` (Linux) | `%LOCALAPPDATA%\Packages\OpenAI.Codex_*\LocalCache\Roaming\Codex` |

The Store package family name contains a publisher hash, so Recast enumerates
`%LOCALAPPDATA%\Packages` instead of hard-coding `Claude_pzs8sxrjxfjjc` or
`OpenAI.Codex_2p2nqsd0c76g0`.

Claude's MSIX manifest disables file-system write virtualisation for its real
profile. On the machine used to build this, the package sandbox held no session
data; the transcripts were still in `~/.claude` and Desktop metadata in
`%APPDATA%\Claude`. Recast reports that distinction instead of claiming the
package is the source.

## Claude Code

```
~/.claude/
  projects/<encoded-cwd>/<session-uuid>.jsonl     one append-only event log
  projects/<encoded-cwd>/<session-uuid>/subagents/agent-*.jsonl
  sessions/<pid>.json                             live-session registry
  claude-code-sessions/...                        only in Desktop: metadata
```

- **Transcript.** One JSON object per line. `user` and `assistant` records carry
  `message.content` blocks (`text`, `thinking` + `signature`, `tool_use`,
  `tool_result`, `image`). Metadata records (`custom-title`, `ai-title`,
  `last-prompt`, `tag`, `pr-link`) are outside the conversation DAG.
- **Resume.** Claude walks `parentUuid` backwards from the last record. Recast
  never changes ids, parents, timestamps, or block order. It rewrites only the
  text of a `text` block, or appends a `custom-title` record.
- **Signatures.** `thinking.thinking` is cryptographically signed. Recast shows
  it but never edits it.
- **Titles.** The last `custom-title` record wins. Desktop also stores
  `title` + `titleSource` in `local_*.json`; Recast appends the record and
  patches that file so both surfaces agree.
- **Writes.** The file is copied to
  `<recast-home>/backups/agents/claude/<session>/...`, rewritten through a
  sibling temp file + `fsync` + rename, then every line is parsed again and the
  line count is checked. The original line style (LF/CRLF) is preserved.
- **Live sessions.** `sessions/<pid>.json` names the session id, pid, status,
  and what it is waiting for. If that pid is alive and the id matches, the write
  is blocked until the user explicitly overrides it.

## Codex

```
~/.codex/
  state_5.sqlite                 threads, projects, names, archive state
  thread_history_1.sqlite        thread_items, thread_turns (derived)
  sessions/YYYY/MM/DD/rollout-*.jsonl[.zst]
  session_index.jsonl            legacy/compat name index
  thread-writer-locks/           advisory writer ownership
```

- **Canonical content is the rollout.** `thread_history` is a forward-only
  projection used for display and search. `resume` loads the model's context
  from the rollout, not from `thread_items`.
- **A title is safe.** `threads.name` is authoritative and is mirrored to
  `session_index.jsonl` so `codex resume <name>` still finds the thread.
- **A message edit is display-only.** Recast updates `item_json`,
  `item_type = json_extract(item_json, '$.type')`, and bumps
  `updated_at_ordinal` inside one transaction. It does not rewrite the rollout,
  does not renumber ordinals, and does not touch lineage offsets. The UI says
  this in the session warning and again in the review dialog.
- **Subagents.** Codex stores helper threads in the same tables with a
  `source` JSON such as `{"subagent":{"thread_spawn":...}}`. They are counted
  separately and hidden by default.
- **Writes.** Both databases are copied with SQLite's online backup API, the
  update runs in `BEGIN IMMEDIATE`, the rows are read back, and both databases
  run `quick_check`. A failure restores the consistent backup, not a raw file
  copy over a live WAL.
- **Busy.** Codex writer locks are advisory and stale files linger, so presence
  of a `.lock` file is not a busy signal. Recast treats a running Codex process
  as the conservative signal and requires an explicit override.

## What is intentionally absent

- Editing Claude `thinking`, `tool_use.input`, or `parentUuid`.
- Rewriting Codex rollouts, `.jsonl.zst`, or lineage offsets.
- Reading Claude Desktop's IndexedDB. It holds renderer state, not transcripts.
- Writing Codex `memories_*.sqlite` or `history.jsonl`; both are owned by their
  producers and are rebuilt from other state.
- Editing `~/.claude.json` or `auth.json`. Those hold account and trust state,
  not session history.

The general rule is the same as the OpenCode editor: a field is editable when
the producer can read it back without a second source of truth disagreeing.
Everything else is shown with a lock.
