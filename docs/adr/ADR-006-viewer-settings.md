# ADR-006 — Viewer settings

## Context

Options are set by the **Consumer** in code. The **Viewer**, the person looking at the
bar, could change none of them without a rebuild
([`CONTEXT.md`](https://github.com/nejcm/dev-toolbar/blob/main/CONTEXT.md) defines the
terms). Settings persist in the Viewer's browser, so each storage key and its value shape
is published the moment it ships.

## Decision

Core owns a Settings menu behind a `⚙` button: position, density and colour scheme, then
for each extension whether it is shown in the bar and, if it declares `presets`, which
preset it uses. [api.md](../api.md#viewer-settings) has the full behaviour.

- **A stored Setting beats an uncontrolled Option; a controlled prop beats both.**
- **Choosing the Option's own value clears the Setting**, so a later change to the
  Consumer's default still reaches that Viewer.
- **"Shown in bar" is not `hidden`.** It removes the item from the bar and the `⋮` only.
  `hidden` stops the extension, and a layout checkbox must not switch off flag overrides
  or the agent bridge.
- **The preset is an optional slot prop, `CompactSlotProps.preset`**, sent only to an
  extension that lists it in `presets`.
- **One key per toolbar-wide Setting**, plus one record for the per-extension ones. A
  malformed value then loses one Setting, not all.
- **The `⚙` never collapses**, so a Viewer who hides every chip can still reset.

## Why

- Not an extension: it would have to write core state and other extensions' presets, and
  an extension only gets its own `api`.
- Not left to consumers: changing a factory option means building the extension again,
  which restarts its runtime.
- Not context: a slot prop keeps slot inputs declared in one place, and an extension
  would otherwise need a core hook, which
  [ADR-001](./ADR-001-extensions-are-plain-objects.md) rules out.

The accepted cost is that the `⚙` takes width in every bar; `settings={false}` removes it.
A new Setting is a new published key.
