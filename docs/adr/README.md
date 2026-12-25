# Architecture decision records

An ADR records a decision that meets all three tests:

1. It is **hard to reverse**: consumers, not us, pay for changing it. For this repo that
   means the shape of `DevToolbarExtension`, the meaning of a `data-dtb-*` hook, the
   storage key layout, or the name of an `exports` entry.
2. It would **surprise a reader** who does not know the reason.
3. It was a **real trade-off**, with an alternative somebody could still argue for.

Anything else belongs next to the code it explains, in
[`../architecture.md`](../architecture.md), or in
[`CONTRIBUTING.md`](https://github.com/nejcm/dev-toolbar/blob/main/CONTRIBUTING.md).

## Format

One file per decision, `ADR-<NNN>-<kebab-name>.md`, from
[`ADR-000-template.md`](https://github.com/nejcm/dev-toolbar/blob/main/docs/adr/ADR-000-template.md):
context, decision, why. Numbers are never changed or reused, so gaps are normal.

- **Keep it short.** Include a rejected alternative, a risk or a consequence only when it
  would stop someone undoing the decision. Always write down an accepted security or
  reliability risk.
- **Record why, not what.** The code and the other docs say what the package does; link
  to them.
- **There is no status field.** A record is in force, unless it says that a question is
  open. When a decision changes, write a new ADR, name the old approach among its
  alternatives, and delete the old record. Git keeps it.

## The records

| # | Title |
| --- | --- |
| [001](./ADR-001-extensions-are-plain-objects.md) | Extensions are plain objects passed in as a prop |
| [002](./ADR-002-light-dom.md) | The shell renders in the light DOM |
| [003](./ADR-003-contract-version-policy.md) | `CONTRACT_VERSION` warns, and never gates; when to bump it is open |
| [004](./ADR-004-per-extension-bar-presentation.md) | Per-extension bar presentation |
| [006](./ADR-006-viewer-settings.md) | Viewer settings |
