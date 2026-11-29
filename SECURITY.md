# Security

Recast writes to a live database. Data-loss and corruption reports get priority.

## Report privately

Use GitHub's [private vulnerability reporting](https://github.com/mandeep511/opencode-session-editor/security/advisories/new).
Please do not open a public issue for a suspected data-safety problem.

Include:

- the Recast version and OpenCode version (`GET /api/status`),
- the failure mode and whether the live database was touched,
- whether a snapshot, inverse commit, or journal exists,
- a minimal reproduction against `npm run demo` or a copy of a database.

Redact absolute paths, session ids, tokens, and message bodies. A schema dump and
the relevant error are usually enough.

## In scope

- A write that corrupts or partially applies to the OpenCode database.
- A restore or swap path that loses data or leaves a stale WAL/SHM applied.
- A path traversal or token bypass in the local server.
- SQL built from values instead of bound parameters.
- A validation gap that lets an invalid session shape reach the database.

## Out of scope

- Vulnerabilities in OpenCode itself; report those to the OpenCode project.
- A deliberately malformed database that already fails SQLite integrity checks.
- Local attackers who can already edit your files or read your browser profile.
- Recast refusing a write you believe should be allowed; that is a product
  discussion, not a security report. Open an issue with the check output.

## Supported versions

The `main` branch is supported. Recast is pre-1.0; fixes land on `main` and in the
next tagged release.
