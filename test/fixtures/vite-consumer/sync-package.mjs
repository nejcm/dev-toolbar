/**
 * Packs the repo root and unpacks the tarball into this fixture's `node_modules`. Not `file:../..`:
 * Vite's optimizer treats a symlinked dependency as source and leaves it out of the pre-bundle.
 *
 * Also clears `node_modules/.vite`, whose cache is keyed on the lockfile and config, not on the
 * package's contents.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");

if (!existsSync(join(root, "dist", "kit.js"))) {
  console.error(
    "[vite-consumer] dist/kit.js is missing. Run `bun run build` in the repo " +
      "root first, or use `bun run test:vite-consumer`, which does it for you.",
  );
  process.exit(1);
}

const tarball = join(here, "dev-toolbar.tgz");
const target = join(here, "node_modules", "@nejcm", "dev-toolbar");

// `--ignore-scripts`: the root's `prepare` installs git hooks. bun refuses `--filename` alongside
// `--destination`.
execFileSync("bun", ["pm", "pack", "--ignore-scripts", "--quiet", "--filename", tarball], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
// npm-style tarballs wrap everything in `package/`.
execFileSync("tar", ["-xzf", tarball, "-C", target, "--strip-components=1"], {
  stdio: ["ignore", "ignore", "inherit"],
});
rmSync(tarball, { force: true });

rmSync(join(here, "node_modules", ".vite"), { recursive: true, force: true });

console.log("[vite-consumer] unpacked the packed tarball into node_modules/@nejcm/dev-toolbar");
