/**
 * Every export is a semver commitment, so it must be written down in the README or `docs/api.md`.
 * The list is read from the source, not restated.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as root from "@nejcm/dev-toolbar";

const repo = `${process.cwd().replace(/\/$/, "")}/`;
const source = readFileSync(`${repo}src/index.ts`, "utf8");
const docs = [`${repo}README.md`, `${repo}docs/api.md`]
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");

function exportedNames(onlyTypes: boolean): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(/export\s+(type\s+)?\{([^}]*)\}/g)) {
    if (Boolean(match[1]) !== onlyTypes) continue;
    for (const entry of (match[2] as string).split(",")) {
      const name = entry
        .trim()
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name) names.push(name);
    }
  }
  return names.sort();
}

const values = exportedNames(false);
const types = exportedNames(true);

describe("root entry surface", () => {
  it("is a barrel, so the parser above sees the whole surface", () => {
    // A bare declaration would appear in no `export { … }` block, and every assertion below would
    // miss it.
    expect(source).not.toMatch(
      // So a legitimate `export type { … }` block isn't read as a `type X =` declaration.
      /^export\s+(const|let|var|function|class|async|type|interface|enum|declare|namespace)\b(?!\s*\{)/m,
    );
    expect(source).not.toMatch(/^export\s+(default|\*)/m);
    expect(values.length).toBeGreaterThan(0);
    expect(types.length).toBeGreaterThan(0);
  });

  it("exports exactly what the source says, at runtime", () => {
    expect(Object.keys(root).sort()).toEqual(values);
  });

  it("documents every export in the README or docs/api.md", () => {
    const undocumented = [...values, ...types].filter(
      (name) => !new RegExp(`\\b${name}\\b`).test(docs),
    );
    // If this fails, document the export in docs/api.md or stop exporting it.
    expect(undocumented).toEqual([]);
  });

  it("keeps the aggregation helpers off the public surface", () => {
    // These only see the array they're handed, never the toolbar's merged list, so exporting one
    // would advertise a staler answer under the same name.
    for (const name of ["collectCommands", "resolveExtensionCommands", "collectDiagnostics"]) {
      expect(values, name).not.toContain(name);
      expect(root, name).not.toHaveProperty(name);
    }
    // It resolves against the mounted toolbars at call time.
    expect(values).toContain("runCommand");
  });
});
