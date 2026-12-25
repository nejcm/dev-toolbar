# ADR-002 — The shell renders in the light DOM

## Context

The toolbar is injected into somebody else's application, and neither side's CSS should
break the other. A shadow root is the usual answer, but extensions are user code that
renders inside the toolbar ([ADR-001](./ADR-001-extensions-are-plain-objects.md)).

## Decision

The shell renders in the light DOM, in a portal on `document.body`. Every core rule is
scoped by `[data-dev-toolbar]` and sits in `@layer dev-toolbar`, so it cannot reach app
markup and loses on purpose to the app's unlayered CSS.

The styling API is `--dtb-*` tokens, `data-dtb-part` attributes and a narrow `classNames`
map. Core's class names are not API.

## Why

- A shadow root breaks Tailwind, most CSS-in-JS, portals to `document.body` and
  components that measure themselves or read `:root` variables. The shell would get the
  isolation and every extension author would pay for it.
- An iframe has no shared React tree and cannot draw over the page, so `/ext/overlays`
  could not exist.
- High specificity or `!important` would win the fights core should lose: a consumer
  restyling the bar would have to escalate in turn.

The accepted cost is that a broad host rule such as `button { … }` can also break the
bar. [architecture.md](../architecture.md#light-dom-not-shadow-dom) has the remedy.
