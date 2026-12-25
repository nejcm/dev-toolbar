import { defineConfig } from "@playwright/test";

/**
 * Browser tests for the toolbar, driven through this playground.
 *
 * The library has no app of its own; the playground is the one place the real
 * shell and the real first-party extensions meet a real browser, so this is
 * where layout, stacking, keyboard shortcuts, persistence across a reload and
 * the agent bridge get proven. Everything jsdom can see stays in vitest.
 *
 * The server is a second Vite instance on :5274, never the `bun run dev`
 * playground on :5273 — a different origin means a different `localStorage`,
 * so a suite run cannot disturb a toolbar someone is looking at, and the
 * `verify-dev-toolbar` skill's rule about never driving an instance you did
 * not start holds. `dist/` must exist: `bun run test:e2e` at the repo root
 * builds first; CI has already built it by the time this runs.
 */
// Override with DTB_E2E_PORT when two suites must run on one machine (parallel
// worktrees, an agent and a human): a second Vite loses `--strictPort`, but the
// URL still answers from the first run's server, so Playwright proceeds against
// it and both runs' pages report into the bridge's single slot. The symptom is
// `connection.ambiguous: true` for the whole of bridge-http's poll.
const PORT = Number(process.env.DTB_E2E_PORT ?? 5274);
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  // Fails the run when `src/` is newer than `dist/`, or `dist/` is missing —
  // otherwise `bunx playwright test` here would silently prove the old build.
  globalSetup: "./e2e/global-setup.ts",
  outputDir: "./e2e-results/output",
  fullyParallel: true,
  // Playwright's default is half the cores, which leaves a 4-core runner idle.
  // All four measured only 4% faster than three, and Vite needs some room.
  workers: isCI ? 3 : undefined,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: isCI
    ? [["list"], ["github"], ["html", { outputFolder: "e2e-results/report", open: "never" }]]
    : [["list"], ["html", { outputFolder: "e2e-results/report", open: "never" }]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://localhost:${PORT}/`,
    // The verification map pins every measurement to 1280×800; keep them
    // comparable. At this width part of the bar collapses into `⋮`, which is
    // what the overflow spec relies on.
    viewport: { width: 1280, height: 800 },
    colorScheme: "light",
    // DOM snapshots are recorded for every test, passing or not, and cost over a
    // quarter of the run. `--trace on` brings them back for one local rerun.
    trace: { mode: "retain-on-failure", snapshots: false },
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      // No `devices[...]` profile on purpose: those set a Windows user agent,
      // and the toolbar reads the platform to decide whether `Mod` is Ctrl or
      // Cmd. Letting the browser report its own host keeps the shortcut specs
      // honest on both macOS and Linux (see `Toolbar.mod`).
      use: { browserName: "chromium" },
      testIgnore: /bridge-http/,
    },
    {
      // The dev-server bridge holds one snapshot slot, so two open pages make
      // its `connection.ambiguous` flag true and every read suspect. These
      // tests therefore run after everything else, serially, one page at a time.
      name: "bridge-http",
      use: { browserName: "chromium" },
      testMatch: /bridge-http/,
      dependencies: ["chromium"],
      workers: 1,
    },
  ],
  webServer: {
    command: `bunx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    // Vite mirrors the page console here, and the `boom` extension logs a
    // deliberate crash on every load — too loud to be useful.
    stdout: "ignore",
    stderr: "ignore",
  },
});
