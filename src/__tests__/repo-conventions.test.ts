import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { extensionRoster } from "../test-utils/extension-roster";

const root = resolve(__dirname, "../..");
const SKIP = new Set(["node_modules", "dist", "coverage", ".git", ".vitepress", "e2e-results"]);

function walk(directory: string, match: RegExp): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : walk(path, match);
    return match.test(entry.name) ? [path] : [];
  });
}

const rel = (path: string): string => relative(root, path);

/** Selectors that use an unpaired `data-dtb-ext-id` compound as an ancestor of something else. */
function unpairedExtIdSelectors(source: string): string[] {
  const offenders: string[] = [];
  for (const literal of source.matchAll(
    /(["'`])((?:(?!\1)[^\\\n]|\\.)*data-dtb-ext-id=(?:(?!\1)[^\\\n]|\\.)*)\1/g,
  )) {
    const selector = literal[2] as string;
    for (const complex of selector.split(",")) {
      const ancestors = complex
        .trim()
        .split(/\s*[\s>+~]\s*(?![^[]*\])/)
        .slice(0, -1);
      if (
        ancestors.some(
          (part) => part.includes("data-dtb-ext-id=") && !part.includes("data-dtb-part="),
        )
      ) {
        offenders.push(selector);
        break;
      }
    }
  }
  return offenders;
}

describe("repository conventions", () => {
  it("colocates every test in a __tests__ directory", () => {
    const stray = walk(resolve(root, "src"), /\.(test|spec)\.tsx?$/)
      .map(rel)
      .filter((file) => !file.split("/").includes("__tests__"));
    expect(stray, "move these into a sibling __tests__/ directory").toEqual([]);
  });

  it("gives every extension the standard files, a docs page and both index entries", () => {
    const extIndex = readFileSync(resolve(root, "src/ext/README.md"), "utf8");
    const docsIndex = readFileSync(resolve(root, "docs/ext/README.md"), "utf8");
    const missing: string[] = [];
    for (const name of extensionRoster().onDisk) {
      for (const file of ["index.tsx", "runtime.ts", "types.ts", "README.md", "__tests__"]) {
        if (!existsSync(resolve(root, "src/ext", name, file)))
          missing.push(`src/ext/${name}/${file}`);
      }
      if (!existsSync(resolve(root, "docs/ext", `${name}.md`))) missing.push(`docs/ext/${name}.md`);
      if (!extIndex.includes(`(./${name}/README.md)`)) missing.push(`src/ext/README.md -> ${name}`);
      if (!docsIndex.includes(`(./${name}.md)`)) missing.push(`docs/ext/README.md -> ${name}`);
    }
    expect(missing).toEqual([]);
  });

  it("gives every extension the shared presentation option (ADR-004)", () => {
    const without = extensionRoster().onDisk.filter(
      (name) =>
        !readFileSync(resolve(root, "src/ext", name, "index.tsx"), "utf8").includes(
          "resolvePresentation",
        ),
    );
    expect(
      without,
      "take a `presentation` option and normalise it with resolvePresentation from @nejcm/dev-toolbar/kit",
    ).toEqual([]);
  });

  it("ships zero runtime dependencies and only optional peers beyond React", () => {
    const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    expect(
      Object.keys(pkg.dependencies ?? {}),
      "a runtime dependency must survive: why can't the consumer pass this in?",
    ).toEqual([]);
    const requiredPeers = Object.keys(pkg.peerDependencies ?? {}).filter(
      (name) => !pkg.peerDependenciesMeta?.[name]?.optional,
    );
    expect(requiredPeers.sort()).toEqual(["react", "react-dom"]);
  });

  it("installs with bun only", () => {
    const foreign = walk(
      root,
      /^(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json)$/,
    );
    expect(foreign.map(rel), "use `bun install`; delete these lockfiles").toEqual([]);
  });

  it("pairs data-dtb-ext-id with data-dtb-part in any multi-part selector", () => {
    const files = [
      ...walk(resolve(root, "src"), /\.tsx?$/),
      ...walk(resolve(root, "examples/playground/e2e"), /\.ts$/),
    ].filter((file) => !file.endsWith("repo-conventions.test.ts"));
    const offenders = files.flatMap((file) =>
      unpairedExtIdSelectors(readFileSync(file, "utf8")).map(
        (selector) => `${rel(file)}: ${selector}`,
      ),
    );
    expect(
      offenders,
      "data-dtb-ext-id is shared by item, overflow-menu-item, overlay, panel and error-chip; " +
        'write [data-dtb-part="panel"][data-dtb-ext-id="x"]',
    ).toEqual([]);
  });

  it("detects an unpaired ancestor selector and allows paired ones", () => {
    expect(
      unpairedExtIdSelectors(`q('[data-dtb-ext-id="x"] [data-dtb-part="trigger"]')`),
    ).toHaveLength(1);
    expect(unpairedExtIdSelectors(`q("[data-dtb-ext-id='x'] > button")`)).toHaveLength(1);
    expect(
      unpairedExtIdSelectors(`q('[data-dtb-part="panel"][data-dtb-ext-id="x"] button')`),
    ).toEqual([]);
    expect(unpairedExtIdSelectors(`q('[data-dtb-ext-id="x"]')`)).toEqual([]);
    expect(unpairedExtIdSelectors(`q('[data-dtb-ext-id="x"], [data-dtb-part="bar"]')`)).toEqual([]);
  });
});
