/**
 * Core may not import from `runtime/`, `kit/` or `ext/`. A source grep misses a transitive import
 * through a shared chunk, so this also walks the built graph.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extensionRoster } from "../../test-utils/extension-roster";

const root = `${process.cwd().replace(/\/$/, "")}/`;
const pkg = JSON.parse(readFileSync(`${root}package.json`, "utf8")) as {
  exports: Record<string, unknown>;
};

/** The trailing space makes this match core's own messages, not `/testing`'s or `/runtime`'s. */
const CORE_PREFIX = "[dev-toolbar] ";

/** Only ever present in a `src/runtime/*` or `src/ext/*` module. */
const RUNTIME_MARKER = "[dev-toolbar/runtime]";

// Only in src/runtime/network.ts, so it proves /ext/metrics links against it.
const INTERCEPTOR_MESSAGE = "[dev-toolbar/runtime] a network recorder threw";
/** Every list below is derived from it, so a new extension can't be omitted. */
const roster = extensionRoster();
const EXT_MARKERS = new Set(roster.onDisk.map((name) => `[dev-toolbar/ext/${name}]`));
const EXT_MARKER_ORDER = [
  "[dev-toolbar/ext/metrics]",
  "[dev-toolbar/ext/environment]",
  "[dev-toolbar/ext/flags]",
  "[dev-toolbar/ext/command-menu]",
  "[dev-toolbar/ext/overlays]",
  "[dev-toolbar/ext/diagnostics]",
  "[dev-toolbar/ext/theme-editor]",
  // Appended, never inserted: the indices below are positional.
  "[dev-toolbar/ext/agent]",
  "[dev-toolbar/ext/a11y]",
];

function sourceFiles(directory: string): string[] {
  const output: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(entry.name)) output.push(path);
  }
  return output;
}

function moduleSpecifiers(source: string): string[] {
  return [
    ...source.matchAll(/from\s+["']([^"']+)["']/g),
    ...source.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g),
    ...source.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']/g),
  ].map((match) => match[1] as string);
}

const RELATIVE_CORE = String.raw`(?:\.\.\/)+core\/[^"']+`;
const RELATIVE_KIT = String.raw`(?:\.\.\/)+kit(?:\/[^"']+)?`;
const PACKAGE_ROOT = String.raw`@nejcm\/dev-toolbar`;
const PACKAGE_KIT = String.raw`@nejcm\/dev-toolbar\/kit(?:\/[^"']+)?`;

/**
 * Every value import matching a relative path pattern. Type-only clauses erase, so they are not
 * reported.
 */
function valueImportsMatching(source: string, target: string): string[] {
  const found: string[] = [];

  // The clause can't contain a quote or semicolon, or it would run into the next statement.
  for (const match of source.matchAll(
    new RegExp(
      String.raw`(?:^|\n)\s*(?:import|export)\s+(?!type\s)([^"';]*?)from\s+["'](${target})["']`,
      "g",
    ),
  )) {
    const names = (match[1] as string)
      .replace(/[{}]/g, "")
      .split(",")
      .map((name) => name.trim());
    if (names.some((name) => name.length > 0 && !name.startsWith("type "))) {
      found.push(match[2] as string);
    }
  }

  // No binding, but the module still runs and is still inlined.
  for (const match of source.matchAll(
    new RegExp(String.raw`(?:^|\n)\s*import\s+["'](${target})["']`, "g"),
  )) {
    found.push(match[1] as string);
  }

  // `import("…")` and `require("…")` have no clause.
  for (const match of source.matchAll(
    new RegExp(String.raw`\b(?:import|require)\s*\(\s*["'](${target})["']`, "g"),
  )) {
    found.push(match[1] as string);
  }

  return found;
}

const coreValueImports = (source: string): string[] => valueImportsMatching(source, RELATIVE_CORE);
const kitValueImports = (source: string): string[] => [
  ...valueImportsMatching(source, RELATIVE_KIT),
  ...valueImportsMatching(source, PACKAGE_KIT),
];
const outsideCoreLayer = (specifier: string): boolean =>
  /(^|\/)(runtime|kit|ext)(\/|$)/.test(specifier);

describe("core boundary (source)", () => {
  it("keeps the explicit marker order complete", () => {
    expect(
      new Set(EXT_MARKER_ORDER),
      "EXT_MARKER_ORDER must include every extension marker",
    ).toEqual(EXT_MARKERS);
  });

  it("never imports from runtime/, kit/ or ext/", () => {
    const files = sourceFiles(resolve(root, "src/core")).filter(
      // This file contains forbidden-import fixtures.
      (file) => file !== resolve(root, "src/core/__tests__/boundary.test.ts"),
    );
    const offenders: string[] = [];
    for (const file of files) {
      for (const specifier of moduleSpecifiers(readFileSync(file, "utf8"))) {
        if (outsideCoreLayer(specifier)) {
          offenders.push(`${file} -> ${specifier}`);
        }
      }
    }
    expect(files.length).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });

  it("detects every import form that can cross core's layer", () => {
    for (const source of [
      'import type { Severity } from "../kit";',
      'import { matchesQuery } from "../kit/query";',
      'import "../kit";',
      'void import("../kit/query");',
      'const kit = require("../kit");',
    ]) {
      expect(moduleSpecifiers(source).some(outsideCoreLayer), source).toBe(true);
    }
    expect(moduleSpecifiers('import { storage } from "../storage";').some(outsideCoreLayer)).toBe(
      false,
    );
  });

  it("keeps /testing off runtime/, kit/ and ext/", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(resolve(root, "src/testing"))) {
      for (const specifier of moduleSpecifiers(readFileSync(file, "utf8"))) {
        if (outsideCoreLayer(specifier)) {
          offenders.push(`${file} -> ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("detects every import form forbidden in /testing", () => {
    for (const source of [
      'import { parseRecord } from "@nejcm/dev-toolbar/kit";',
      'import "../kit";',
      'void import("@nejcm/dev-toolbar/runtime");',
      'const flags = require("@nejcm/dev-toolbar/ext/flags");',
    ]) {
      expect(moduleSpecifiers(source).some(outsideCoreLayer), source).toBe(true);
    }
    expect(
      moduleSpecifiers('import { DevToolbar } from "@nejcm/dev-toolbar";').some(outsideCoreLayer),
    ).toBe(false);
  });

  it("never value-imports a relative path into core/ from /testing", () => {
    // CJS has no code splitting, so a value import would inline a second core, with a second React
    // context.
    const offenders: string[] = [];
    for (const file of sourceFiles(resolve(root, "src/testing"))) {
      // __tests__/ never reaches dist/.
      if (/(^|\/)__tests__\//.test(file)) continue;
      for (const specifier of coreValueImports(readFileSync(file, "utf8"))) {
        offenders.push(`${file} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);

    // So the exemption can't silently grow to cover the whole directory.
    expect(
      sourceFiles(resolve(root, "src/testing")).filter((file) => !/(^|\/)__tests__\//.test(file))
        .length,
    ).toBeGreaterThan(1);
  });

  it("detects every form a value import can take", () => {
    for (const source of [
      'import { DevToolbar } from "../core/DevToolbar";',
      'import DevToolbar from "../core/DevToolbar";',
      'import * as core from "../core/DevToolbar";',
      'import "../core/styles";',
      // deeper than one level up
      'import { createMemoryStorage } from "../../core/storage";',
      'const core = await import("../core/storage");',
      'void import("../../core/storage");',
      'const { createMemoryStorage } = require("../core/storage");',
      'export * from "../core/storage";',
      'export { createMemoryStorage } from "../core/storage";',
      // one value among types
      'import { type DevToolbarProps, DevToolbar } from "../core/DevToolbar";',
    ]) {
      expect(coreValueImports(source), source).not.toEqual([]);
    }

    for (const source of [
      'import type { DevToolbarProps } from "../core/DevToolbar";',
      'import { type A, type B } from "../core/contract";',
      'export type { ToolbarCommand } from "../core/contract";',
      'export type * from "../core/contract";',
      'import { DevToolbar } from "@nejcm/dev-toolbar";',
      'import { installToolbarLayout } from "./layout";',
      // a mention in prose
      '// never import from "../core/storage" directly',
    ]) {
      expect(coreValueImports(source), source).toEqual([]);
    }
  });

  it("detects relative kit value imports but allows types and the package specifier", () => {
    const from = (clause: string, specifier: string): string =>
      `${clause} from ${JSON.stringify(specifier)};`;
    for (const source of [
      from("import { parseRecord }", "../../kit"),
      from("export { matchesQuery }", "../kit/query"),
      'const kit = await import("../../../kit");',
      'const kit = require("../../kit/poller");',
    ]) {
      expect(valueImportsMatching(source, RELATIVE_KIT), source).not.toEqual([]);
    }

    for (const source of [
      from("import type { Severity }", "../../kit"),
      from("import { type Severity }", "../../kit"),
      from("import { parseRecord }", "@nejcm/dev-toolbar/kit"),
    ]) {
      expect(valueImportsMatching(source, RELATIVE_KIT), source).toEqual([]);
    }
  });
});

describe("runtime boundary (source)", () => {
  const files = sourceFiles(resolve(root, "src/runtime")).filter(
    (file) => !/(^|\/)__tests__\//.test(file),
  );

  it("never value-imports kit", () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const specifier of kitValueImports(readFileSync(file, "utf8"))) {
        offenders.push(`${file} -> ${specifier}`);
      }
    }
    expect(files.length).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });

  it("detects runtime-to-kit value imports and allows erased or sibling imports", () => {
    for (const source of [
      'import { parseRecord } from "../kit";',
      'export { matchesQuery } from "../../kit/query";',
      'const kit = await import("@nejcm/dev-toolbar/kit");',
      'const poller = require("@nejcm/dev-toolbar/kit/poller");',
    ]) {
      expect(kitValueImports(source), source).not.toEqual([]);
    }

    for (const source of [
      'import type { Severity } from "../kit";',
      'import { type Severity } from "@nejcm/dev-toolbar/kit";',
      'import { createRingBuffer } from "./ringBuffer";',
      'import type { ToolbarStorage } from "../core/contract";',
    ]) {
      expect(kitValueImports(source), source).toEqual([]);
    }
  });
});

describe("extension kit (source)", () => {
  /**
   * The kit is held to the same rules. Path strings and `readFileSync`, never an import: the scan
   * above covers this file's directory too.
   */
  const kitDirectory = resolve(root, "src/kit");
  const extDirectory = resolve(root, "src/ext");
  const files = sourceFiles(kitDirectory).filter((file) => !/(^|\/)__tests__\//.test(file));
  const reachesExtension = (file: string, specifier: string): boolean => {
    if (!specifier.startsWith(".")) return /(^|\/)ext\//.test(specifier);
    return resolve(dirname(file), specifier).startsWith(`${extDirectory}/`);
  };

  it("has files to check", () => {
    // A rename that empties the directory must fail here.
    expect(files.length).toBeGreaterThan(0);
  });

  it("carries no extension or core marker", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const marker of EXT_MARKERS) {
        if (source.includes(marker)) offenders.push(`${file} -> ${marker}`);
      }
      if (source.includes(CORE_PREFIX)) offenders.push(`${file} -> ${CORE_PREFIX}`);
    }
    expect(offenders).toEqual([]);
  });

  it("never value-imports core relatively or through the package root", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const specifier of [
        ...coreValueImports(source),
        ...valueImportsMatching(source, PACKAGE_ROOT),
      ]) {
        offenders.push(`${file} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("detects package-root value imports but allows type imports", () => {
    const from = (clause: string): string =>
      `${clause} from ${JSON.stringify("@nejcm/dev-toolbar")};`;
    expect(valueImportsMatching(from("import { createMemoryStorage }"), PACKAGE_ROOT)).toEqual([
      "@nejcm/dev-toolbar",
    ]);
    expect(valueImportsMatching(from("import type { ToolbarStorage }"), PACKAGE_ROOT)).toEqual([]);
  });

  it("never reaches into a sibling extension", () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const specifier of moduleSpecifiers(readFileSync(file, "utf8"))) {
        if (reachesExtension(file, specifier)) offenders.push(`${file} -> ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("detects every import form that can reach an extension", () => {
    const file = resolve(kitDirectory, "example.ts");
    for (const source of [
      'import type { FlagValue } from "../ext/flags";',
      'import { flags } from "../ext/flags";',
      'import "../ext/flags";',
      'void import("../ext/flags");',
      'const flags = require("../ext/flags");',
      'import { flags } from "@nejcm/dev-toolbar/ext/flags";',
    ]) {
      expect(
        moduleSpecifiers(source).some((value) => reachesExtension(file, value)),
        source,
      ).toBe(true);
    }
  });
});

describe("extension boundary (source)", () => {
  it("never value-imports a relative path into core or kit", () => {
    const files = sourceFiles(resolve(root, "src/ext")).filter(
      (file) => !/(^|\/)__tests__\//.test(file),
    );
    const offenders: string[] = [];
    for (const file of files) {
      for (const specifier of coreValueImports(readFileSync(file, "utf8"))) {
        offenders.push(`${file} -> ${specifier}`);
      }
      for (const specifier of valueImportsMatching(readFileSync(file, "utf8"), RELATIVE_KIT)) {
        offenders.push(`${file} -> ${specifier}`);
      }
    }

    expect(files.length).toBeGreaterThan(10);
    expect(offenders).toEqual([]);
  });
});

const built = existsSync(`${root}dist/index.js`);
const mustBeBuilt = Boolean(process.env["CI"]);

if (!built && mustBeBuilt) {
  describe("core boundary (built)", () => {
    it("has a dist/ to check (CI must run `npm run build` before `npm test`)", () => {
      expect(built).toBe(true);
    });
  });
} else {
  describe.skipIf(!built)("core boundary (built)", () => {
    /** Every file reachable from `entry` through relative ESM imports. */
    const reachable = (entry: string): string[] => {
      const seen = new Set<string>();
      const queue = [resolve(root, entry)];
      while (queue.length > 0) {
        const file = queue.pop() as string;
        if (seen.has(file) || !existsSync(file)) continue;
        seen.add(file);
        const source = readFileSync(file, "utf8");
        for (const match of source.matchAll(
          /(?:from|import|require)\s*\(?\s*["'](\.[^"']+)["']/g,
        )) {
          queue.push(resolve(dirname(file), match[1] as string));
        }
      }
      return [...seen];
    };

    it("pulls no runtime/ or ext/ code into the root entry, chunks included", () => {
      const graph = reachable("dist/index.js");
      // dist/index.js has no shared chunk, so prove the walk follows imports with an entry that
      // does.
      expect(graph.length).toBeGreaterThan(0);
      expect(reachable("dist/ext/metrics.js").length).toBeGreaterThan(1);
      for (const file of graph) {
        const source = readFileSync(file, "utf8");
        expect(source, file).not.toContain(RUNTIME_MARKER);
        for (const marker of EXT_MARKERS) {
          expect(source, `${file} / ${marker}`).not.toContain(marker);
        }
      }
    });

    it("makes the CommonJS /testing entry require the main entry, not inline core", () => {
      // dist/testing.cjs once carried its own core. Also checked live by the jest-consumer fixture.
      const cjs = readFileSync(`${root}dist/testing.cjs`, "utf8");
      expect(cjs).toContain('require("@nejcm/dev-toolbar")');
      expect(cjs).not.toContain(CORE_PREFIX);
      const esm = readFileSync(`${root}dist/testing.js`, "utf8");
      expect(esm).toContain('from "@nejcm/dev-toolbar"');
      expect(esm).not.toContain(CORE_PREFIX);
      // Not the invariant: drop this if /testing ever creates its own context.
      expect(cjs).not.toContain("createContext");
      expect(esm).not.toContain("createContext");
    });

    // Vitest aliases the published specifier onto `src/`, so only the built bytes can tell.
    it("keeps the interceptor's bytes out of dist/ext/metrics.cjs, which cannot split", () => {
      const cjs = readFileSync(`${root}dist/ext/metrics.cjs`, "utf8");
      expect(cjs).toContain('require("@nejcm/dev-toolbar/runtime")');
      expect(cjs).not.toContain(INTERCEPTOR_MESSAGE);
      // non-vacuity
      expect(readFileSync(`${root}dist/runtime.cjs`, "utf8")).toContain(INTERCEPTOR_MESSAGE);
    });

    it("binds the interceptor from the package in dist/ext/metrics.js, which does split", () => {
      const esm = readFileSync(`${root}dist/ext/metrics.js`, "utf8");
      const sources = (name: string): string[] => {
        const found: string[] = [];
        for (const match of esm.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
          if (new RegExp(String.raw`\b${name}\b`).test(match[1] as string)) {
            found.push(match[2] as string);
          }
        }
        return found;
      };
      for (const name of ["instrumentFetch", "instrumentXhr"]) {
        const from = sources(name);
        expect(from, name).not.toEqual([]);
        expect(new Set(from), name).toEqual(new Set(["@nejcm/dev-toolbar/runtime"]));
      }
      // the stateless helpers still come from the shared chunk
      expect(sources("createRingBuffer").some((from) => from.startsWith("."))).toBe(true);
    });

    it("finds core's marker where it belongs, so the check above can fail", () => {
      // non-vacuity
      expect(readFileSync(`${root}dist/index.cjs`, "utf8")).toContain(CORE_PREFIX);
      expect(readFileSync(`${root}dist/index.js`, "utf8")).toContain(CORE_PREFIX);
      expect(readFileSync(`${root}dist/testing.cjs`, "utf8")).toContain("[dev-toolbar/testing]");
    });

    it("pulls none into the CommonJS root entry either", () => {
      const source = readFileSync(`${root}dist/index.cjs`, "utf8");
      expect(source).not.toContain(RUNTIME_MARKER);
      for (const marker of EXT_MARKERS) {
        expect(source, marker).not.toContain(marker);
      }
    });

    it("does contain the markers where they belong, so the check can fail", () => {
      expect(readFileSync(`${root}dist/runtime.cjs`, "utf8")).toContain(RUNTIME_MARKER);
      expect(readFileSync(`${root}dist/ext/metrics.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[0] as string,
      );
      expect(readFileSync(`${root}dist/ext/environment.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[1] as string,
      );
      expect(readFileSync(`${root}dist/ext/flags.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[2] as string,
      );
      expect(readFileSync(`${root}dist/ext/command-menu.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[3] as string,
      );
      expect(readFileSync(`${root}dist/ext/overlays.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[4] as string,
      );
      expect(readFileSync(`${root}dist/ext/diagnostics.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[5] as string,
      );
      expect(readFileSync(`${root}dist/ext/theme-editor.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[6] as string,
      );
      expect(readFileSync(`${root}dist/ext/agent.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[7] as string,
      );
      expect(readFileSync(`${root}dist/ext/a11y.cjs`, "utf8")).toContain(
        EXT_MARKER_ORDER[8] as string,
      );
    });
  });
}

if (built || !mustBeBuilt) {
  describe.skipIf(!built)("subpath entries", () => {
    const node = (source: string) =>
      execFileSync(process.execPath, ["--input-type=module", "-e", source], {
        cwd: root,
        encoding: "utf8",
      }).trim();

    it("keeps one extension out of another's bundle", () => {
      // A cross product, not a list: the extension most likely to leak in is the next one added.
      for (const name of roster.published) {
        for (const format of ["js", "cjs"] as const) {
          const label = `ext/${name}.${format}`;
          const bundle = readFileSync(`${root}dist/ext/${name}.${format}`, "utf8");
          expect(bundle, label).toContain(`[dev-toolbar/ext/${name}]`);
          expect(bundle, label).not.toContain(CORE_PREFIX);
          for (const other of roster.published) {
            if (other === name) continue;
            expect(bundle, `${label} / ${other}`).not.toContain(`[dev-toolbar/ext/${other}]`);
          }
        }
      }

      // `aria-allowed-attr` is a rule id unique to axe's bundle. The CommonJS build keeps a native
      // `import("axe-core")`, so a consumer without the peer gets a rejected promise.
      const a11yBundle = readFileSync(`${root}dist/ext/a11y.cjs`, "utf8");
      expect(a11yBundle).toContain('import("axe-core")');
      expect(a11yBundle).not.toContain("aria-allowed-attr");
      expect(readFileSync(`${root}dist/ext/a11y.js`, "utf8")).not.toContain("aria-allowed-attr");
      // non-vacuity
      expect(readFileSync(`${root}node_modules/axe-core/axe.js`, "utf8")).toContain(
        "aria-allowed-attr",
      );
    });

    it("declares the root, ./runtime, ./kit and the ./ext/* entries explicitly, with no wildcards", () => {
      // A single `./dist/*.d.ts` also resolves under `require`, telling a CommonJS consumer the
      // package is ESM.
      const subpaths = [
        ".",
        "./runtime",
        "./kit",
        ...roster.published.map((name) => `./ext/${name}`),
      ];
      for (const subpath of subpaths) {
        const base = subpath === "." ? "./dist/index" : `./dist/${subpath.replace(/^\.\//, "")}`;
        expect(pkg.exports[subpath], subpath).toEqual({
          import: { types: `${base}.d.ts`, default: `${base}.js` },
          require: { types: `${base}.d.cts`, default: `${base}.cjs` },
        });
      }
      expect(Object.keys(pkg.exports).some((key) => key.includes("*"))).toBe(false);
    });

    it('emits both formats with a "use client" banner and its own .d.ts', () => {
      for (const file of [
        "dist/runtime.js",
        "dist/runtime.cjs",
        "dist/kit.js",
        "dist/kit.cjs",
        ...roster.published.flatMap((name) => [`dist/ext/${name}.js`, `dist/ext/${name}.cjs`]),
      ]) {
        expect(readFileSync(`${root}${file}`, "utf8").startsWith('"use client";'), file).toBe(true);
      }
      // A consumer reaching code through a shared chunk would otherwise lose the directive.
      for (const file of readdirSync(`${root}dist`)) {
        if (!/^chunk-.*\.js$/.test(file)) continue;
        expect(readFileSync(`${root}dist/${file}`, "utf8").startsWith('"use client";'), file).toBe(
          true,
        );
      }
      expect(readFileSync(`${root}dist/runtime.d.ts`, "utf8")).toContain("createRingBuffer");
      expect(readFileSync(`${root}dist/runtime.d.ts`, "utf8")).toContain("SnapshotEqualsOptions");
      expect(readFileSync(`${root}dist/kit.d.ts`, "utf8")).toContain("createPoller");
      expect(readFileSync(`${root}dist/kit.d.cts`, "utf8")).toContain("createPoller");
      expect(readFileSync(`${root}dist/ext/metrics.d.ts`, "utf8")).toContain("MetricsOptions");
      expect(readFileSync(`${root}dist/ext/environment.d.ts`, "utf8")).toContain(
        "EnvironmentOptions",
      );
      expect(readFileSync(`${root}dist/ext/flags.d.ts`, "utf8")).toContain("FlagsOptions");
      expect(readFileSync(`${root}dist/ext/command-menu.d.ts`, "utf8")).toContain(
        "CommandMenuOptions",
      );
      expect(readFileSync(`${root}dist/ext/overlays.d.ts`, "utf8")).toContain("OverlaysOptions");
      expect(readFileSync(`${root}dist/ext/diagnostics.d.ts`, "utf8")).toContain(
        "DiagnosticsOptions",
      );
      expect(readFileSync(`${root}dist/ext/theme-editor.d.ts`, "utf8")).toContain(
        "ThemeEditorOptions",
      );
      expect(readFileSync(`${root}dist/ext/agent.d.ts`, "utf8")).toContain("AgentBridgeOptions");
      expect(readFileSync(`${root}dist/ext/a11y.d.ts`, "utf8")).toContain("A11yOptions");
      // A consumer without axe-core must still typecheck. Comments are stripped because they
      // mention the peer.
      for (const types of ["dist/ext/a11y.d.ts", "dist/ext/a11y.d.cts"]) {
        const declarations = readFileSync(`${root}${types}`, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/[^\n]*/g, "");
        expect(declarations, types).not.toContain("axe-core");
        expect(declarations, types).toContain("interface AxeLike");
      }
    });

    it("declares every subpath the plan promised, and nothing by wildcard", () => {
      // The whole key set, so a missing entry fails too.
      expect(Object.keys(pkg.exports).sort()).toEqual([
        ".",
        "./ext/a11y",
        "./ext/agent",
        "./ext/command-menu",
        "./ext/diagnostics",
        "./ext/environment",
        "./ext/flags",
        "./ext/metrics",
        "./ext/overlays",
        "./ext/theme-editor",
        "./kit",
        "./package.json",
        "./runtime",
        "./styles.css",
        "./testing",
      ]);
    });

    it("resolves through Node's own exports map", () => {
      // The names below stay explicit: what an extension publishes isn't derivable from its
      // directory.
      const imports = roster.published
        .map((name, index) => `const e${index} = await import("@nejcm/dev-toolbar/ext/${name}");`)
        .join("");
      const keys = roster.published
        .map((name, index) => `${JSON.stringify(name)}: Object.keys(e${index}).sort()`)
        .join(",");
      const names = node(
        `const r = await import("@nejcm/dev-toolbar/runtime");` +
          `const k = await import("@nejcm/dev-toolbar/kit");` +
          imports +
          `console.log(JSON.stringify({ runtime: Object.keys(r).sort(), kit: Object.keys(k).sort(), ext: { ${keys} } }));`,
      );
      const parsed = JSON.parse(names) as {
        runtime: string[];
        kit: string[];
        ext: Record<string, string[]>;
      };
      const ext = (name: string): string[] => parsed.ext[name] ?? [];
      expect(Object.keys(parsed.ext).sort()).toEqual(roster.published);
      for (const [name, exported] of Object.entries(parsed.ext)) {
        expect(exported, name).not.toEqual([]);
      }
      expect(parsed.runtime).toEqual(
        expect.arrayContaining([
          "createEventBus",
          "createRingBuffer",
          "createThrottledStore",
          "redact",
          "snapshotEquals",
        ]),
      );
      expect(parsed.kit).toEqual([
        "ALL_PRESETS",
        "Action",
        "Banner",
        "Chip",
        "CopyButton",
        "EmptyState",
        "Field",
        "Glyph",
        "KIT_CSS",
        "Note",
        "Row",
        "Rows",
        "SearchField",
        "Select",
        "Tag",
        "TextInput",
        "createPoller",
        "createSource",
        "createStyleInjector",
        "derive",
        "embed",
        "ensureKitStyles",
        "extensionStorageKey",
        "hasPaintableIcon",
        "isReadable",
        "matchesQuery",
        "parseList",
        "parseRecord",
        "readDiagnosticsRoster",
        "readInput",
        "readJson",
        "readPreference",
        "readPreferenceIfReadable",
        "readStoredRecord",
        "redactForExport",
        "removePreference",
        "renderCompact",
        "renderCompactParts",
        "resetRequested",
        "resetUrl",
        "resolveAccessibleName",
        "resolveCompactControl",
        "resolveCompactParts",
        "resolveIcon",
        "resolveNameOverride",
        "resolvePresentation",
        "resolveStyleNonce",
        "stripResetParam",
        "useCopyStatus",
        "useExtensionSurface",
        "useSource",
        "withSlotPreset",
        "writeJson",
        "writePreference",
      ]);
      expect(ext("metrics")).toEqual(expect.arrayContaining(["metrics", "createMetricsRuntime"]));
      expect(ext("environment")).toEqual(
        expect.arrayContaining(["environment", "createEnvironmentRuntime", "ENVIRONMENT_CSS"]),
      );
      expect(ext("flags")).toEqual(
        expect.arrayContaining(["flags", "createFlagsRuntime", "readStoredOverrides", "FLAGS_CSS"]),
      );
      expect(ext("command-menu")).toEqual(
        expect.arrayContaining([
          "commandMenu",
          "createCommandMenuRuntime",
          "filterCommands",
          "COMMAND_MENU_CSS",
        ]),
      );
      expect(ext("overlays")).toEqual(
        expect.arrayContaining([
          "overlays",
          "createOverlaysRuntime",
          "setHostOutlines",
          "OVERLAYS_CSS",
          "BOXES_CSS",
        ]),
      );
      expect(ext("diagnostics")).toEqual(
        expect.arrayContaining([
          "diagnostics",
          "createDiagnosticsRuntime",
          "createResponsivenessMonitor",
          "renderMarkdown",
          "DIAGNOSTICS_CSS",
        ]),
      );
      expect(ext("theme-editor")).toEqual(
        expect.arrayContaining([
          "themeEditor",
          "createThemeEditorRuntime",
          "readStoredThemeOverrides",
          "parseRecipe",
          "RESERVED_PREFIXES",
          "THEME_EDITOR_CSS",
        ]),
      );
      expect(ext("agent")).toEqual(
        expect.arrayContaining([
          "agentBridge",
          "createAgentHandle",
          "createAgentRegistry",
          "installAgentBridge",
          "DEFAULT_GLOBAL_NAME",
        ]),
      );
      expect(ext("a11y")).toEqual(
        expect.arrayContaining([
          "a11y",
          "createA11yRuntime",
          "A11Y_CSS",
          "A11Y_MARKER",
          "IMPACTS",
          "TOOLBAR_EXCLUDE",
        ]),
      );
      expect(parsed.runtime).toEqual(
        expect.arrayContaining(["writeClipboardText", "writeClipboardTextOrThrow"]),
      );
    });

    it("builds a working extension object outside a DOM", () => {
      const output = node(
        `const { metrics } = await import("@nejcm/dev-toolbar/ext/metrics");` +
          `const ext = metrics({ only: ["memory"] });` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands.map(c => c.id) }));`,
      );
      expect(JSON.parse(output)).toEqual({
        id: "metrics",
        commands: ["metrics.reset", "metrics.copy"],
      });

      // Its snapshot is built in the factory, with no `window` to detect anything from.
      const env = node(
        `const { environment } = await import("@nejcm/dev-toolbar/ext/environment");` +
          `const ext = environment({ context: { environment: "production", userId: "a@b.io" } });` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands.map(c => c.id) }));`,
      );
      expect(JSON.parse(env)).toEqual({
        id: "environment",
        commands: ["environment.copy", "environment.copyJson", "environment.refresh"],
      });

      const flags = node(
        `const { flags } = await import("@nejcm/dev-toolbar/ext/flags");` +
          `const ext = flags({ flags: [{ key: "a", type: "boolean", defaultValue: false }], onOverride: () => {} });` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands().map(c => c.id) }));`,
      );
      expect(JSON.parse(flags)).toEqual({
        id: "flags",
        commands: [
          "flags.set",
          "flags.toggle.a",
          "flags.clearOverrides",
          "flags.copyRecipe",
          "flags.copyJson",
          "flags.refresh",
        ],
      });

      const menu = node(
        `const { commandMenu } = await import("@nejcm/dev-toolbar/ext/command-menu");` +
          `const ext = commandMenu();` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands ?? null, overlay: typeof ext.overlay, panel: typeof ext.panel }));`,
      );
      expect(JSON.parse(menu)).toEqual({
        id: "command-menu",
        commands: null,
        overlay: "function",
        panel: "undefined",
      });

      // The factory must not touch a document before start(api).
      const drawn = node(
        `const { overlays } = await import("@nejcm/dev-toolbar/ext/overlays");` +
          `const ext = overlays({ defaults: { boxes: true } });` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands().map(c => c.id), overlay: typeof ext.overlay, active: ext.commands().length }));`,
      );
      expect(JSON.parse(drawn)).toEqual({
        id: "overlays",
        commands: [
          "overlays.toggle.boxes",
          "overlays.toggle.grid",
          "overlays.toggle.inspect",
          "overlays.toggle.focus",
          "overlays.disableAll",
        ],
        overlay: "function",
        active: 5,
      });

      // Node has a PerformanceObserver but no document.
      const diag = node(
        `const { diagnostics } = await import("@nejcm/dev-toolbar/ext/diagnostics");` +
          `const { createDiagnosticsRuntime } = await import("@nejcm/dev-toolbar/ext/diagnostics");` +
          // patched only in start(api)
          `const beforeImport = console.error;` +
          `const ext = diagnostics();` +
          `const snap = createDiagnosticsRuntime().capture();` +
          `const out = { id: ext.id, commands: ext.commands.map(c => c.id), contributes: typeof ext.diagnostics, gathered: snap.toolbar.gathered, omissions: snap.omissions.length, consolePatched: console.error !== beforeImport, tail: snap.console.status };` +
          `console.log(JSON.stringify(out));`,
      );
      expect(JSON.parse(diag)).toEqual({
        id: "diagnostics",
        commands: [
          "diagnostics.capture",
          "diagnostics.copy",
          "diagnostics.copyJson",
          "diagnostics.download",
          "diagnostics.console.export",
          "diagnostics.console.clear",
        ],
        consolePatched: false,
        tail: "pending",
        // A summary, never the snapshot, which would nest one inside the next.
        contributes: "function",
        gathered: false,
        omissions: 1,
      });

      const theme = node(
        `const { themeEditor } = await import("@nejcm/dev-toolbar/ext/theme-editor");` +
          `const ext = themeEditor({ tokens: [{ name: "--brand-500", type: "color", value: "#fff" }, { name: "--dtb-bg", type: "color" }] });` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands().map(c => c.id), contributes: typeof ext.diagnostics, overlay: typeof ext.overlay }));`,
      );
      expect(JSON.parse(theme)).toEqual({
        id: "theme-editor",
        commands: [
          "theme-editor.setToken",
          "theme-editor.reset",
          "theme-editor.togglePreview",
          "theme-editor.copyCss",
          "theme-editor.copyRecipe",
          "theme-editor.copyFigma",
          "theme-editor.copyLink",
          "theme-editor.refresh",
        ],
        contributes: "function",
        overlay: "undefined",
      });

      // axe-core waits for start(api)
      const axe = node(
        `const { a11y } = await import("@nejcm/dev-toolbar/ext/a11y");` +
          `const ext = a11y();` +
          `const report = ext.diagnostics();` +
          `console.log(JSON.stringify({ id: ext.id, commands: ext.commands.map(c => c.id), status: report.status, total: report.total, described: ext.commands.every(c => typeof c.description === "string" && c.description.length > 0) }));`,
      );
      expect(JSON.parse(axe)).toEqual({
        id: "a11y",
        commands: ["a11y.scan", "a11y.export", "a11y.highlight", "a11y.clear"],
        // importing must not reach for the peer
        status: "pending",
        total: 0,
        described: true,
      });
    });
  });
}
