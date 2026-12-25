# ADR-004 — Per-extension bar presentation

## Context

A consumer needs to change how an extension's bar control looks without forking it. The
setting lives in the factory options of nine published subpaths, so a wrong shape means
nine deprecations.

## Decision

Each extension factory takes one `presentation` option with four parts: `preset`, `icon`,
`render` and `name`. The vocabulary and resolvers live in `src/kit/`;
[kit.md](../kit.md#presentation) documents them.

- **A preset changes text, not state.** The extension keeps its element, its `data-dtb-*`
  attributes and its severity children under every preset and every `render`.
- **`"default"` resolves to `null`**, so an extension that sets nothing paints its own
  defaults.
- **Icons are the consumer's `ReactNode`s.** No icon set ships, and none is a peer.
- **A `ReactNode` never enters a store snapshot.** Snapshots are compared by value and
  serialised by `diagnostics()`, and a React element is cyclic. So `PromotedFlag.icon`
  stays a `string`; a rich icon goes through `PromotedFlag.presentation.icon`.
- **`/ext/agent` and `/ext/command-menu` take only `icon` and `name`.** They have no value
  or separate short text, so the other presets would do nothing.
- **The `⋮` menu paints full text under every preset, but honours `render`.** A preset is
  the library's choice and must be safe. A callback is the consumer's, and dropping its
  output in one of two places would be the worse surprise; `ctx.isOverflowed` lets it
  branch.

## Why

- One grouped option, not four: the parts mean little apart, and it allows the shorthand
  `presentation: "icon"`.
- A closed set of presets, not an `{ icon, label, value }` record: most of the record's
  combinations are meaningless, and each would need an answer.
- Not a preset-or-callback union: "custom when severity is bad, the preset otherwise"
  needs both, and a union leaves nowhere for `icon`.
- Not a consumer-wide default on `<DevToolbar>`: it would need a contract change.
  [ADR-006](./ADR-006-viewer-settings.md) passes only the Viewer's preset through core.
- Not exposing `runtime` for consumers to render from: a far larger published surface.

The accepted cost is that a view type passed to a callback is contravariant, so renaming
one of its fields breaks consumers. Pass a type built for display, not internal state. The
option bags are published API: a PR that changes one says so, even though
`CONTRACT_VERSION` does not move.

## Left open

- `/ext/metrics`' `⋮` rows are named by their content, so a `render` that paints no text
  leaves only `title`. Adding a default `aria-label` would change the announced name for
  everyone.
- `Chip`'s `icon` and `iconProps` slots have no first-party users, because `render` needs
  one children tree as its `fallback`. They stay for third parties and can go if nobody
  uses them.
