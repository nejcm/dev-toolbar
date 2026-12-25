# ADR-003 — `CONTRACT_VERSION` warns, and never gates

## Context

An extension may declare `contractVersion`, and core compares it with `CONTRACT_VERSION`.
Core cannot know what a mismatch means: an extension on `2` may work fully against a core
on `1`.

## Decision

A mismatch logs one `console.warn` per extension id and changes nothing else. An absent
`contractVersion` is silent. The field is documentation, not a compatibility guarantee.

## Why

Refusing to render would turn a warning into an outage, and would be a breaking change
for every extension that declares a number. The compatibility signal is the extension's
`peerDependencies` range on `@nejcm/dev-toolbar`.

## Open question: when to bump

| Option | Cost |
| --- | --- |
| **A. Breaking changes only** | The number cannot say "needs at least": an extension on `1` may use a field an older core on `1` lacks. |
| **B. Every contract change** | Extensions cannot import the constant ([ADR-001](./ADR-001-extensions-are-plain-objects.md)), so each additive change means updating every hand-kept copy. The number gets noisy and stops being read. |
| **C. Drop the field, rely on semver** | Removing a published field is itself breaking, and it loses the warning, which is useful when two copies of core are installed. |

Precedent is mixed. Additive changes before `0.1.0` did not bump. Contract `2` did, though
it is additive for anyone *writing* an extension. It is not additive for anyone
*constructing* an `ExtensionRuntimeApi`, such as a fake in a test, because
`invokeCommand` is required. Whichever option wins must say which side of the contract
"additive" means.

Until this is settled, do not bump silently: raise it in the PR description, as
[CONTRIBUTING.md](https://github.com/nejcm/dev-toolbar/blob/main/CONTRIBUTING.md#contract_version)
says. To settle it, record the choice in a new ADR and delete this one.
