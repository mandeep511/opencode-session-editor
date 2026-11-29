# Working on Recast

Recast edits a live OpenCode SQLite database. The database is sacred; the web UI
is a fast, read-mostly surface over it. Read `PRODUCT.md` before changing
behaviour and `docs/PATTERNS.md` before changing React or data-access code.

## Commands that must pass

```bash
npm run typecheck      # TypeScript, no emit
npm run lint           # type-aware ESLint + Recast guard rails
npm run lint:rules     # tests for the custom ESLint rules
npm test               # server integration tests against a demo database
npm run check          # all of the above
npm run verify:formal  # Lean proofs for the pure algorithms (formal/)
npm run verify         # check + formal
npm run bench          # 100 MB synthetic database, endpoint timings
npm run bench:edits    # edit-staging microbenchmark (copy-on-write vs deep clone)
npm run bench:assert   # compare against bench/budgets.json
```

`npm run check` is the merge gate. A change that only adds a lint exception is
not done; the exception has to be justified in the code and in review.

## Hard rules

These are enforced by `eslint.config.mjs` and `eslint/plugin.mjs`, not by taste.

1. **No `useEffect` / `useLayoutEffect` / `useInsertionEffect`.**
   Effects are where stale closures, double fetches, and render cascades live.
   Derive during render, run side effects in the event that caused them, use a
   callback ref or `autoFocus` for DOM work, subscribe once with
   `useSyncExternalStore`, and load data in the action that opens the screen.
   If an effect is genuinely the only correct tool, put
   `// effect-allowed: <specific reason>` on the line above and explain why the
   alternatives cannot work. Do not use the annotation to avoid thinking.
   See `docs/PATTERNS.md#effects`.

2. **Select a slice of the store, never the whole state.**
   `useAppState(selector)` subscribes one component to one slice.
   `useActions()` returns stable commands. `useStore()` is banned: it makes a
   keystroke in the title re-render every message.

3. **Stable keys only.** No `key={index}`, `key={i}`, or `key={item.index}`.
   React reuses the wrong DOM and local state when a list reorders.

4. **No `JSON.parse(JSON.stringify(value))`.** It drops `undefined`, `Date`,
   `Map`, and `Set`, and serialises everything for a one-field change. Copy the
   branch you are changing; use `structuredClone` only for a single detached
   value.

5. **No linear membership tests inside a map/forEach loop.** Build a `Set` or
   `Map` once before the loop. `deleted.includes(id)` inside a message list is
   O(n²) and gets slower with every message.

6. **No fresh object as a context provider value.** Split state and actions,
   memoise, or use the external store with selectors. A new object defeats every
   consumer's memoization.

7. **No synchronous storage or layout reads during render.** Read once when the
   module or store is created, or inside the event handler that needs it.

8. **The web client never imports server code.** `src/web/api.ts` is the only
   boundary. Drag Node-only modules into the browser bundle and the token check
   is bypassed.

9. **Type-aware correctness matters.** Floating promises, misused promises,
   non-`Error` throws, and non-exhaustive discriminated-union switches are
   lint errors. `Op` in `src/server/ops.ts` is the canonical example: adding a
   variant must make every switch fail to compile or fail lint.

10. **Data safety beats convenience.** Never alter the OpenCode schema. Never
    write outside one transaction. Verify rows after commit. Keep the inverse
    patch, snapshot, and journal paths intact. A blocked write with a reason is
    a feature.

11. **Render must be pure.** No clocks, random ids, DOM queries, or `fetch` in a
    component's render body. Generate ids when the item is created and load data
    in the store action that opens the screen. `recast/no-render-time-work`
    enforces the direct cases.

12. **SQL is built from identifiers, never values.** Use `?` placeholders for
    values, `quoteIdent`/`selectColumns` for identifiers, and only whitelisted
    constant fragments. `recast/sql-template-guard` rejects anything else.

## Performance habits

- The server is synchronous on purpose (`better-sqlite3`). Do not introduce
  worker threads or async SQLite without a benchmark and a correctness argument.
- Cache only what can be invalidated. Session hashes, status reports, and
  process lists have explicit TTLs or invalidation points; see
  `docs/PERFORMANCE.md`.
- Read large sessions in pages. Never load every message body to render a list.
- Compute counts with indexed joins, not full scans. `session_part` has no
  `session_id` index; join through `session_message`.
- Prefer a single aggregate query over a per-row correlated subquery (N+1).
- When you touch a hot path, run `npm run bench` and compare
  `bench/last.json` with `bench/baseline.json`. Report p50 and p95, not a vibe.
- `npm run bench:assert` reads `bench/budgets.json`. Raise a budget only with a
  measurement and a note in `docs/PERFORMANCE.md`.

## Adding a lint rule

1. Add the rule to `eslint/plugin.mjs` with a message that names the concrete
   replacement.
2. Add valid and invalid cases to `eslint/rules.test.mjs`.
3. Run `npm run lint:rules`.
4. Enable the rule in `eslint.config.mjs` (start at `warn` only while migrating,
   then move to `error`).
5. Document it in `docs/PATTERNS.md` so the next agent learns the pattern, not
   just the rule name.

## Adding a formal proof

`formal/` contains a small Lean 4 project for pure algorithms: op inversion,
canonical JSON equality, diff totals, sequence allocation, hash framing, and
undo/redo. Add a theorem when you change one of those algorithms, map it in
`docs/FORMAL.md`, and run `npm run verify:formal`. Formal proofs do not replace
integration tests; they prove the algebra, not SQLite or React.
