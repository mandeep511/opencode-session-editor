# Interface

Recast has one shell system over two stores. OpenCode uses the session store;
Claude Code and Codex use the library store. The shells do not reach into each
other's data access.

## Sources and the library

The source picker in the top bar is the only global navigation. It switches
between **All agents**, **OpenCode**, **Claude Code**, and **Codex**, and the
choice is persisted. The OpenCode screen keeps the full database editor. The
other sources share a rail shell with the same project tree, project filter,
list/tree switch, search, staging bar, and review dialog.

The app opens on the session list. A project tree groups sessions by project;
**All agents** groups by agent + project and keeps the source mark on the
folder. The centre pane is a blank work surface with a short "Choose a session"
line, not a landing page. The last session URL is restored on the next launch.

Navigation is tied to real URLs (`/claude/<id>`, `/codex/<id>`,
`/opencode/<id>`, `/all`). Browser Back/Forward, the top-bar history arrows, and
`Alt+←`/`Alt+→` all use the same route. A staged edit intercepts the move with
the navigation guard; staying restores the previous URL.

Mobile uses the same picker in its home header. It keeps one list and one reader;
the desktop context rail is replaced by warnings above the transcript and the
`⋯` menu.

## Breakpoints

| Width | Shell |
| --- | --- |
| `<= 900px` | Mobile: list, reader, bottom dock, sheets |
| `> 900px` | Desktop: rail + document |
| `>= 1380px` | Desktop adds the context rail |

The breakpoint lives in `src/web/media.ts` and is subscribed with
`useSyncExternalStore`, not an effect.

## Desktop

```
┌──────────┬──────────────────────────────┬──────────────┐
│ Sessions │  crumbs        undo redo ⋯   │ Session      │
│ search   │  Title                       │ facts        │
│ filter   │  folder · messages · model   │ commits      │
│ list     │  ─────────────────────────   │ checks       │
│          │  transcript                  │ safety       │
│          │  composer                    │              │
└──────────┴──────────────────────────────┴──────────────┘
```

- The document column is capped at 880px, or 840px when the context rail is
  present, so text measure stays readable.
- The context rail is read-only and quiet: facts, the last four commits, a check
  summary, and the latest snapshot. It is not a second settings screen.
- Changes, checks, and history open in a side panel. The panel is mounted only
  while open; closing it returns the document to full width.
- The message row keeps its actions on hover. Editing never reflows the list
  around a permanently open toolbar.

## Mobile

```
Home                              Reader
┌──────────────────────┐          ┌──────────────────────┐
│ Recast      db live  │          │ ‹ Title          ⋯   │
│ Sessions 3           │          │ Platform · 4 messages│
│ [search............] │          │                      │
│ [All][Project][...]  │          │ transcript           │
│ ┌──────────────────┐ │          │                      │
│ │ session card     │ │          │                      │
│ └──────────────────┘ │          ├──────────────────────┤
│ Snapshots  Settings  │          │ Fields  Review  History│
└──────────────────────┘          └──────────────────────┘
```

- Home is not the desktop rail. It has a large title, a full-width search, a
  horizontally scrollable project strip, and cards sized for a thumb.
- The reader has a compact title bar. Tapping the title edits it; the menu holds
  fields, memories, reload, snapshots, settings, and theme.
- Each message collapses its actions into one `⋯` menu. Desktop keeps the
  hover toolbar.
- Changes/checks/history open as a full-screen sheet. The apply review is a
  bottom sheet, and success is the same sheet with the commit, snapshot, restart
  guidance, and undo.
- The bottom dock is the primary navigation. It labels the current state:
  `Review N` when changes exist, otherwise `Checks` with the issue count.

## Store

`src/web/store.tsx` is a module-level external store for OpenCode.
`src/web/library.tsx` is the equivalent for the cross-agent library.
`src/web/nav.ts` owns the URL route, history index, and pending navigation
guard. Components subscribe to a slice, never to the whole state.

```tsx
const manifest = useAppState((state) => state.manifest);
const changes = useAppState((state) => state.validation?.diff.total ?? 0);
const actions = useActions();
```

Rules that keep it cheap:

- Select identity-stable slices. Do not select a fresh array or object from the
  store; derive filtered lists in `useMemo` from a selected source.
- Actions read `getState()` and are defined once. They never close over a
  render.
- Side effects belong to the action that caused them: debounced search inside
  `setQuery`, validation inside `stageEdits`, history fetch inside
  `openInspector("history")`, backups inside `setBackupsOpen(true)`.
- There is no `useEffect` in the client. Focus uses `autoFocus`, sizing uses
  event handlers and refs, and data loads from the action that opens a screen.
- Navigation is an external store too. `nav.ts` parses real paths, writes
  `pushState`/`replaceState`, listens to `popstate` once at startup, and applies
  the route through the same actions the UI uses. The route guard checks staged
  work before the URL moves; it never hides a discard behind a browser event.
- Edits use copy-on-write: one changed branch is copied, untouched branches keep
  their identity. `stageMessage` clones only the message being handed to a pure
  updater.

## Editing states

- **Clean**: stored value.
- **Staged**: amber dot, amber summary value, `edited` chip; the diff lives in
  Changes and nothing has been written.
- **Blocked**: checks explain the problem and the fix; Apply is disabled.
- **Warned**: Apply requires an explicit acknowledgement.
- **Conflict**: the session hash changed on disk; reload keeping edits or
  discard.
- **Applied**: a commit with an inverse, a snapshot, and an optional undo.

For Claude Code and Codex the same states are used, with a different final
engine:

- **Staged**: the stage bar names the count and repeats "Nothing is written yet".
- **Review**: the dialog shows every changed text inline as `−`/`+`, names the
  exact store, and states what the snapshot will contain.
- **Held**: a live Claude session or a running Codex process requires the
  explicit `Write anyway` checkbox.
- **Display-only**: Codex edits are labelled before the diff and again in the
  success note; the rollout is never described as rewritten.
- **Applied**: the success sheet shows the snapshot path, size, and time, and
  offers `Copy snapshot path`.
