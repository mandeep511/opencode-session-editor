# Patterns

This document explains the patterns Recast bans and the patterns it prefers.
The lint rules in `eslint/plugin.mjs` enforce the mechanical parts; this file
explains the reasoning so a future change can choose a better design instead of
copying a bad one.

## Effects

`useEffect` is the most common source of accidental complexity in React. It
turns a cause (a user action, a load, a resize) into a second render and a
dependency array, and then hides the real causality. Recast bans it.

| The effect you were about to write | What to do instead |
| --- | --- |
| Sync a prop into state | Derive it during render. If the input must be editable, keep the draft in the editor component and key it by the value's identity so an external change remounts it. |
| Fetch data when a screen opens | Fetch in the action that opens the screen (`setBackupsOpen(true)`, `loadSession`). The store owns loading state; the component stays pure. |
| Focus/select an input when it mounts or opens | `autoFocus` or a callback ref. Split the dialog into a mounted-only component so mount means open. |
| Measure an element after render | Callback ref, or measure in the event that changed the size. If layout must be read before paint, `useLayoutEffect` is still banned here; use a ref and an explicit measurement action. |
| Subscribe to an external store | `useSyncExternalStore` with a selector, subscribed once in the store. |
| React to a value change by calling another setter | Compute the next value from the current one during render; or call both setters from the same event handler. |
| Debounce a search | Debounce inside the action (`setQuery` owns the timer) and cancel the previous request. |
| Autoscroll after new messages | Scroll from the action that loaded the messages, after the state update, using `requestAnimationFrame`. |

If none of those apply, an effect may be correct. Annotate it:

```ts
// effect-allowed: third-party canvas has no event API and must be re-bound on size
useEffect(() => subscribeToCanvas(canvas), [canvas]);
```

The annotation is a promise that you considered the alternatives. It is not a
silencer.

## Selectors and the store

A single `{ state, actions }` context re-renders every consumer on every state
change. At 60 visible messages, typing one character in a title re-renders the
whole transcript and the inspector.

Recast uses an external store with `useSyncExternalStore`:

```ts
const messages = useAppState((state) => state.messages);
const actions = useActions(); // stable object, never re-renders by itself
```

Rules of thumb:

- Select the smallest value a component renders.
- Select records/arrays by identity; they only change when the store replaces
  them. Do not select a freshly filtered array unless the selector is memoised
  against the source.
- Keep derived lists in `useMemo` keyed by the source identity, not in the
  store.
- Actions are defined once and read `store.getState()`; they never close over a
  stale `state`.

## Keys

```tsx
// wrong: reordering the list moves local state to the wrong row
messages.map((message, index) => <MessageRow key={index} ... />)

// right
messages.map((message) => <MessageRow key={message.id} ... />)
```

The same applies to view state (open editors, selected tabs, focus) stored in a
row component. If the data has no id, create one when the item enters the list,
not during render.

## Memoization

`useMemo` and `useCallback` only help when their dependencies are stable.

```tsx
// wrong: a new object every render makes the memo useless
const rows = useMemo(() => filter(rows, { query }), [{ query }]);

// right
const rows = useMemo(() => filter(rows, query), [rows, query]);
```

Do not memoize a cheap expression. Do not wrap every component in `React.memo`;
measure first. The store selectors already prevent most unrelated renders.

## Copying values

`JSON.parse(JSON.stringify(value))` is not a deep clone. It loses `undefined`,
functions, `Date`, `Map`, `Set`, and typed arrays, and it serialises the entire
value even when one field changed.

```ts
// wrong
const next = JSON.parse(JSON.stringify(edits));

// right: structural sharing
const next = { ...edits, session: { ...edits.session, title } };
```

`structuredClone` is acceptable for one detached value that you are about to
hand to a pure updater. Do not clone the whole edit history on every keystroke.

## Membership and lookups

```ts
// wrong: O(n) per message, O(n²) for the transcript
messages.map((message) => deleted.includes(message.id));

// right
const deleted = new Set(edits.deleted);
messages.map((message) => deleted.has(message.id));
```

The same applies to `find`/`filter` inside a loop: build a `Map` keyed by id
once. The lint rule only catches the obvious shape; the reasoning applies to
server code too (N+1 queries).

## Context providers

```tsx
// wrong: every consumer re-renders when either state or actions changes
<StoreContext.Provider value={{ state, actions }}>

// right: split, memoise, or use an external store with selectors
<StateContext.Provider value={state}>
  <ActionsContext.Provider value={actions}>
```

Even a memoised `{ state, actions }` object changes whenever either half
changes. Split the halves when consumers only need one.

## Render purity

Render must depend only on props and state. These are not render work:

- `localStorage.getItem(...)` — read once in the store/module initializer.
- `new Date()` / `Date.now()` for a displayed timestamp — pass a value or
  compute it in the event that changes it.
- `crypto.randomUUID()` — generate the id when the item is created.
- `document.querySelector(...)` / measurements — use a ref.
- `fetch` — use a store action or an explicit resource.

Reading these during render makes output non-deterministic and blocks paint.
`recast/no-blocking-render-io` and `recast/no-render-time-work` enforce the
mechanical cases; the rule only sees a component's own body, so a helper called
from render must still be pure by discipline.

## SQL

SQL strings are assembled from identifiers and fixed fragments. Values always
travel as `?` placeholders. `recast/sql-template-guard` allows interpolation of
`quoteIdent(...)`, `selectColumns(...)`, `JSON.stringify(...)`, and local
fragments named in a small whitelist (`placeholders`, `columns`, `assignments`,
`where`, ...). Anything else is an error: a value in a template literal is how a
statement changes shape or becomes injectable.

```ts
// wrong
db.prepare(`SELECT * FROM ${table} WHERE id = ${id}`);

// right
const columns = selectColumns(table, ["id", "title"]);
db.prepare(`SELECT ${columns} FROM ${quoteIdent(table)} WHERE id = ?`).get(id);
```


## Server data access

- **Batch, do not loop.** `readMessageDetails` reads every draft message and its
  parts in two queries. A loop of `readMessageDetail` is N+1.
- **Join, do not count by unindexed column.** `session_part` has no index on
  `session_id`; count by joining through `session_message`.
- **Aggregate once.** `listProjects` reads all directories in one query and
  groups in memory instead of one query per project.
- **Cache with an invalidation story.** The session hash is cached for a few
  seconds and cleared on every Recast write. The status report is cached for
  1.5 s and cleared after writes/config changes. A cache without an invalidation
  point is a bug.
- **Never hash 100 MB per keystroke.** Validation uses the cached hash; the
  write path computes a fresh hash inside its transaction, so safety does not
  depend on the cache.
- **Page large data.** The manifest returns counts and metadata, not every
  message body. Message bodies are fetched in pages and located by sequence on
  demand.

## Promises and errors

- Prefix intentionally ignored promises with `void`.
- `async` functions that are used as event handlers must be wrapped:
  `onClick={() => { void save(); }}`, not `onClick={async () => save()}`.
- Throw `Error` subclasses (`AppError`), never strings.
- A discriminated union switch must handle every variant or have a default that
  is genuinely total. `@typescript-eslint/switch-exhaustiveness-check` enforces
  this.

## When to add a rule

Add a lint rule when a pattern is (a) mechanically detectable, (b) has a
concrete better replacement, and (c) has bitten or would bite this codebase.
A rule with no replacement in its message teaches nothing. A rule that fires on
legitimate code trains people to ignore lint.
