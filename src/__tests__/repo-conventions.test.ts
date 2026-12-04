import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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

// An attribute-only compound followed by a combinator; compounds with a tag, class or `:is()` are out of scope.
const UNPAIRED_ANCESTOR = /(?<![\w)}\]-])((?:\[[^\]\n]*\])+)(?=\s*[>+~]|\s+[[.#:*a-z])/gi;

function unpairedExtIdAncestors(source: string): string[] {
  return [...source.matchAll(UNPAIRED_ANCESTOR)]
    .map((match) => match[1] as string)
    .filter(
      (compound) => compound.includes("data-dtb-ext-id") && !compound.includes("data-dtb-part"),
    );
}

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();
const withoutHtmlComments = (markdown: string): string => markdown.replace(/<!--[\s\S]*?-->/g, "");

const KIT_PRESENTATION_IMPORT =
  /import\s*\{[^}]*\bresolvePresentation\b[^}]*\}\s*from\s*"@nejcm\/dev-toolbar\/kit"/;

// Each exception needs a reason that survives "why can't the consumer pass this in?".
const ALLOWED_DEPENDENCIES: string[] = [];

describe("repository conventions", () => {
  it("keeps every test file inside a __tests__ directory", () => {
    const stray = walk(resolve(root, "src"), /\.(test|spec)\.tsx?$/)
      .map(rel)
      .filter((file) => !file.split("/").includes("__tests__"));
    expect(stray, "move these into a __tests__/ directory next to what they cover").toEqual([]);
  });

  it("gives every extension the standard files, a test, a docs page and both index entries", () => {
    const extIndex = withoutHtmlComments(readFileSync(resolve(root, "src/ext/README.md"), "utf8"));
    const docsIndex = withoutHtmlComments(
      readFileSync(resolve(root, "docs/ext/README.md"), "utf8"),
    );
    const { onDisk, withStyles } = extensionRoster();
    const missing: string[] = [];
    for (const name of onDisk) {
      const dir = resolve(root, "src/ext", name);
      const files = ["index.tsx", "runtime.ts", "types.ts", "README.md"];
      if (withStyles.includes(name)) files.push("ui.tsx", "css.ts");
      for (const file of files) {
        if (!isFile(join(dir, file))) missing.push(`src/ext/${name}/${file}`);
      }
      if (walk(join(dir, "__tests__"), /\.test\.tsx?$/).length === 0)
        missing.push(`src/ext/${name}/__tests__/*.test.ts(x)`);
      if (!isFile(resolve(root, "docs/ext", `${name}.md`))) missing.push(`docs/ext/${name}.md`);
      if (!extIndex.includes(`(./${name}/README.md)`)) missing.push(`src/ext/README.md -> ${name}`);
      if (!docsIndex.includes(`(./${name}.md)`)) missing.push(`docs/ext/README.md -> ${name}`);
    }
    expect(missing).toEqual([]);
  });

  it("value-imports resolvePresentation from the kit in every extension (ADR-004)", () => {
    const without = extensionRoster().onDisk.filter(
      (name) =>
        !walk(resolve(root, "src/ext", name), /\.tsx?$/)
          .filter((file) => !file.split("/").includes("__tests__"))
          .some((file) => KIT_PRESENTATION_IMPORT.test(readFileSync(file, "utf8"))),
    );
    expect(
      without,
      "take a `presentation` option and normalise it with resolvePresentation from @nejcm/dev-toolbar/kit",
    ).toEqual([]);
  });

  it("ships no runtime or optional dependencies beyond the allowlist, and no required peers beyond React", () => {
    const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    const shipped = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies });
    expect(
      shipped.filter((name) => !ALLOWED_DEPENDENCIES.includes(name)),
      "add an exception to ALLOWED_DEPENDENCIES only with a reason that survives: why can't the consumer pass this in?",
    ).toEqual([]);
    const requiredPeers = Object.keys(pkg.peerDependencies ?? {}).filter(
      (name) => !pkg.peerDependenciesMeta?.[name]?.optional,
    );
    expect(requiredPeers.sort()).toEqual(["react", "react-dom"]);
  });

  it("commits no npm, yarn or pnpm lockfile", () => {
    const foreign = execFileSync(
      "git",
      [
        "ls-files",
        "--",
        "*package-lock.json",
        "*yarn.lock",
        "*pnpm-lock.yaml",
        "*npm-shrinkwrap.json",
      ],
      { cwd: root, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean);
    expect(foreign, "use `bun install`; delete these lockfiles").toEqual([]);
  });

  it("never uses an unpaired data-dtb-ext-id attribute compound as an ancestor", () => {
    const files = [
      ...walk(resolve(root, "src"), /\.tsx?$/),
      ...walk(resolve(root, "examples/playground/e2e"), /\.ts$/),
    ].filter((file) => !file.endsWith("repo-conventions.test.ts"));
    const offenders = files.flatMap((file) =>
      unpairedExtIdAncestors(readFileSync(file, "utf8")).map(
        (compound) => `${rel(file)}: ${compound}`,
      ),
    );
    expect(
      offenders,
      "data-dtb-ext-id is shared by item, overflow-menu-item, overlay, panel and error-chip; " +
        'write [data-dtb-part="panel"][data-dtb-ext-id="x"]',
    ).toEqual([]);
  });

  it("detects an unpaired ancestor compound and allows paired or final ones", () => {
    expect(
      unpairedExtIdAncestors(`q('[data-dtb-ext-id="x"] [data-dtb-part="trigger"]')`),
    ).toHaveLength(1);
    expect(unpairedExtIdAncestors(`q("[data-dtb-ext-id='x'] > button")`)).toHaveLength(1);
    expect(
      unpairedExtIdAncestors(
        `q(\`[data-dtb-part="bar"]\n  [data-dtb-ext-id="x"]\n  [data-dtb-part="trigger"]\`)`,
      ),
    ).toHaveLength(1);
    expect(
      unpairedExtIdAncestors(`q('[data-dtb-part="panel"][data-dtb-ext-id="x"] button')`),
    ).toEqual([]);
    expect(unpairedExtIdAncestors(`q('[data-dtb-ext-id="x"]')`)).toEqual([]);
    expect(unpairedExtIdAncestors(`q('[data-dtb-ext-id="a,b"], [data-dtb-part="bar"]')`)).toEqual(
      [],
    );
  });
});
