/**
 * This fixture never installs `axe-core`, so a scan must reach `"unsupported"`, not throw or hang.
 * Don't assert that `require.resolve("axe-core")` fails: Node walks up to the repo root, where axe
 * is a devDependency.
 */
const { a11y } = require("@nejcm/dev-toolbar/ext/a11y");
const pkg = require("./package.json");

test("this consumer never asked for axe-core", () => {
  expect(pkg.dependencies?.["axe-core"]).toBeUndefined();
  expect(pkg.devDependencies?.["axe-core"]).toBeUndefined();
});

test("the extension builds and enumerates its commands without the peer", () => {
  const extension = a11y();
  expect(extension.id).toBe("a11y");
  expect(extension.contractVersion).toBe(2);
  expect(extension.commands.map((command) => command.id)).toEqual([
    "a11y.scan",
    "a11y.export",
    "a11y.highlight",
    "a11y.clear",
  ]);
  expect(extension.diagnostics().status).toBe("pending");
});

test("scanning reports unsupported instead of throwing", async () => {
  const extension = a11y();
  const report = await extension.commands[0].run();

  expect(report.status).toBe("unsupported");
  expect(report.unsupportedReason).toContain("axe-core");
  expect(report.total).toBe(0);
  expect(extension.diagnostics()).toBe(report);
});
