/**
 * `presentation: "icon"` rendered in CommonJS out of `dist/`: the vitest suite aliases the kit to
 * `src/`, so it can't test module identity.
 */
const React = require("react");

// At module scope, so RTL can register its auto-cleanup.
require("@testing-library/react");

// `jest.doMock` is not hoisted, so the extension has to be required after it, and not inside a
// test, which trips Testing Library's hook registration.
const actualKit = jest.requireActual("@nejcm/dev-toolbar/kit");
const renderCompactParts = jest.fn(actualKit.renderCompactParts);
jest.doMock("@nejcm/dev-toolbar/kit", () => ({ ...actualKit, renderCompactParts }));

const { renderWithToolbar } = require("@nejcm/dev-toolbar/testing");
const { environment } = require("@nejcm/dev-toolbar/ext/environment");

const context = () => ({ environment: "production", release: "1.2.3" });

const icon = React.createElement("svg", {
  viewBox: "0 0 16 16",
  "data-fixture-icon": "true",
});

test('presentation: "icon" paints the icon instead of the word', () => {
  const { toolbar, unmount } = renderWithToolbar(React.createElement("main", null, "app"), {
    extensions: [environment({ context, presentation: { preset: "icon", icon } })],
  });

  const item = toolbar.item("environment");
  expect(item).not.toBeNull();

  const glyph = item.querySelector('[data-dtb-part="env-icon"]');
  expect(glyph).not.toBeNull();
  expect(glyph.getAttribute("data-dtb-kind")).toBe("glyph");
  expect(glyph.getAttribute("aria-hidden")).toBe("true");
  expect(glyph.querySelector("[data-fixture-icon]")).not.toBeNull();

  // Fails if the preset was resolved but not honoured.
  expect(item.querySelector('[data-dtb-part="env-label"]')).toBeNull();
  expect(item.querySelector('[data-dtb-part="env-value"]')).toBeNull();
  expect(item.textContent).toBe("");

  const chip = item.querySelector('[data-dtb-part="env-chip"]');
  expect(chip).not.toBeNull();
  expect(chip.getAttribute("data-dtb-severity")).toBeTruthy();
  expect(item.querySelector('[data-dtb-part="env-dot"]')).not.toBeNull();

  const trigger = item.querySelector('[data-dtb-part="trigger"]');
  expect(trigger.tagName).toBe("BUTTON");
  expect(trigger.getAttribute("aria-label")).toContain("Environment");

  // The duplicate detector: an inlined second copy would emit the same DOM but never touch this
  // spy.
  expect(renderCompactParts).toHaveBeenCalled();
  const [call] = renderCompactParts.mock.calls;
  expect(call[0].parts).toEqual({ icon: true, text: "none", value: false });

  unmount();
});

test("the default presentation still paints the word and the value", () => {
  const { toolbar, unmount } = renderWithToolbar(React.createElement("main", null, "app"), {
    extensions: [environment({ context })],
  });

  const item = toolbar.item("environment");
  expect(item.querySelector('[data-dtb-part="env-label"]').textContent).toBe("env");
  expect(item.querySelector('[data-dtb-part="env-value"]')).not.toBeNull();
  expect(item.querySelector('[data-dtb-part="env-icon"]')).toBeNull();

  unmount();
});
