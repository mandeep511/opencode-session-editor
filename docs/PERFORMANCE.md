# Performance

Recast is a local tool over a database that can be hundreds of megabytes. "It
feels fine on the demo database" is not evidence. This file records the measured
hot paths, the budgets, and the invariants that make the caches safe.

## How to measure

```bash
npm run bench            # builds/reuses a ~110 MB synthetic database
npm run bench:assert     # same, and fails if bench/budgets.json is exceeded
```

`bench/fixtures.ts` creates 120 sessions, one 12,000-message session, 71,700
parts, and kilobyte-scale JSON payloads. `scripts/bench.ts` starts the real
server against that database, warms each endpoint, and reports p50/p95 over
repeated requests. `bench/baseline.json` is the pre-optimization run;
`bench/last.json` is the latest run.

Measure on the same machine and with the same database. Report p50 and p95, not
a single request.

## Baseline and result

Run on Windows, Node 20.19, 112.6 MB database (23,900 messages, 71,700 parts).

| Endpoint | Baseline p50 | Baseline p95 | After p50 | After p95 | Change |
| --- | ---: | ---: | ---: | ---: | --- |
| `GET /status` | 2.6 ms | 654.0 ms | 2.0 ms | 4.5 ms | removed the per-request full process scan |
| `GET /sessions?q=` | 3.7 ms | 4.4 ms | 4.4 ms | 4.9 ms | sub-5 ms; within run-to-run noise |
| `GET /sessions?q=benchmark` | 3.9 ms | 4.7 ms | 4.2 ms | 4.9 ms | sub-5 ms; within run-to-run noise |
| `GET /projects` | 1.3 ms | 1.5 ms | 1.8 ms | 3.3 ms | removed N+1 directory reads; sub-5 ms |
| `GET /session/:id` (manifest) | 846.6 ms | 852.9 ms | 10.7 ms | 11.0 ms | **~79× faster** |
| `GET /session/:id/messages` | 6.4 ms | 7.8 ms | 8.6 ms | 12.6 ms | unchanged code; load noise |
| `GET /session/:id/search` | 6.8 ms | 7.2 ms | 6.4 ms | 6.5 ms | unchanged |
| `POST /validate` (title edit) | 422.0 ms | 436.7 ms | 5.2 ms | 27.1 ms | **~81× faster at p50** |

The first manifest after a cold cache still pays the full session hash
(hundreds of milliseconds on a very large session). Everything after that reuses
the cached hash for a short window. Writes always recompute a fresh hash inside
their SQLite transaction, so the cache never weakens safety.

### Edit staging (web)

Every keystroke in a message editor used to deep-clone the full edit set and
stable-stringify it to detect a no-op. With 500 staged drafts (~2 MB serialised),
`npm run bench:edits` measures:

| Path | p50 | p95 |
| --- | ---: | ---: |
| clone + stable stringify (old) | 30.33 ms | 35.59 ms |
| copy-on-write + reference equality | 0.22 ms | 0.41 ms |

That is a **93×** improvement at p50, and the cost now depends on the number of
keys rather than the size of their JSON. The script fails if the speedup drops
below 10×.

The transcript no longer re-renders every row when one row changes: each row is
memoised and receives only its own draft; day grouping is memoised against the
message list; the sidebar, inspector, dialogs and palette subscribe to the
slices they read instead of the whole app state. `tests/store-selectors.tsx`
mounts the real hooks and asserts that a theme change does not re-render a
component that selects only the project filter, and that a derived object
selector with an equality key does not loop.


## What changed

### Manifest: stop loading what the UI does not render

The manifest used to read every message summary (preview, byte count, tool
names) for the whole session, then count messages and parts with full scans. The
UI only needs counts, metadata, and a window of message bodies.

- `session_part` has no `session_id` index in the OpenCode schema, so
  `COUNT(*) WHERE session_id = ?` scans every part. `countSession` now joins
  through `session_message` and uses the primary key.
- The manifest no longer returns `messages: MessageSummary[]`.
- `jumpToMessage` uses `GET /session/:id/locate`, which finds a message by
  sequence and counts only the rows before it.

### Session hash: cache the expensive token

`computeBaseHash` hashes every editable byte of a session. It is the correct
optimistic-concurrency token, but it is not needed on every keystroke.

- `computeBaseHashCached` caches for 5 seconds.
- `resetConnections()` clears the cache on every Recast write and config change.
- The apply path still calls `computeBaseHash` fresh, twice: once before the
  write and once inside `BEGIN IMMEDIATE`. The cache is advisory only.
- The hash itself now batches native `hash.update` calls and selects explicit
  columns instead of `SELECT *`.

### Validation: skip work the draft did not ask for

- Title-only validation no longer reads every sequence row or every compaction
  row.
- Draft messages and parts are read in two batched queries
  (`readMessageDetails`), not one query pair per message.
- The manifest and validation share the cached hash.

### Status and process detection

- `/status` and `/health` are cached for 1.5 s and invalidated after writes,
  backups, restores, and config changes.
- Windows process detection uses `Get-Process -Name opencode*` instead of
  formatting every process with tasklist (~580 ms → ~300 ms), is cached for
  10 s, and is warmed at startup.
- The integrity cache survives a reconnect. It is updated by the write path and
  by an explicit deep health check; `/status` reports the last completed result
  instead of running `quick_check` again. A write preflight and `/health?deep=1`
  still run the full check.

### HTTP and assets

- `compression` gzips API JSON and static assets over 1 KB.
- Vite fingerprints assets; the server serves them `immutable` for a year and
  serves `index.html` with `no-cache`.
- React is split into a vendor chunk so a rebuild does not invalidate it.

## Cache invariants

A cache is only correct if there is a proof that it is invalidated.

| Cache | TTL | Invalidated by |
| --- | --- | --- |
| Session base hash | 5 s | Every apply/restore, config change, database path change, backup restore |
| Status / health report | 1.5 s | Apply, backup create/restore, config change, database path change |
| SQLite integrity result | until the next check | `quickCheck(true)` after a write, deep health request, startup check |
| Process list | 10 s | Forced scan before swap/restore and before the write preflight |
| Prepared statements | connection lifetime | `closeConnections()` |
| Session schema report | 5 s | Reconnect, schema force check before writes |

The write path never trusts a cache for correctness: it re-reads the schema,
re-hashes the session inside the transaction, verifies the rows after each op,
checks foreign keys, and runs `quick_check` when configured.

## Budgets

`bench/budgets.json` holds generous ceilings, not aspirational targets. They
exist to catch a regression that turns a 10 ms manifest into 800 ms again. Raise
a ceiling only with a new measurement and a note here.

## What is not measured yet

- Browser render counts and interaction latency. The store now supports slice
  selectors and the components are structured to use them; a React profiler
  harness is the next step.
- Swap-mode apply on a multi-hundred-megabyte database.
- Cold SQLite page cache after a reboot.
