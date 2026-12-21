# Changelog

## 0.2.0

- Recast now opens on a session list for three agents: OpenCode, Claude Code,
  and Codex. The source picker in the top bar switches between **All agents**
  and each source. The choice is remembered, and the last route is restored
  instead of showing a dashboard.
- The left rail is the same shape for every source: list or project tree,
  project filter, collapsible folders, session counts, and the project name in
  list rows. In **All agents** the tree groups by agent + project and keeps the
  source mark on the folder.
- Navigation is native. Sessions have real URLs (`/claude/<id>`,
  `/codex/<id>`, `/opencode/<id>`), browser Back and Forward work, the top bar
  has history arrows, `Alt+←` / `Alt+→` work, deep links reload, and staged
  work opens a guard before the route changes.
- LAN mode for mobile testing: `npm start -- --lan` serves the built client on
  every interface and prints the network URLs; `npm run dev:lan` does the same
  for the Vite dev server. It is opt-in, allows private-network origins, and
  still blocks public sites.
- A render error no longer leaves a blank tab. Session and app error boundaries
  show a recovery sheet with **Reload session**, **Back to sessions**, **Reload
  app**, **Copy error details**, and **Reset saved view**. Missing optional
  fields from an older server (such as `subagents`) are handled defensively, so
  a stale backend cannot crash the UI.
- OpenCode subagent runs no longer crowd the session rail. Child sessions are
  excluded from the rail, search, command palette, and session counts (project
  counts and the source picker included). A parent chat shows a collapsible
  **Subagents** strip, each `subagent` tool call expands to an **Open chat**
  link for its child session, and a subagent view shows **Subagent of …** with
  a way back to the parent.
- The add-message composer now builds real OpenCode rows instead of a single
  text box. Choose **You**, **Assistant**, **System**, or **Synthetic**; an
  assistant turn is assembled from ordered thinking, reply, and tool-call
  blocks (name, status, JSON input, output). Blocks can be reordered or removed,
  the draft previews exactly what will be inserted, and a staged draft reopens
  in the composer for editing.
- **Restart OpenCode** understands both desktop layouts: the legacy
  `OpenCode.exe` window and the Bun-based `opencode-desktop.exe` window with
  its `opencode-cli.exe` service. It finds the running or installed executable,
  closes the window, stops the CLI service, and relaunches the right binary.
- Source avatars are the actual OpenCode, Claude, and Codex marks. **All agents**
  is a three-mark cluster, not an unexplained ellipsis.
- Claude Code sessions are read from the real JSONL transcripts under
  `~/.claude/projects`, merged with Desktop metadata from
  `%APPDATA%\Claude\claude-code-sessions`. Titles come from Claude's own
  `custom-title` record; saving a title appends a new record and updates the
  Desktop copy when one exists.
- Claude message text is editable with atomic replace, a line-by-line JSON
  check, and a transcript snapshot. Signed thinking and tool payloads stay
  read-only. The live-session registry in `~/.claude/sessions` is used to hold
  writes while Claude owns the session.
- Codex threads are read from its SQLite state and history databases, with
  subagent threads counted separately. Titles are renamed in `threads.name` and
  the name index. Message edits update the display index only and say so in the
  UI: Codex rebuilds model context from the append-only rollout, which Recast
  deliberately leaves untouched.
- Large threads are windowed to the latest 300 entries with a "Load earlier"
  path, so a 2,300-entry Codex thread does not ship ten megabytes to the
  browser at once.
- Microsoft Store installs are detected through
  `%LOCALAPPDATA%\Packages`, including Claude and OpenAI Codex package families,
  and the app says whether the package has its own sandboxed profile or shares
  the normal `~/.claude` / `~/.codex` store. macOS and Linux desktop paths are
  included.
- Every agent write keeps a snapshot, verifies what it wrote, prunes to the
  latest eight per session, and can restore any snapshot with a fresh safety
  copy first.
- The command palette now searches every loaded source and can switch agents.
  OpenCode keeps its live database editor, commits, and inverse patches; the
  new sources use the same staging, review, backup, and verify language.

## 0.1.3

- The memories editor is no longer a JSON-only back door. New instruction
  entries open an inline composer with a required, duplicate-checked key and a
  typed value editor: text, number, toggle, or JSON.
- Existing values have the same type switch. Text preserves objects as pretty
  JSON, JSON accepts any valid value, and invalid JSON is explained inline and
  blocks staging.
- Raw invalid instruction values can be repaired: committing a new value clears
  the stale `value_raw` so the write uses the repaired value.
- The instruction-state maps are key/value tables with add, remove, and
  "copy from initial/current", plus a one-click JSON fallback. This is the
  actual shape of the epoch and current-instruction cache.
- Instruction entries show a value preview in the list, duplicate keys are
  refused, deleting an entry selects the next one, and destructive actions are
  quiet links instead of full-width red buttons.
- JSON fields across the app gained a Format action and an inline validity line;
  the message/part JSON editor gained Format too.

## 0.1.2

- The rail now has three independent sort layers: folder order, session order
  inside folders, and the flat list order. The Arrange panel keeps each choice
  on this device and stays open while you try an order.
- Folders default to A–Z; sessions inside them default to newest first.
- Long folders are paged after sorting, so "Show N more" reveals the next rows
  in the chosen order.
- The selected session stays in view when switching between list and tree.
- A session that OpenCode marks as mid-turn shows a working pulse in the rail
  and header. Apply is held until the turn ends, the review rechecks every five
  seconds, and a deliberate override is available after an explicit
  acknowledgement.
- Project field and folder edits warn when another session in the same project
  is working.
- Editing reasoning or a tool call opens its disclosure automatically, and long
  editors cap their height instead of pushing the transcript away.

## 0.1.1

- The session rail now switches between a flat list and a collapsible project
  tree. The tree remembers collapsed folders and pages long projects with a
  quiet "Show N more" row.
- The project filter is a purpose-built dropdown with per-project counts,
  keyboard navigation, and outside-click dismissal.
- Popup menus close on outside click, Escape, and selection; arrow keys move
  through menu items.
- Projects without a stored display name are labelled by folder instead of the
  full worktree path.
- Shortcut hints follow the host platform.
- Fixed the Vite dev proxy swallowing the client's `api` module.

## 0.1.0

The first public cut.

- Safe session editing for OpenCode: sessions, messages, parts, reasoning, tool
  calls, memories, projects, and registered folders.
- Live transactional patching, atomic file swap, full snapshots, inverse
  commits, and crash-recoverable journals.
- Field-level diffs, continuous validation, conflict detection, warning
  acknowledgement, and guarded restore.
- Desktop workspace with a session rail, document column, ledger context rail,
  and on-demand side panel.
- A separate mobile shell: full-screen session list, reader, bottom dock,
  full-screen sheets, and per-message action menus.
- Selector-based external store with copy-on-write edit staging.
- Custom lint guard rails, property and render tests, an edit-staging
  benchmark, and Lean proofs for pure algorithms.
- Generated token and skill ledger with OpenCode, Claude Code, and Codex log
  support.
