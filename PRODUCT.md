# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: local web application. React + TypeScript + Vite client, Node/Express server with better-sqlite3, shipped as a single `npm start` launcher that opens the browser. Chosen because the product is an operator tool over a local SQLite file: the browser gives the strongest editing and diff UI, and Node can hold the database safely.

## Users

OpenCode users who need to correct, redact, replay, or repair their own conversation history. They are usually at a terminal-adjacent workstation with OpenCode Desktop or the CLI running, and they are comfortable with SQLite paths but do not want to hand-write SQL against a live 600 MB database.

## Product Purpose

Recast lets a person edit anything stored about an OpenCode session — title, messages, reasoning, tool calls and outputs, instructions/memories, model and agent, project and directory paths, timestamps, token and cost figures — and write those edits back to the real `opencode.db` without corrupting it. Success means a user can rewrite history, undo the write, or restore a prior database state, and always knows exactly what will change before it changes.

## Positioning

The only OpenCode session editor that treats a live production database as a versioned object: content-addressed bundles, branches and commits per session, pre-image verification against concurrent writes, single-transaction patches, full safety snapshots, and a recoverable swap journal. Neighboring tools either read the database or edit it blindly.

## Operating Context

- OpenCode stores everything in `~/.local/share/opencode/opencode.db` (SQLite, WAL mode). On Windows this is `C:\Users\<user>\.local\share\opencode\opencode.db`.
- The database is commonly open and being written by a running OpenCode Desktop/CLI process while the editor is used. Live patching is therefore the default write path; atomic file swap is available when OpenCode is closed.
- The database can be hundreds of megabytes, with WAL and SHM sidecar files. Losing or mismatching a WAL file can corrupt the database.
- A session is a row in `session_v2`; its messages live in `session_message`, and their content in `session_part`. Memories live in `instruction_entry` / `instruction_state`. Paths live in `session_v2`, `project`, `project_directory`, and `worktree`.
- OpenCode may hold session state in memory, so applied edits can require an OpenCode restart to appear in its UI.

## Capabilities and Constraints

Confirmed capabilities:

- Browse and search sessions across projects; inspect the full transcript.
- Edit session metadata, title, slug, directory, path, agent, model, permission, metadata, summary, cost, token counters, lifecycle timestamps and flags.
- Edit message text, reasoning, tool input/output/state, per-part raw JSON, message raw JSON, timestamps, and message type.
- Insert a new text message at the end of a session; delete messages and parts with explicit cascade preview.
- Edit instruction/memory entries and instruction state; edit project name, worktree, icon fields, and registered project directories.
- Stage changes locally with undo/redo, review a field-level diff, validate continuously, then apply as one commit.
- Branches, commit history, checkout-as-draft, restore to any commit, and revert the last write.
- Full database safety snapshots with retention, plus exact inverse patches for every commit.
- Live patch (default, OpenCode running) and atomic file swap (OpenCode closed) with a crash-recovery journal.
- Guarded restore of a full database backup, with a fresh backup taken before restoring.

Hard constraints:

- Schema is never altered. Unknown OpenCode schema versions open read-only with a precise compatibility report.
- No writes while the target session is busy: the user must wait for it to become idle.
- No direct file surgery while OpenCode holds the database: swap mode requires an exclusive lock probe and refuses otherwise.
- No silent partial writes: every apply is one transaction and is verified after commit; failures roll back or auto-revert.
- No destructive action without a safety snapshot and typed confirmation.
- Database path, WAL/SHM state, process list, disk space, schema, and session base hash are checked before every write.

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
