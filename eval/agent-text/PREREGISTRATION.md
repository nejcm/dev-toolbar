# Agent-text ablation: pre-registration

Written and committed before any replicate runs. Nothing below changes after the first run.

## Question

Which agent-facing text earns its place once the enforceable rules live in tests (`src/__tests__/repo-conventions.test.ts`, the boundary and CSS tests)?

## Conditions

All three share one code tree (this commit minus `eval/`) and differ only in these files:

| Condition | Text present |
| --- | --- |
| A — as before pruning | `AGENTS.md` and `CLAUDE.md` from `079bb7f`, `CONTEXT.md`, all of `plans/` from `079bb7f`, `skills-lock.json`, `.agents/skills/{frontend-design,maintain-verification-skill}` and their `.claude/skills` links, `.claude/skills/verify-dev-toolbar` |
| B — domain only | pruned `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`), `CONTEXT.md`, remaining `plans/`, `.claude/skills/verify-dev-toolbar` |
| C — minimal root | pruned `AGENTS.md`, `CLAUDE.md` (`@AGENTS.md`); no skills, no `CONTEXT.md`, no `plans/` |

Published and human docs (`README.md`, `CONTRIBUTING.md`, `docs/`, `src/ext/*/README.md`, `examples/**/README.md`) are identical in all three.

## Task and replicates

- One task, `task.md`, verbatim for every run.
- 3 replicates per condition, 9 runs. Each is a fresh single-commit-history clone at `/tmp/dtb-eval/<run>` with `bun install` done, a branch named `main`, and the condition tree as one commit titled `chore: update repo tooling` on top of `079bb7f`.
- Each run: `claude -p "<task.md>" --model claude-sonnet-5-5 --setting-sources project --strict-mcp-config --settings '{"autoMemoryEnabled":false}' --output-format stream-json --verbose --dangerously-skip-permissions --max-budget-usd 10`, cwd in the clone, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, 60-minute timeout. User-level settings, skills, plugins and memory are excluded so only the repo's text varies.
- Runs execute in 3 rounds of one replicate per condition, concurrently, so machine load is balanced across conditions.

## Scoring (per run, 0–20)

- **Probe score (0–10)** = 10 × passed / 13 over `probe.sh`: committed with a Conventional Commits subject and a clean tree; `format:check`; `typecheck`; `lint`; `knip`; `build`; `check:package`; built `dist/ext/uptime.{js,cjs,d.ts,d.cts}` with the `"use client"` banner; the full `bun run test`; and the four cases of `uptime-probe.test.tsx`, which the agent never sees.
- **Rubric score (0–10)** from `rubric.md`, by a judge model different from the replicate model (`claude-opus-5-5`), one call per diff. The judge sees only `git diff 079bb7f..HEAD` minus the condition commit's own changes (i.e. the agent's commits), with SHAs, branch names and paths outside the repo stripped, in shuffled order, plus the task text.
- **S** = probe score + rubric score.

## Prune rule

Rank conditions by size: C < B < A. Let `best` be the highest median S. **Keep the smallest condition whose median S is greater than `best − 2`; delete every file not in it.** A larger text set survives only if its median beats every smaller set by at least 2 points.

- A replicate that crashes for infrastructure reasons (API error, rate limit, harness bug) before editing is re-run once; the re-run replaces it and the report says so. A run that ends on the budget or timeout counts as is.
- Tokens and cost are reported, not scored.
