/**
 * Per-entrypoint size report for `dist/`. The ESM build is code-split, so each entry is measured as
 * the closure of its relative imports.
 */
import { gzipSync } from "node:zlib";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

// Every relative specifier form bundlers emit. The leading `(?<![\w$.])` avoids identifiers such as
// `obj.import(...)`.
const RELATIVE_SPECIFIER = /(?<![\w$.])(?:from|import|require\(|import\()\s*["'](\.[^"']*)["']/g;

// Missing targets are skipped: a broken `dist/` is the build's problem to report.
const closure = (entryFile) => {
  const seen = new Set();
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    let source;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    seen.add(file);
    for (const [, specifier] of source.matchAll(RELATIVE_SPECIFIER)) {
      // Extensionless specifiers are esbuild re-export markers, not files.
      if (!/\.(?:js|cjs|mjs|css)$/.test(specifier)) continue;
      queue.push(resolve(dirname(file), specifier));
    }
  }
  return [...seen];
};

const measure = (files) => {
  const buffers = [];
  for (const file of files) {
    try {
      buffers.push(readFileSync(file));
    } catch {
      /* e.g. a css-only entry has no .cjs */
    }
  }
  if (buffers.length === 0) return null;
  const raw = Buffer.concat(buffers);
  // The concatenation, not a sum of per-file gzips, which would over-report.
  return { raw: raw.length, gzip: gzipSync(raw, { level: 9 }).length };
};

const size = (file) => {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
};

// A value is a bare path or a conditions object, possibly nested. `./package.json` is not shipped.
const entries = Object.entries(pkg.exports)
  .filter(([subpath]) => subpath !== "./package.json")
  .map(([subpath, value]) => {
    const conditions = typeof value === "string" ? { import: value } : value;
    const abs = (p) => (p ? resolve(root, p) : undefined);
    const target = (condition) =>
      abs(typeof condition === "string" ? condition : condition?.default);
    const types = (condition) => (typeof condition === "string" ? undefined : condition?.types);
    return {
      name: subpath === "." ? pkg.name : subpath.replace(/^\.\//, ""),
      esm: target(conditions.import),
      cjs: target(conditions.require),
      // ESM declarations, falling back to a top-level `types`.
      types: abs(types(conditions.import) ?? conditions.types),
    };
  });

const iec = (bytes) => {
  if (bytes === 0) return "—";
  const units = ["B", "KB", "MB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
};

const rows = entries.map((entry) => {
  // A missing entry file is reported as dashes, so a failed build still gets a summary.
  const esmFiles = entry.esm ? closure(entry.esm) : [];
  return {
    name: entry.name,
    esm: measure(esmFiles),
    cjs: entry.cjs ? measure(closure(entry.cjs)) : null,
    types: size(entry.types ?? ""),
    chunks: Math.max(esmFiles.length - 1, 0),
  };
});

const lines = [
  "| Entry | gzip | raw | Chunks | CJS raw | Types |",
  "| --- | --: | --: | --: | --: | --: |",
];
for (const row of rows) {
  lines.push(
    `| \`${row.name}\` | ${iec(row.esm?.gzip ?? 0)} | ${iec(row.esm?.raw ?? 0)} | ${
      row.chunks
    } | ${iec(row.cjs?.raw ?? 0)} | ${iec(row.types)} |`,
  );
}

console.log(lines.join("\n"));
console.log("");
console.log(
  "`gzip`/`raw` measure the `import` condition (ESM, or the stylesheet for " +
    "`styles.css`); `Chunks` is how many shared chunks that entry drags in " +
    "alongside its own file. Each figure is a transitive closure, so a shared " +
    "chunk is counted once per entry that reaches it and the rows deliberately " +
    "do not sum to a directory total. Source maps are excluded — they ship in " +
    "the tarball but are never loaded at runtime.",
);
