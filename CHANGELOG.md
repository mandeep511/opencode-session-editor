# Changelog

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
