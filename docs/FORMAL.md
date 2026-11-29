# Formal verification layer (Lean 4)

`formal/` is a small, self-contained Lean 4 project that proves invariants of the
*pure algorithms* Recast is built on: canonical JSON equality, op inversion, diff
totals, sequence allocation, hash framing, and undo/redo.

It is a proof of those algorithms — **not** a proof of the application. React
scheduling, SQLite transactions, the filesystem, the HTTP layer and the
JavaScript runtime are all outside the model. See
[what is deliberately not modelled](#what-is-deliberately-not-modelled).

```bash
node scripts/verify-lean.mjs   # from the repository root
```

The script finds `lake` on `PATH` (then in `%USERPROFILE%\.elan\bin` or
`$HOME/.elan/bin`), runs `lake build` in `formal/`, and exits non-zero if any
proof fails. `LAKE=/path/to/lake` overrides detection. `package.json` wires this
as `npm run verify:formal` (and `npm run verify` runs it after `npm run check`).

## Layout

| Path | Models | TypeScript source |
| --- | --- | --- |
| `formal/lean-toolchain` | pinned toolchain (`leanprover/lean4:v4.36.0`) | — |
| `formal/lakefile.toml` | package `recast-formal`, no dependencies (no mathlib, no Std) | — |
| `formal/Formal.lean` | imports every module | — |
| `formal/Formal/Canon.lean` | `JVal`, `norm`, key sorting, `undefined` dropping, the equality check | `src/server/ops.ts` `canonical()` |
| `formal/Formal/Ops.lean` | `Op`, `BeforeMatches`, `Consistent`, `apply`, `inverse` | `src/server/ops.ts` `Op`, `applyOps`, `inverseOps` |
| `formal/Formal/Diff.lean` | eight-category diff, `merge`, `total`, `buildDiff` | `src/server/draft.ts` `buildDiff`, `DiffSummary.total` |
| `formal/Formal/Seq.lean` | two-phase free/reassign of sequence numbers | `src/server/draft.ts` `planDraft` (seq handling) |
| `formal/Formal/Hash.lean` | length-prefixed framing, decoder, injectivity | `src/server/db.ts` `computeBaseHash` |
| `formal/Formal/History.lean` | `(past, present, future)` history | `src/web/store.tsx` `undo` / `redo` / `stageEdits` |

## What is proved

### Canonical JSON — `Formal/Canon.lean` (`src/server/ops.ts`)

`canonical(value)` normalises a value (arrays mapped, object keys sorted,
`undefined` properties dropped, `undefined` → `null`), then renders it with
`JSON.stringify`. The planner, `verifyOps` and `opsMatchCurrent` compare values
through this function.

| Theorem | What it gives you |
| --- | --- |
| `norm_idempotent` | normalising twice equals normalising once: a value and its stored canonical form are indistinguishable to `canonical()` |
| `normObj_idempotent`, `normObj_stable` | the object-body normaliser is a fixed point on its own output |
| `normObj_sorted`, `isort_sorted` | canonical objects list their keys in the order `KeyOrder` defines |
| `isort_id_of_sorted`, `insert_sorted` | sorting is stable and does not change already-canonical key lists |
| `norm_drop_undef_field` | dropping a property whose value is `undefined` does not change the canonical form (the `if (val !== undefined)` line) |
| `norm_no_undef` | normal forms never contain `undefined`, so a dropped key stays dropped |
| `normBody_eq`, `norm_obj_eq` | the single-pass body normaliser equals "drop, then normalise" |
| `sameCanonical_sound` | **soundness of the equality check**: equal canonical strings imply equal normal forms, so `canonical(a) === canonical(b)` never conflates two different values |
| `sameCanonical_complete` | equal normal forms always render to equal canonical strings |
| `mem_insert`, `mem_isort`, `le_mem_insert` | membership/sortedness support for the sorter |

### Op inversion — `Formal/Ops.lean` (`src/server/ops.ts`)

The state is modelled as functions (`String → Option JVal` for session, project
and instruction fields, `String → Bool` for the directory set, `Nat → Option Msg`
for messages) so each op is a pointwise `upd`, the pure shape of
`UPDATE ... WHERE key = ?`.

| Theorem | What it gives you |
| --- | --- |
| `inverseOp_involutive` | `inverseOps` on one op is an involution (`dir.add` ↔ `dir.remove`, insert ↔ delete, before ↔ after) |
| `inverse_involutive` | **`inverse (inverse ops) = ops`**: the inverse patch of a patch is the patch itself, which is why an inverse can be inverted when restoring history |
| `applyOp_inverse` | one op round-trips when its `before` payload matches the state |
| `apply_inverse` | **undo of a write**: if every op recorded the value it overwrote (`Consistent`), then `apply (inverse ops) (apply ops s) = s` |
| `apply_inverse_singleton` | the single-op corollary |
| `apply_append`, `inverse_cons`, `apply_cons` | sequencing lemmas: `apply (a ++ b) s = apply b (apply a s)` and inverting `op :: rest` inverts `rest` first |
| `upd_same`, `upd_noteq`, `upd_upd`, `upd_eq_self` | pointwise update algebra |

`Consistent` is exactly the guarantee `planDraft` gets by reading the database
immediately before building ops (and what `opsMatchCurrent` re-checks before
restoring history). Without it the theorem is false, as it must be: an op whose
`before` payload is stale would restore a stale value.

### Diff total — `Formal/Diff.lean` (`src/server/draft.ts`)

| Theorem | What it gives you |
| --- | --- |
| `total_eq_sum` | **`total` is the sum of the eight categories** (the TS code writes the sum out by hand; here it is derived from a fold) |
| `total_merge` | counts are additive when two diffs are merged |
| `merge_assoc`, `merge_empty_left`, `merge_empty_right` | merging is associative with the empty diff as identity |
| `buildDiff_append` | **composition**: `buildDiff (xs ++ ys) = merge (buildDiff xs) (buildDiff ys)`, so appending ops never loses or duplicates a category entry |
| `total_buildDiff_append` | the reported number of changes for `xs ++ ys` is the sum of the numbers for `xs` and `ys` |
| `buildDiff_singleton` | the fold base case matches the `switch` body |

### Sequence allocation — `Formal/Seq.lean` (`src/server/draft.ts`)

`planDraft` frees every old `seq` first and only then checks/allocates the new
ones. The model keeps the two phases (`freeSeqs`, `alloc`) and the row-level plan
(`planSeqs`).

| Theorem | What it gives you |
| --- | --- |
| `swap_naive_collision` | the bug the two-phase code exists for: without freeing, the naive check reports a collision on a plain swap |
| `swap_freed_empty` | freeing both old seqs empties the map when both messages are reassigned |
| `swap_freed_no_collision` | after freeing, the check for the swapped-to seq is negative — no false collision |
| `swap_first_alloc`, `swap_second_alloc`, `swap_alloc_both` | both allocations succeed and produce the swapped map |
| `swap_result` | the plan applies to the right rows (10↔20 swap seqs 1↔2) |
| `no_duplicate_seqs_after_swap` | **no duplicate seqs** after planning the swap |
| `planSeqs_positive` | **`seqs_positive`**: planning preserves positivity (schema and `validateMessage` both require `seq > 0`) |
| `planSeqs_ids` | planning never renumbers message ids |
| `collides_eq_false`, `alloc_cons_nodupKeys` | the `collides` check in phase 2 is exactly what keeps the seq map injective |
| `freeSeqs_nodupKeys` | freeing cannot introduce duplicate keys |
| `target?_mem` | the planner only allocates sequences that are actually in the plan |

### Hash framing — `Formal/Hash.lean` (`src/server/db.ts`)

`computeBaseHash` writes every column as `length:` followed by its bytes so the
digest cannot be confused by two fields with the same concatenation. The model
represents payloads as byte lists (`List Nat`; string/UTF-8 encoding is
abstracted) and frames them with a boundary atom.

| Theorem | What it gives you |
| --- | --- |
| `decode_encode` | the streaming decoder inverts the encoder |
| `decodeChunk_encodeChunk`, `decodeFuel_encode` | per-field and fuel-bounded decoding lemmas |
| `decodeChunk_shorter` | every field consumes at least one atom, so the framing is self-delimiting |
| `hash_framing_injective` | **`encode xs = encode ys → xs = ys`**: the framed stream determines the field list, so distinct field sequences never collide before SHA-256 |
| `withLen_injective` | the same for `(length, payload)` records: the length-prefixed records determine the payload list |
| `length_le_encode` | fuel bound: a field list of length `n` occupies at least `n` atoms |

### Undo/redo — `Formal/History.lean` (`src/web/store.tsx`)

`past` is stored most-recent-first here (the reverse of the TS array) so the
proofs are structural; the operations are the same.

| Theorem | What it gives you |
| --- | --- |
| `undo_redo_roundtrip` | undo followed by redo returns the exact history (with a non-empty past) |
| `redo_undo_roundtrip` | redo followed by undo returns the exact history |
| `undo_never_loses_present` | **`undo` never loses the present state**: it moves the current snapshot to the front of the redo stack |
| `push_clears_future` | `stageEdits` clears the redo stack (`future: []`) |
| `push_undo`, `push_undo_redo` | stage → undo → redo gets back to the staged history |
| `undo_empty_past`, `redo_empty_future` | both operations are the identity at the ends of the history |

## What is deliberately not modelled

* **React and the browser.** Render scheduling, `useSyncExternalStore`,
  selectors, memoisation and effects are not modelled. `History` models only the
  `(past, present, future)` algebra of `store.tsx`, not when React re-renders or
  which component sees which snapshot.
* **SQLite.** No transactions, rollback, constraints, triggers, row counts,
  `INSERT OR REPLACE` semantics, type affinity or `better-sqlite3` behaviour.
  `applyOps` is modelled as a pure state transition. The guarantee that the real
  write is atomic and verified comes from the transaction plus `verifyOps` at
  runtime; the proofs say nothing about it.
* **The filesystem and process environment.** Paths, permissions, `fsync`,
  symlinks, network drives, `.opencode` discovery and the demo database are all
  outside the model.
* **The HTTP/API layer.** Authentication, routing, request schemas and error
  mapping are not modelled.
* **SHA-256 itself.** `hash_framing_injective` proves the *framing* is
  unambiguous (the property the token relies on). It does not prove anything
  about the hash function, nor that the digest is collision-free.
* **String/JSON lexical details.** `Renderer` records that rendering is
  injective on normal forms instead of re-deriving JavaScript `JSON.stringify`
  and number formatting. That injectivity is the one assumption the
  canonical-JSON soundness theorem is stated against.
* **Key collation.** Object key order is an abstract total preorder
  (`KeyOrder`), not JavaScript's default string comparison. The proofs hold for
  any order satisfying totality and transitivity.
* **The 60-snapshot cap** in `store.tsx`. Dropping the oldest history entry is
  not modelled; the undo/redo theorems are stated for a history whose `past`
  (respectively `future`) is non-empty.
* **Message bodies and parts.** `Seq.lean` models only `(id, seq)`.

## Modelling assumptions, in one place

1. `Consistent s ops` (each op's `before` payload matches the state it is
   applied to) is assumed for `apply_inverse`. `planDraft` establishes it by
   reading the database immediately before building ops.
2. `Renderer.injective` (rendering is injective on `undefined`-free normal
   forms) is assumed for the canonical-JSON soundness theorem.
3. Payloads in `Hash.lean` are byte lists; the real code hashes UTF-8 bytes with
   a decimal length prefix. The proven property — the stream is self-delimiting —
   is what the real prefix provides.
4. `KeyOrder` is an abstract total preorder.

## Adding a theorem

When you change one of these algorithms, add or update the corresponding theorem
in `formal/`, map it in the table above, and run `node scripts/verify-lean.mjs`.
The build must stay warning-free and contain no `sorry`/`axiom`.

Formal proofs do not replace the integration tests in `tests/`: they prove the
algebra, not SQLite or React.
