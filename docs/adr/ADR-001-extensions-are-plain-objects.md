# ADR-001 — Extensions are plain objects passed in as a prop

## Context

The shape of an extension is the package's real public API: first-party and third-party
extensions are written against it. Each first-party extension ships on its own subpath
and is bundled separately from core.

## Decision

An extension is a plain object, usually built by a factory that keeps its state in a
closure. `DevToolbarExtension` in `src/core/contract.ts` is the type. The consumer passes
it as a prop, `<DevToolbar extensions={[…]}>`, or registers it for a mounted subtree with
`useDevToolbar().register()`.

- **An extension imports only types from core.** Everything else arrives as arguments:
  slot props, and the `api` handed to `start()`. `api.getCommands()` and
  `api.getDiagnostics()` exist because of this rule.
- **There is no global registry.**
- **`id` is the identity.** Avoiding collisions is the consumer's responsibility; core
  keeps one extension per id and does not enforce namespacing.

## Why

- No bundler guarantees that a value imported from a subpath is the same module instance
  as the host's copy of core. Types erase, so they are safe. This rules out a base class,
  a `defineExtension()` helper and a shared React context.
- A registry filled on import breaks SSR (module state is shared across requests), two
  toolbars on one page, test isolation, and ordering, which would become import order.
- Extensions are not React components because core needs their order, priority, `hidden`
  and commands before it renders them.
- There is no `availability(ctx)`: core knows no identity, session or capabilities, so
  the consumer computes `hidden`.

The accepted cost is that the object owns its lifecycle and must be built once, outside
render. Core can only warn when it is not
([architecture.md](../architecture.md#extension-objects-must-be-referentially-stable)).
