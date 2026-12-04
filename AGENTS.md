# AGENTS.md

`@nejcm/dev-toolbar`: a zero-dependency React developer toolbar, published to npm.
Docs index: `docs/README.md`. Extension contract source of truth: `src/core/contract.ts`.
Layer rules, subpath wiring, the CSS copy and repo conventions are enforced by tests; their failure messages say how to fix.

- Gate: `bun run verify`. A change to `src/core`, `src/runtime` or `src/ext` also needs `bun run test:e2e`, which drives the playground in Chromium; e2e specs assert through the agent bridge, not markup selectors.
- New behaviour needs a test; a bug fix needs one that fails before the fix.
- Lint is `--max-warnings=0`. Suppress a warning only at its line, with a comment saying why.
- Changing the extension contract is a published-API change: say so in the PR, and read `docs/adr/ADR-003-contract-version-policy.md` before touching `CONTRACT_VERSION`.
- Merges are squash-only (a repository setting): the PR title becomes the commit on `main` that release-please reads, so `!` or `BREAKING CHANGE` belongs in the PR title and body, not in branch commits.
