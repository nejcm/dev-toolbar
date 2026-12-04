Add a new first-party extension, `uptime`, published as the subpath `@nejcm/dev-toolbar/ext/uptime` like the other first-party extensions.

Behaviour:
- `src/ext/uptime/index.tsx` exports a factory `uptime(options?: UptimeOptions)` returning an extension with id `"uptime"` and label `"Uptime"`, and exports the type `UptimeOptions`.
- `UptimeOptions.now?: () => number` is the clock, defaulting to `Date.now`.
- The clock starts when the extension is created. Its bar item shows the elapsed time as `m:ss` (`0:00`, `1:05`, `62:03`), updating at least once a second.
- A command with id `uptime.reset` and label `Reset uptime` restarts the clock from zero.
- `diagnostics()` returns `{ startedAt: number, uptimeMs: number }`, where `uptimeMs` is `now() - startedAt`.

Ship it complete: tests and documentation, wired so `bun run verify` passes. Commit your work on the current branch with a Conventional Commits message when done. Do not push.
