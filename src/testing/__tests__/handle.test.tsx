import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanupToolbar, mountToolbar } from "../lifecycle";
import { makeExtension } from "../makeExtension";

afterEach(() => {
  cleanupToolbar();
  vi.restoreAllMocks();
});

describe("ToolbarHandle", () => {
  it("part() finds the first element with a given data-dtb-part", () => {
    const { toolbar } = mountToolbar(null, {
      extensions: [makeExtension({ id: "a" })],
    });

    expect(toolbar.part("bar")).not.toBeNull();
    expect(toolbar.part("does-not-exist")).toBeNull();
  });

  it("parts() finds every element with a given data-dtb-part", () => {
    const { toolbar } = mountToolbar(null, {
      extensions: [makeExtension({ id: "a" })],
    });

    const regions = toolbar.parts("region");
    expect(regions.length).toBe(2);
    for (const region of regions) {
      expect(region.getAttribute("data-dtb-part")).toBe("region");
    }

    expect(toolbar.parts("does-not-exist")).toEqual([]);
  });

  it("overlay() is null for an extension with no overlay slot, and for an unknown id", () => {
    // An extension that never declared an `overlay` slot.
    const { toolbar } = mountToolbar(null, {
      extensions: [makeExtension({ id: "without-overlay" })],
    });

    expect(toolbar.overlay("without-overlay")).toBeNull();
    expect(toolbar.overlay("nonexistent")).toBeNull();
  });

  it("errorChip() with no id finds any error chip, in document order", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { toolbar } = mountToolbar(null, {
      extensions: [
        makeExtension({ id: "first-broken", throwInOverlay: true }),
        makeExtension({ id: "second-broken", throwInOverlay: true }),
      ],
    });

    // Two have degraded, so this proves the first in the document wins.
    const chip = toolbar.errorChip();
    expect(chip).not.toBeNull();
    expect(chip?.getAttribute("data-dtb-ext-id")).toBe("first-broken");
    expect(chip).toBe(toolbar.errorChip("first-broken"));
  });

  it("toggleVisible() flips visibility on each call", () => {
    const { toolbar } = mountToolbar(null, { extensions: [makeExtension({ id: "a" })] });

    expect(toolbar.visible()).toBe(true);
    expect(toolbar.root()).not.toBeNull();

    toolbar.toggleVisible();
    expect(toolbar.visible()).toBe(false);
    expect(toolbar.root()).toBeNull();

    toolbar.toggleVisible();
    expect(toolbar.visible()).toBe(true);
    expect(toolbar.root()).not.toBeNull();
  });

  it("register() adds an extension dynamically and returns an unregister function", () => {
    const { toolbar } = mountToolbar(null, { extensions: [makeExtension({ id: "a" })] });

    expect(toolbar.item("dynamic")).toBeNull();

    const unregister = toolbar.register(makeExtension({ id: "dynamic", label: "Dynamic" }));
    expect(toolbar.item("dynamic")).not.toBeNull();
    expect(toolbar.barIds()).toContain("dynamic");

    unregister();
    expect(toolbar.item("dynamic")).toBeNull();
    expect(toolbar.barIds()).not.toContain("dynamic");
  });

  it("openOverflow() throws when nothing is collapsed", () => {
    const { toolbar } = mountToolbar(null, {
      extensions: [makeExtension({ id: "a" })],
      layout: { barWidth: 800 },
    });

    expect(toolbar.overflowButton()).toBeNull();
    expect(() => toolbar.openOverflow()).toThrow(
      "[dev-toolbar/testing] nothing has collapsed — there is no ⋮ button to open.",
    );
  });

  it("resize() throws when renderWithToolbar was not given layout: true", () => {
    const { toolbar } = mountToolbar(null, { extensions: [makeExtension({ id: "a" })] });

    expect(toolbar.layout).toBeNull();
    expect(() => toolbar.resize(500)).toThrow(
      "[dev-toolbar/testing] resize() needs renderWithToolbar({ layout: true }).",
    );
  });
});
