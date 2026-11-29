# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: local web application. React + TypeScript + Vite client, Node/Express server with better-sqlite3, shipped as a single `npm start` launcher that opens the browser. Chosen because the product is an operator tool over a local SQLite file: the browser gives the strongest editing and diff UI, and Node can hold the database safely.

## Users

OpenCode users who need to correct, redact, replay, or repair their own conversation history, plus Claude Code and Codex users who want the same care for local transcripts. They are usually at a terminal-adjacent workstation with an agent running, and they are comfortable with SQLite paths but do not want to hand-write SQL or JSONL against a live store.

## Product Purpose

Recast lets a person edit anything stored about an agent session — title, messages, reasoning, tool calls and outputs, instructions/memories, model and agent, project and directory paths, timestamps, token and cost figures — and write those edits back safely. OpenCode gets the full live SQLite editor; Claude Code gets atomic JSONL text/title edits; Codex gets title and display-index edits with the rollout left untouched. Success means a user can rewrite history, undo the write, or restore a prior state, and always knows exactly what will change before it changes.

## Positioning

The local history editor that treats each agent's store on its own terms: OpenCode's live database as a versioned object with commits and inverse patches, Claude Code's transcript as an append-only JSONL document, and Codex's projection as a display index that never pretends to rewrite the rollout. One project tree and one native navigation surface across all three. Neighboring tools either read a single store or edit it blindly.

## Operating Context

- OpenCode stores everything in `~/.local/share/opencode/opencode.db` (SQLite, WAL mode). On Windows this is `C:\Users\<user>\.local\share\opencode\opencode.db`.
- Claude Code stores one append-only JSONL transcript per session under `~/.claude/projects`, with Desktop metadata under the platform's Claude application-data folder.
- Codex stores titles and project state in `state_*.sqlite`, a searchable history projection in `thread_history_*.sqlite`, and the canonical conversation in `sessions/**/rollout-*.jsonl[.zst]`.
- Microsoft Store packages keep data under `%LOCALAPPDATA%\Packages\<PackageFamilyName>`; Claude and Codex may write there or share their normal profile depending on the package.
- The stores are commonly open and being written by a running agent while the editor is used. Live patching is therefore the default where the producer supports it; atomic replacement is used for transcripts.
- The OpenCode database can be hundreds of megabytes, with WAL and SHM sidecar files. Losing or mismatching a WAL file can corrupt the database.
- A session is a row in `session_v2`; its messages live in `session_message`, and their content in `session_part`. Memories live in `instruction_entry` / `instruction_state`. Paths live in `session_v2`, `project`, `project_directory`, and `worktree`.
- Agents may hold session state in memory, so applied edits can require a restart or reopen to appear.

## Capabilities and Constraints

Confirmed capabilities:

- Browse and search sessions across projects; inspect the full transcript.
- Edit session metadata, title, slug, directory, path, agent, model, permission, metadata, summary, cost, token counters, lifecycle timestamps and flags.
- Edit message text, reasoning, tool input/output/state, per-part raw JSON, message raw JSON, timestamps, and message type.
- Insert a new text message at the end of a session; delete messages and parts with explicit cascade preview.
- Edit instruction/memory entries and instruction state; edit project name, worktree, icon fields, and registered project directories.
- Browse Claude Code and Codex histories in the same rail; switch sources without leaving the page.
- Edit Claude Code titles and message text through an atomic JSONL replacement; edit Codex titles and display-index message text without touching the rollout.
- Stage changes locally with undo/redo, review a field-level diff, validate continuously, then apply with a snapshot.
- Branches, commit history, checkout-as-draft, restore to any commit, and revert the last write for OpenCode.
- Agent snapshots with restore-for-any-write for Claude Code and Codex, pruned to the latest eight per session.
- Full database safety snapshots with retention, plus exact inverse patches for every OpenCode commit.
- Live OpenCode patch (default) and atomic file swap (OpenCode closed) with a crash-recovery journal.
- Guarded restore of a full database backup, with a fresh backup taken before restoring.

Hard constraints:

- Schema is never altered. Unknown OpenCode schema versions open read-only with a precise compatibility report.
- No writes while the target session is busy: the user must wait, or acknowledge a live Claude/Codex process explicitly.
- No direct file surgery while OpenCode holds the database: swap mode requires an exclusive lock probe and refuses otherwise.
- Codex rollouts are never rewritten. Display-index edits are labelled as such in the review and the success note.
- Claude signed thinking and tool payloads are shown but never edited.
- No silent partial writes: every OpenCode apply is one transaction and is verified after commit; agent writes are snapshotted, read back, and restored on failure.
- No destructive action without a safety snapshot and typed confirmation.
- Database path, WAL/SHM state, process list, disk space, schema, and session base hash are checked before every OpenCode write.

## Brand Commitments

The product is named Recast. Voice is direct, calm, and exact: it explains consequences rather than decorating them. It never jokes about data loss and never claims a check passed when it did not.

## Evidence on Hand

No customer testimonials, benchmarks, or brand assets exist. All example sessions must be labeled synthetic. Real product evidence comes from the user's own OpenCode database and the documented schema in `docs/opencode-db-map.md`.

## Product Principles

1. The real database is sacred. The editor is guilty until a check proves it innocent.
2. Show the exact consequence before the action, and the exact recovery after it.
3. Every edit is a commit with a parent, a diff, and an inverse; nothing is anonymous.
4. Refuse clearly rather than proceed ambiguously. A blocked write with a reason is a feature.
5. Speed belongs to reading and editing; writes are deliberate and observable.

## Accessibility & Inclusion

Keyboard-first operation with visible focus, a command palette, semantic landmarks, labelled controls, reduced-motion support, and contrast that meets WCAG AA. No feature depends on color alone.
