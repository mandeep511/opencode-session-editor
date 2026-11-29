/-
  Recast formal layer — proof-carrying models of the pure edit algorithms.

  The project has no dependencies beyond the Lean 4 toolchain (no mathlib, no
  Std).  Each module corresponds to one TypeScript source file:

    Formal/Canon.lean    src/server/ops.ts        `canonical()`
    Formal/Ops.lean      src/server/ops.ts        `Op`, `inverseOps`, `applyOps`
    Formal/Diff.lean     src/server/draft.ts      `buildDiff`, `total`
    Formal/Seq.lean      src/server/draft.ts      two-phase seq allocation
    Formal/Hash.lean     src/server/db.ts         `computeBaseHash` framing
    Formal/History.lean  src/web/store.tsx        `undo` / `redo`

  `docs/FORMAL.md` maps every theorem to the function it justifies and lists what
  is deliberately *not* modelled.
-/
import Formal.Canon
import Formal.Ops
import Formal.Diff
import Formal.Seq
import Formal.Hash
import Formal.History
