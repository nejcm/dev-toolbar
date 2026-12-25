/**
 * One core instance across the main entry and `./testing`, in CommonJS. `dist/testing.cjs` once
 * inlined its own core, giving two React contexts; vitest's aliases hide that.
 */
const React = require("react");

// At module scope, for the same reason as render.test.js.
require("@testing-library/react");

const main = require("@nejcm/dev-toolbar");
const testing = require("@nejcm/dev-toolbar/testing");

test("both entries resolve to the same core module", () => {
  expect(testing.createMemoryStorage).toBe(main.createMemoryStorage);
  expect(testing.createNullStorage).toBe(main.createNullStorage);
});

test("extensions resolve the same kit module as the consumer", () => {
  jest.isolateModules(() => {
    const actual = jest.requireActual("@nejcm/dev-toolbar/kit");
    const resolveStyleNonce = jest.fn(actual.resolveStyleNonce);
    jest.doMock("@nejcm/dev-toolbar/kit", () => ({ ...actual, resolveStyleNonce }));

    const { flags } = require("@nejcm/dev-toolbar/ext/flags");
    const extension = flags();

    extension.compact({
      isOverflowed: false,
      isPanelOpen: false,
      density: "comfortable",
      openPanel: () => {},
      closePanel: () => {},
      togglePanel: () => {},
      styleNonce: "host-nonce",
    });

    expect(resolveStyleNonce).toHaveBeenCalledWith(undefined, "host-nonce");
    jest.dontMock("@nejcm/dev-toolbar/kit");
  });
});

test("useDevToolbar() from the main entry works inside renderWithToolbar()", () => {
  const seen = [];

  function Consumer() {
    // Throws if there are two core instances.
    const toolbar = main.useDevToolbar();
    seen.push(toolbar.instanceId);
    return React.createElement("output", null, String(toolbar.visible));
  }

  const { toolbar, unmount } = testing.renderWithToolbar(
    React.createElement(Consumer),
    { extensions: [testing.makeExtension({ id: "shared", label: "Shared" })] },
  );

  expect(toolbar.root()).not.toBeNull();
  // React may render Consumer more than once, so assert the value, not the call count.
  expect(seen.length).toBeGreaterThan(0);
  expect(seen).toEqual(seen.map(() => toolbar.context().instanceId));
  expect(document.querySelector("output").textContent).toBe("true");

  unmount();
});

test("DevToolbarInset reads the height variable the rendered toolbar publishes", () => {
  const { toolbar, unmount } = testing.renderWithToolbar(
    React.createElement(
      main.DevToolbarInset,
      null,
      React.createElement("p", null, "content"),
    ),
    { extensions: [testing.makeExtension({ id: "inset", label: "Inset" })], layout: true },
  );

  const inset = document.querySelector('[data-dtb-part="inset"]');
  expect(inset).not.toBeNull();
  // Two instances give a literal `0px`.
  expect(inset.style.paddingBottom).toContain("--dev-toolbar-height");

  expect(toolbar.root()).not.toBeNull();
  unmount();
});
