# Interface

Recast has two shells over one store. The data layer does not know which shell
is mounted, and neither shell reaches into the other's components.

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

`src/web/store.tsx` is a module-level external store. Components subscribe to a
slice, never to the whole state.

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
