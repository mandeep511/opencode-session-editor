# Contributing

Recast edits a live SQLite database. The bar is correctness first, then speed,
then polish.

## Setup

```bash
npm install
npm run dev       # Vite + API
npm run check     # merge gate
```

Open `AGENTS.md` before changing behaviour, `docs/PATTERNS.md` before changing
React or data access, `docs/UI.md` before changing layout, and `docs/USAGE.md`
before touching the generated ledger.

## The rules that are not negotiable

- Never change the OpenCode schema.
- Never write outside one transaction.
- Verify touched rows after a write; keep the inverse, snapshot, and journal
  paths intact.
- Do not test destructive paths against your only OpenCode database. Use
  `npm run demo`, a copy, or the integration fixtures.
- Do not hand-edit the generated token or skill sections in `README.md`. Run
  `npm run usage:update` and commit `docs/usage.json` with it.

The custom ESLint rules are part of the product. A change that only adds an
exception is not done. If a rule is wrong, add a failing test in
`eslint/rules.test.mjs` and explain the replacement in the rule message and
`docs/PATTERNS.md`.

## Pull requests

- Keep the change focused.
- Add a property or integration test for a new pure algorithm or a new write
  path.
- Run `npm run verify` (check plus Lean proofs).
- Include a screenshot for a visual change, captured from `npm run demo`.
- Describe what could go wrong, not only what changed.

## Generated sections

The README ledger is generated from local agent logs:

```bash
npm run usage:update
npm run hooks:install   # refresh before every push
```

`npm run usage:check` runs in CI and fails if the README and the committed
snapshot disagree.
