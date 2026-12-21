<p align="center">
  <img src="docs/media/mark.svg" width="56" height="56" alt="Recast mark">
</p>

<h1 align="center">Recast</h1>

<p align="center">
  <em>Edit your agent history safely — OpenCode, Claude Code, and Codex, with snapshots and undo.</em>
</p>

<p align="center">
  <a href="https://github.com/mandeep511/opencode-session-editor/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/mandeep511/opencode-session-editor/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-245243"></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520.11-245243">
  <img alt="OpenCode" src="https://img.shields.io/badge/edits-opencode.db-191c16">
  <img alt="Claude Code" src="https://img.shields.io/badge/reads-Claude%20Code-8a5236">
  <img alt="Codex" src="https://img.shields.io/badge/reads-Codex-405a6d">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/desktop-dark.png">
    <img src="docs/media/desktop-light.png" alt="Recast desktop: session rail, transcript, and ledger rail" width="100%">
  </picture>
</p>

<p align="center"><sub>Desktop keeps the conversation as a document, with a quiet ledger beside it.</sub></p>

<p align="center"><sub>Screenshots use the synthetic <code>npm run demo</code> database.</sub></p>

Recast opens the stores your agents already wrote, lets you rewrite the parts that are safe to touch, and puts them back without pretending a file rewrite is a text edit.

Titles. Messages. Reasoning. Tool input and output. Memories. Project paths. Timestamps, tokens, costs. If the agent stored it, Recast can stage it, show you the consequences, and write it with a snapshot and a verification step.

Nothing is a mystery mutation. Every change is a diff, a snapshot, and a read-back.

> [!IMPORTANT]
> Recast is deliberately tiered. OpenCode gets the full live-database editor: one transaction, a content hash recomputed inside it, verified rows, `quick_check`, commits, and an inverse. Claude Code gets atomic JSONL replacement and a parsed-line check. Codex gets a title rename and a display-index message edit; its append-only rollout is never rewritten, and the UI says so.

OpenCode also exposes its busy marker. A session that is mid-turn shows a working pulse in the rail and header, Apply is held until the turn ends, and the review rechecks every few seconds. Claude's live-session registry and Codex's running process are treated the same way: a write that may race an agent is held behind an explicit acknowledgement, not a silent retry.

## Three agents, one rail

The app opens on the session list, not a dashboard. A project tree groups sessions the way the agents do, the source picker in the top bar switches between **All agents**, **OpenCode**, **Claude Code**, and **Codex**, and the last route is restored on the next launch.

Subagent runs stay inside the chat that spawned them. They are left out of the rail and its counts; a parent session shows a collapsible **Subagents** strip, each `subagent` tool call links straight to the child chat, and an open subagent shows a back link to its parent.

Navigation is native. A session has a real URL (`/claude/<id>`, `/codex/<id>`, `/opencode/<id>`), browser Back and Forward move through it, the top bar keeps history arrows, `Alt+←` / `Alt+→` work, and a deep link reloads into the same session. Staged work opens a guard before the route changes; the URL returns to the session if you choose to stay.

| Source | What Recast reads | What it will write | The honest limit |
| --- | --- | --- | --- |
| **OpenCode** | `opencode.db` — sessions, messages, parts, instructions, projects | Everything the schema exposes, as one live transaction with commits and inverses | The schema gate still refuses a version it does not recognise |
| **Claude Code** | `~/.claude/projects/**/*.jsonl`, Desktop metadata under `%APPDATA%\Claude\claude-code-sessions` | Message text and titles, with an atomic transcript replace and a snapshot | Signed thinking and tool payloads stay read-only; live sessions hold the write |
| **Codex** | `state_5.sqlite`, `thread_history_1.sqlite`, and the rollout path recorded beside each thread | Titles and the display index; subagent threads are counted separately | A message edit changes what Codex shows on this device, not the model's next turn, because Codex rebuilds context from the rollout |

Large threads are windowed to the latest 300 entries with a **Load earlier** path. A 2,300-entry Codex thread should not ship ten megabytes to the browser before you can read it.

> [!NOTE]
> Codex is not OpenCode with a different file extension. Its rollout is append-only and is the model's actual context; `thread_history` is the searchable projection. Recast edits the projection and never pretends that changes the next turn. That is the honest version of "edit Codex history" today, and the review dialog repeats it before every write.

Microsoft Store installs are detected through `%LOCALAPPDATA%\Packages`, including Claude and OpenAI Codex package families. Recast reports whether the package has its own sandboxed profile or shares the normal `~/.claude` / `~/.codex` store, and the same path logic covers macOS and Linux desktop installs.

## What it edits

| Surface | What changes |
| --- | --- |
| **OpenCode sessions** | Title, slug, working directory, project, agent, model, permissions, metadata, share URL, cost, token counters, summary fields, lifecycle and archive state |
| **OpenCode messages** | Text, display text, reasoning, tool input/output/state, raw JSON, type, sequence, timestamps; add user, assistant, system, or synthetic turns (assistant turns with ordered thinking, replies, and tool calls); delete a message and its parts |
| **Memories** | Instruction entries, epoch and through-sequence, initial and current instruction maps |
| **Projects** | Name, worktree, icon fields, commands, sandboxes, registered folders |
| **Claude Code** | Session title, user and assistant message text; full transcript view with signed reasoning and tool calls read-only |
| **Codex** | Thread title, user and assistant message text in the display index; full thread view with commands, file changes, MCP calls, and subagent runs |

Adding a message is a structured composer, not a raw JSON box: choose You, Assistant, System, or Synthetic; assistant turns are built from ordered thinking, reply, and tool-call blocks, then staged as a draft you can edit before applying. After a live patch, **Restart OpenCode** handles both the legacy single-window build and the Bun-based desktop (`opencode-desktop.exe` with its `opencode-cli.exe` service), stopping the right processes and reopening whichever is installed.

Memories get the same care: entries use a typed value editor (text, number, toggle, or JSON) with an inline composer, and the instruction-state maps open as key/value tables. Raw JSON stays one click away when a value really is structural.

<details>
<summary><strong>The full write path, for the people who like receipts</strong></summary>

1. The UI reads from a read-only connection. A staged edit lives in browser memory.
2. The schema gate refuses an unfamiliar database before the editor opens.
3. Preflight checks the base hash, touched pre-images, disk space, project and parent rows, and the target session.
4. A live write opens `BEGIN IMMEDIATE`, recomputes the hash inside the transaction, and verifies every touched row before commit.
5. A full snapshot is written according to the snapshot policy. The commit stores the exact inverse of every changed row.
6. `quick_check` runs after commit. A failure auto-reverts the write; if that fails too, the snapshot path is surfaced.
7. Atomic file swap is available when OpenCode is closed. A journal makes an interrupted swap recoverable on the next launch; stale WAL/SHM files are never applied to the new file.
8. A conflict, a missing parent, a broken JSON shape, a busy session, or a failed check blocks the write and explains the recovery.
9. Claude Code and Codex use the same staging and review surface with their own engine: a transcript snapshot, an atomic replace or SQLite online backup, a read-back, and a restore path. Codex message edits are labelled display-only on purpose.

</details>

## Desktop is a desk. Mobile is a reader.

<p align="center">
  <img src="docs/media/mobile-home.png" width="235" alt="Recast mobile session list">
  &nbsp;&nbsp;
  <img src="docs/media/mobile-session.png" width="235" alt="Recast mobile conversation reader">
</p>

Desktop gives the session rail room: a project tree (or flat list), the same source picker as the rest of the app, a centred reading column, and — on wide screens — a ledger rail with facts, checks, and the latest snapshot. The Arrange panel keeps folder order, session order inside folders, and list order as separate choices. Changes open as a side panel when you ask for them.

Mobile is a different shell, not a squeezed desktop. A full-screen session list with the same source picker, one reader with a compact title bar, a bottom dock for **Fields · Review · History** in OpenCode, and a focused reader with **Refresh · ⋯** for Claude Code and Codex.

## Start

Windows:

```bat
recast.cmd
```

Any platform:

```bash
npm install
npm start
```

It builds once, serves on `127.0.0.1:5177` (next free port if taken), and opens the browser. Loopback only by default. No telemetry. No cloud.

To open Recast from your phone on the same Wi-Fi, start it in LAN mode:

```bash
npm start -- --lan      # built client, http://<your-ip>:5177
npm run dev:lan         # Vite dev server, http://<your-ip>:5173
```

The terminal prints the network URLs to use (for example `http://192.168.1.10:5177`, or `:5173` in dev). LAN mode is opt-in: it binds all interfaces and allows private-network origins while still blocking public websites. Anyone on that network who can reach the port can edit sessions, so use it on a network you trust and turn it off when you are done. If Windows Firewall prompts for Node.js, allow it on the current network.

OpenCode, Claude Code, and Codex are discovered from their normal local paths at launch. Nothing needs to be imported. If a source is missing, it stays in the picker with the paths Recast looked for instead of disappearing.

Want to try it without touching a real install?

```bash
npm run demo
```

That writes a synthetic OpenCode database with a few sessions, then prints the `RECAST_DB` path to use. Claude Code and Codex still read only the real local stores; point `RECAST_CLAUDE_HOME` or `RECAST_CODEX_HOME` at a copy if you want a disposable agent fixture.

## Receipts

This section is generated from the local agent logs of the people who actually built this checkout — not hand-typed marketing numbers. Recast itself was built in OpenCode; the generator also understands Claude Code and Codex histories. `npm run usage:update` reads those logs, writes [`docs/usage.json`](docs/usage.json), and refreshes the block below. A pre-push hook keeps it honest; CI checks that the committed snapshot and README agree. Run `npm run hooks:install` once to enable that hook. Cloud CI cannot see your laptop's chat history, so the snapshot is committed rather than regenerated in the cloud.

<!-- recast:usage:start -->

### The token ledger

6 sessions in this checkout moved 776M tokens through 1 model. Cache reads dominate, which is what a long agent loop actually looks like.

| Harness | Model | Input | Output | Reasoning | Cache read | Cache write |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| OpenCode | `opencode-go/deepseek-v4.1-flash` | 5,811,470 | 1,027,722 | 853,166 | 768,033,318 | 0 |
| **Total** | | **5,811,470** | **1,027,722** | **853,166** | **768,033,318** | **0** |

<sub>Window: Nov 29, 2026 to Dec 21, 2026 · sources: OpenCode. Counts are exactly what each harness recorded; cache reads are shown separately and are not double-counted in the totals above. Definitions and refresh instructions live in [docs/USAGE.md](docs/USAGE.md).</sub>

<!-- recast:usage:end -->

## Skills

The same generator reads explicit skill calls from the logs. If a harness has no matching history for this checkout, it is simply absent — no invented credits.

<!-- recast:skills:start -->

### Skills in the room

4 skills answered 5 calls while this checkout was being built.

| Skill | Harness | Calls |
| --- | --- | ---: |
| `browser` | OpenCode | 2 |
| `design-deeper` | OpenCode | 1 |
| `frontend-design` | OpenCode | 1 |
| `impeccable` | OpenCode | 1 |

<sub>Extracted from explicit skill tool calls in local session logs. No prompts or message bodies leave the machine.</sub>

<!-- recast:skills:end -->

## How this stays honest

The interesting part of Recast is not the CSS. It is the number of ways the code refuses to be clever.

`npm run check` is the merge gate: type-aware lint, custom guard rails, property tests, selector render tests, an edit-staging benchmark, the integration suite, and a check that the generated README matches its committed snapshot. `npm run verify` adds the Lean proofs.

### Lint as a design constraint

These are enforced by [`eslint.config.mjs`](eslint.config.mjs) and the small custom plugin in [`eslint/plugin.mjs`](eslint/plugin.mjs), with tests in [`eslint/rules.test.mjs`](eslint/rules.test.mjs).

| Guard rail | What it catches | The replacement it demands |
| --- | --- | --- |
| No effects | `useEffect` / `useLayoutEffect` as a synchronization blanket | Event handlers, callback refs, `autoFocus`, or `useSyncExternalStore` |
| Selector-only store | Whole-state subscriptions that re-render every message on a title keystroke | `useAppState(selector)` and stable `useActions()` |
| Stable keys | Index keys that move local editor state onto the wrong row | Message ids, commit ids, field keys |
| Copy-on-write | `JSON.parse(JSON.stringify(...))` deep clones | Copy the one branch that changed; clone one detached value only |
| No linear lookups in loops | `deleted.includes(id)` inside a message map | A `Set` or `Map` built once |
| No fresh provider values | Context values that defeat every consumer's memoization | Split state and actions, or the external store |
| Render purity | Clocks, random ids, DOM queries, and fetches inside render | Create ids when an item is created; load in the action that opens the screen |
| SQL identifiers only | Values interpolated into SQL templates | `?` placeholders and `quoteIdent` / `selectColumns` |
| Promise hygiene | Floating promises, async click handlers, non-`Error` throws | `void` where intentional, wrappers on handlers, `AppError` |

### Lean as a second opinion

The pure algorithms live in [`formal/`](formal/) and are proved with Lean 4: op inversion, canonical JSON equality, diff totals, sequence allocation, hash framing, and undo/redo. The models are small on purpose. They prove the algebra, not SQLite and not React; the integration suite still owns disk, transactions, and the filesystem.

```bash
npm run verify:formal   # lake build in formal/
npm run bench:assert    # endpoint budgets, not vibes
```

## Under the hood

```
src/server/   API, SQLite access, validation, apply / swap / backup engine
src/server/agents/  Claude Code JSONL and Codex SQLite adapters, detection, snapshots
src/web/      React client, selector stores, desktop and mobile shells
src/shared/   Types and field metadata shared by both sides
tests/        Integration, property, and render tests
formal/       Lean proofs for pure algorithms
docs/         Architecture, patterns, performance, UI, usage, formal mapping
```

The server is synchronous by default (`better-sqlite3`) because the safety story is simpler when one transaction owns one connection. Large sessions are read in pages; the manifest ships counts and metadata, not every message body. Session hashes are cached for a few seconds and cleared on writes; the write path always computes a fresh hash inside its transaction.

The per-source storage map, including the Codex rollout/projection split and the Microsoft Store paths, lives in [`docs/AGENT-STORAGE.md`](docs/AGENT-STORAGE.md).

## Contributing

Read [`AGENTS.md`](AGENTS.md) before changing behaviour, [`docs/PATTERNS.md`](docs/PATTERNS.md) before changing React or data access, and [`docs/UI.md`](docs/UI.md) before changing layout. The short version: the database is sacred, effects are not synchronization, and a blocked write with a reason is a feature.

```bash
npm run dev       # Vite + API with reload
npm run check     # everything CI runs
npm run verify    # check + Lean proofs
```

Do not test destructive paths against your only OpenCode database. `npm run demo` exists for a reason.

## License

MIT. See [`LICENSE`](LICENSE).

OpenCode, Claude, and Codex are trademarks of their respective owners. Their marks are used only to identify the local source being read; Recast is not affiliated with any of them. Provenance for the inlined paths is in [`src/web/brand/README.md`](src/web/brand/README.md).
