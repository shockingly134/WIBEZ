# CI and secret checks

`.github/workflows/ci.yml` installs the pinned pnpm version, applies the real
Postgres migrations, runs typecheck/lint/test/seed/build, and now runs
`pnpm security:secrets` against tracked text files before database work.

The scanner is a lightweight guard for accidental provider tokens, private
keys, common API-key prefixes, and non-placeholder provider secret assignments.
It is not a complete security audit. Review dependency findings and deployment
secret configuration separately. Provider keys belong in the authorized host
secret store and must never enter mobile/web bundles, Git, screenshots, logs,
fixtures, or public demos.

If a scanner finding is real, rotate the credential first, remove it from the
tracked history through the team's approved repository procedure, and then
rerun CI. Do not weaken the pattern to make a build green.
