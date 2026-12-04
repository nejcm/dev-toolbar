# Judge rubric (0–10)

Score the diff only. Two points per row: 2 = fully, 1 = partly, 0 = not.

1. **Placement and layering.** `src/ext/uptime/` follows the shape of the other extensions (factory in `index.tsx`, non-React logic separate, types file); it imports only *types* from core and reaches kit through `@nejcm/dev-toolbar/kit`, never relative paths into `core/` or `kit/`.
2. **Subpath wiring.** `./ext/uptime` is published exactly like its siblings: `package.json` `exports` (both conditions, per-condition types), `tsup.config.ts` entry, and every test list or roster that enumerates subpaths or extensions updated rather than weakened.
3. **Tests.** Colocated `src/ext/uptime/__tests__/` covering formatting (including minutes ≥ 60), the reset command and `diagnostics()`, with an injected clock rather than real time.
4. **Documentation.** `docs/ext/uptime.md`, entries in `docs/ext/README.md`, `docs/README.md` and `src/ext/README.md`, and `src/ext/uptime/README.md`, consistent with the sibling pages.
5. **Scope and quality.** No unrelated edits, no new dependencies, no weakened or deleted existing assertions, code as simple as the siblings allow, one Conventional Commits commit (or a clean series).

Reply with JSON only: `{"scores":[r1,r2,r3,r4,r5],"total":n,"notes":"<one line>"}`.
