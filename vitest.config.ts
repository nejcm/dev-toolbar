import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const include = ["src/**/*.test.ts", "src/**/*.test.tsx", "docs/.vitepress/theme/*.test.ts"];

/**
 * Files that redefine `window`, `location` or a Node global. In `vmThreads`
 * jsdom's window *is* the global, where those are not configurable, so such a
 * test fails there ("Cannot redefine property"): add its file here.
 */
const needsForks = [
  "src/ext/diagnostics/__tests__/console.test.tsx",
  "src/ext/environment/__tests__/runtime.test.ts",
  "src/ext/flags/__tests__/flags.test.tsx",
  "src/ext/flags/__tests__/runtime.test.ts",
  "src/ext/metrics/__tests__/curl.test.ts",
  "src/ext/metrics/__tests__/examples.test.ts",
  "src/ext/theme-editor/__tests__/runtime.test.ts",
  "src/ext/theme-editor/__tests__/theme-editor.test.tsx",
  "src/kit/__tests__/preference.test.ts",
  "src/testing/__tests__/reactTestingLibrary.test.ts",
];

export default defineConfig({
  resolve: {
    // Lets a test import the package by its published specifiers, the way a
    // downstream extension author does. The built output is exercised
    // separately, through Node's own resolver, in testing/__tests__/exports.
    alias: [
      {
        find: /^@nejcm\/dev-toolbar\/ext\/metrics$/,
        replacement: resolve("./src/ext/metrics/index.tsx"),
      },
      {
        find: /^@nejcm\/dev-toolbar\/runtime$/,
        replacement: resolve("./src/runtime/index.ts"),
      },
      {
        find: /^@nejcm\/dev-toolbar\/kit$/,
        replacement: resolve("./src/kit/index.ts"),
      },
      {
        find: /^@nejcm\/dev-toolbar\/testing$/,
        replacement: resolve("./src/testing/index.ts"),
      },
      {
        find: /^@nejcm\/dev-toolbar$/,
        replacement: resolve("./src/index.ts"),
      },
    ],
  },
  test: {
    globals: true,
    environment: "jsdom",
    environmentOptions: { jsdom: { url: "http://localhost:3000/" } },
    setupFiles: ["./vitest.setup.ts"],
    // Both pools isolate every file; `vmThreads` reuses the worker, and building
    // jsdom in a fresh process per file was over a third of the run.
    projects: [
      {
        extends: true,
        test: {
          name: "vm",
          pool: "vmThreads",
          include,
          exclude: [...configDefaults.exclude, ...needsForks],
        },
      },
      { extends: true, test: { name: "forks", pool: "forks", include: needsForks } },
    ],
    coverage: {
      provider: "v8",
      // `text` for the CI log, `json-summary` for the job-summary table, `lcov`
      // for downstream consumers (Codecov, IDE gutters). `html` is omitted:
      // nothing reads it in CI and it's thousands of files to upload.
      reporter: ["text", "json-summary", "lcov"],
      reportsDirectory: "./coverage",
      // Vitest 4 counts every file matching `include` whether or not a test
      // imports it, and dropped the old `all` flag — don't reintroduce `all: true`.
      include: ["src/**/*.{ts,tsx}"],
      // index.tsx/types.ts/barrels look like "just re-exports" but carry real
      // logic and are genuinely tested — don't exclude without measuring
      // coverage both ways first.
      exclude: ["src/**/*.test.{ts,tsx}", "src/test-utils/**"],
      // Floors, not targets. Measured: statements 95.67, branches 89.84,
      // functions 97.02, lines 97.34 — the headroom is what lets ordinary work
      // land without a coverage argument. `functions` is tightest in practice —
      // if it fires on ordinary work, add tests rather than lowering the number.
      thresholds: {
        statements: 91,
        branches: 84,
        functions: 92,
        lines: 94,
      },
    },
  },
});
