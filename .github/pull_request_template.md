## What changed

<!-- A short description, plus the failure mode you were protecting against. -->

## Safety

- [ ] I did not change the OpenCode schema.
- [ ] Writes still happen inside one transaction and verify touched rows.
- [ ] I tested against `npm run demo`, a copy, or the fixtures — not my only database.
- [ ] A new or changed write path has an integration or property test.

## Checks

- [ ] `npm run check`
- [ ] `npm run verify:formal` when a pure algorithm changed
- [ ] `npm run usage:update` when the generated ledger changed
- [ ] Screenshots for visual changes, captured from the demo database

## Notes

<!-- Anything a reviewer should distrust, or a case you deliberately left alone. -->
