/**
 * The slot exists because a compact item collapsed into the `⋮` menu is not in the DOM, so a dialog
 * hosted there would be lost.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { cleanupToolbar, makeExtension, mountToolbar } from "@nejcm/dev-toolbar/testing";
import { CORE_CSS, DevToolbar } from "@nejcm/dev-toolbar";
import type { OverlaySlotProps } from "../contract";

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanupToolbar();
  vi.restoreAllMocks();
});

const mount = mountToolbar;

describe("overlay slot", () => {
  it("renders once, inside the toolbar root, without being asked to open", () => {
    const { toolbar } = mount(null, {
      extensions: [makeExtension({ id: "a", overlay: true })],
    });
    const overlay = toolbar.overlay("a");
    expect(overlay).not.toBeNull();
    expect(toolbar.root()?.contains(overlay)).toBe(true);
    expect(document.querySelectorAll('[data-dtb-part="overlay"]')).toHaveLength(1);
  });

  it("survives its own item collapsing into the ⋮ menu", () => {
    const { toolbar } = mount(null, {
      extensions: [
        makeExtension({ id: "wide", priority: 10 }),
        makeExtension({ id: "palette", priority: 5, overlay: true }),
      ],
      layout: { barWidth: 400, itemWidth: 150 },
    });
    toolbar.resize(120);
    expect(toolbar.isOverflowed("palette")).toBe(true);
    expect(toolbar.item("palette")).toBeNull();
    expect(toolbar.overlay("palette")).not.toBeNull();
  });

  it("is not rendered for a hidden extension, and goes away when one becomes hidden", () => {
    const build = (hidden: boolean) =>
      makeExtension({ id: "a", overlay: true, ...(hidden ? { hidden } : {}) });

    const { rerender, unmount } = render(<DevToolbar extensions={[build(false)]} storage={null} />);
    const overlay = () => document.querySelector('[data-dtb-part="overlay"][data-dtb-ext-id="a"]');
    expect(overlay()).not.toBeNull();
    rerender(<DevToolbar extensions={[build(true)]} storage={null} />);
    expect(overlay()).toBeNull();
    unmount();
  });

  it("disappears with the bar when the toolbar is hidden", () => {
    const { toolbar } = mount(null, {
      extensions: [makeExtension({ id: "a", overlay: true })],
    });
    toolbar.setVisible(false);
    expect(toolbar.overlay("a")).toBeNull();
    toolbar.setVisible(true);
    expect(toolbar.overlay("a")).not.toBeNull();
  });

  it("degrades a throwing overlay to an error chip and leaves the bar alone", () => {
    const { toolbar } = mount(null, {
      extensions: [
        makeExtension({ id: "boom", throwInOverlay: true }),
        makeExtension({ id: "fine" }),
      ],
    });
    expect(toolbar.bar()).not.toBeNull();
    expect(toolbar.item("fine")).not.toBeNull();
    const chip = toolbar.errorChip("boom");
    expect(chip).not.toBeNull();
    expect(chip?.dataset["dtbSlot"]).toBe("overlay");
  });

  it("hands the slot the density and position it renders under", () => {
    let props: OverlaySlotProps | null = null;
    const { toolbar } = mount(null, {
      density: "comfortable",
      extensions: [
        makeExtension({
          id: "a",
          overlay: (received) => {
            props = received;
            return null;
          },
        }),
      ],
    });
    expect(props).toEqual({ density: "comfortable", position: "bottom" });
    toolbar.setPosition("top");
    expect(props).toEqual({ density: "comfortable", position: "top" });
  });

  it("does not re-invoke the slot for state it does not render from", () => {
    let renders = 0;
    const { toolbar } = mount(null, {
      extensions: [
        makeExtension({
          id: "a",
          overlay: () => {
            renders += 1;
            return null;
          },
        }),
        makeExtension({ id: "b", panel: true }),
      ],
    });
    const before = renders;
    // A panel-height drag fires one of these per pointermove.
    toolbar.openPanel("b");
    toolbar.setPanelHeight(240);
    toolbar.setPanelHeight(260);
    expect(renders).toBe(before);
    toolbar.setPosition("top");
    expect(renders).toBeGreaterThan(before);
  });

  it("is laid out with display: contents, so it adds no box of its own", () => {
    // jsdom has no layout, so assert on the CSS rule.
    for (const [name, css] of [
      ["CORE_CSS", CORE_CSS],
      ["styles.css", readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8")],
    ] as const) {
      const rule = css.match(/\[data-dtb-part="overlay"\]\s*\{([^}]*)\}/)?.[1];
      expect(rule, name).toBeDefined();
      expect(rule?.replace(/\s+/g, " "), name).toContain("display: contents;");
    }
  });

  it("puts a throwing overlay's chip in the root's own flex column", () => {
    // Documented, not fixed: the error chip is a row in the root's column, so it does add to
    // `--dev-toolbar-height`. Only on the error path.
    const { toolbar } = mount(null, {
      extensions: [makeExtension({ id: "boom", throwInOverlay: true })],
    });
    const chip = toolbar.errorChip("boom");
    expect(chip?.dataset["dtbSlot"]).toBe("overlay");
    // The `display: contents` wrapper makes the chip a flex child of the root itself.
    expect(chip?.parentElement).toBe(toolbar.overlay("boom"));
    expect(chip?.parentElement?.parentElement).toBe(toolbar.root());
  });
});
