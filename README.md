<p align="center">
  <img src="docs/media/mark.svg" width="56" height="56" alt="Recast mark">
</p>

<h1 align="center">Recast</h1>

<p align="center">
  <em>Edit your OpenCode sessions safely — messages, tools, titles, and costs, with snapshots and undo.</em>
</p>

<p align="center">
  <a href="https://github.com/mandeep511/opencode-session-editor/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/mandeep511/opencode-session-editor/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-245243"></a>
  <img alt="Node" src="https://img.shields.io/badge/node-%E2%89%A520.11-245243">
  <img alt="OpenCode" src="https://img.shields.io/badge/edits-opencode.db-191c16">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/desktop-dark.png">
    <img src="docs/media/desktop-light.png" alt="Recast desktop: session rail, transcript, and ledger rail" width="100%">
  </picture>
</p>

<p align="center"><sub>Desktop keeps the conversation as a document, with a quiet ledger beside it.</sub></p>

<p align="center"><sub>Screenshots use the synthetic <code>npm run demo</code> database.</sub></p>

Recast opens the real `opencode.db`, lets you rewrite anything a session remembers, and puts it back without pretending a database write is a text edit.

Titles. Messages. Reasoning. Tool input and output. Memories. Project paths. Timestamps, tokens, costs. If OpenCode stored it, Recast can stage it, show you the consequences, and write it as one verified commit.

Nothing is a mystery mutation. Every change is a diff, a snapshot, a commit, and an inverse.

> [!IMPORTANT]
> Recast edits a live SQLite database. It stages every change, takes a safety snapshot, recomputes the session hash inside the write transaction, verifies the touched rows, runs `quick_check` after commit, and keeps the inverse. OpenCode can stay open.

Recast also reads OpenCode's busy marker. A session that is mid-turn shows a working pulse in the rail and header, Apply is held until the turn ends, and the review rechecks every few seconds. If a busy marker is stale, the write stays blocked behind an explicit acknowledgement rather than a silent race.

## What it edits

| Surface | What changes |
| --- | --- |
| **Sessions** | Title, slug, working directory, project, agent, model, permissions, metadata, share URL, cost, token counters, summary fields, lifecycle and archive state |
| **Messages** | Text, display text, reasoning, tool input/output/state, raw JSON, type, sequence, timestamps; insert a message; delete a message and its parts |
| **Memories** | Instruction entries, epoch and through-sequence, initial and current instruction maps |
| **Projects** | Name, worktree, icon fields, commands, sandboxes, registered folders |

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

</details>

## Desktop is a desk. Mobile is a reader.

<p align="center">
  <img src="docs/media/mobile-home.png" width="235" alt="Recast mobile session list">
  &nbsp;&nbsp;
  <img src="docs/media/mobile-session.png" width="235" alt="Recast mobile conversation reader">
</p>

Desktop gives the conversation room: a session rail that switches between a flat list and a collapsible project tree, a centred reading column, and — on wide screens — a ledger rail with facts, recent commits, checks, and the latest snapshot. The Arrange panel keeps folder order, session order inside folders, and list order as separate choices. Changes open as a side panel when you ask for them.

Mobile is a different shell, not a squeezed desktop. A full-screen session list, one reader with a compact title bar, a bottom dock for **Fields · Review · History**, full-screen sheets, and one `⋯` menu per message.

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

It builds once, serves on `127.0.0.1:5177` (next free port if taken), and opens the browser. Loopback only. No telemetry. No cloud.

Want to try it without touching a real install?

```bash
npm run demo
```

That writes a synthetic database with a few sessions, then prints the `RECAST_DB` path to use.

## Receipts

This section is generated from the local agent logs of the people who actually built this checkout — not hand-typed marketing numbers. Recast itself was built in OpenCode; the generator also understands Claude Code and Codex histories. `npm run usage:update` reads those logs, writes [`docs/usage.json`](docs/usage.json), and refreshes the block below. A pre-push hook keeps it honest; CI checks that the committed snapshot and README agree. Run `npm run hooks:install` once to enable that hook. Cloud CI cannot see your laptop's chat history, so the snapshot is committed rather than regenerated in the cloud.

<!-- recast:usage:start -->

### The token ledger

4 sessions in this checkout moved 490M tokens through 1 model. Cache reads dominate, which is what a long agent loop actually looks like.

| Harness | Model | Input | Output | Reasoning | Cache read | Cache write |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| OpenCode | `opencode-go/deepseek-v4.1-flash` | 3,142,480 | 671,339 | 618,922 | 485,300,608 | 0 |
| **Total** | | **3,142,480** | **671,339** | **618,922** | **485,300,608** | **0** |

<sub>Window: Nov 29, 2026 · sources: OpenCode. Counts are exactly what each harness recorded; cache reads are shown separately and are not double-counted in the totals above. Definitions and refresh instructions live in [docs/USAGE.md](docs/USAGE.md).</sub>

<!-- recast:usage:end -->

## Skills

The same generator reads explicit skill calls from the logs. If a harness has no matching history for this checkout, it is simply absent — no invented credits.

<!-- recast:skills:start -->

### Skills in the room

3 skills answered 4 calls while this checkout was being built.

| Skill | Harness | Calls |
| --- | --- | ---: |
| `browser` | OpenCode | 2 |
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
src/web/      React client, selector store, desktop and mobile shells
src/shared/   Types and field metadata shared by both sides
tests/        Integration, property, and render tests
formal/       Lean proofs for pure algorithms
docs/         Architecture, patterns, performance, UI, usage, formal mapping
```

The server is synchronous by default (`better-sqlite3`) because the safety story is simpler when one transaction owns one connection. Large sessions are read in pages; the manifest ships counts and metadata, not every message body. Session hashes are cached for a few seconds and cleared on writes; the write path always computes a fresh hash inside its transaction.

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
