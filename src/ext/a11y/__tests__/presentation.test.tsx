/**
 * The parts are the `Chip`'s children, not its slots, so `render` can't take the dot or
 * `data-dtb-status`. `loadOn: "scan"` throughout, so nothing imports axe-core.
 *
 * [dev-toolbar/plans/bar-presentation-icons-v1 §4]
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import { cleanupToolbar, mountToolbar } from "@nejcm/dev-toolbar/testing";
import type { CompactPreset, CompactRenderContext } from "@nejcm/dev-toolbar/kit";
import { a11y } from "../index";
import type { A11yOptions } from "../index";
import type { A11yReport, AxeLike } from "../types";

/** Tears down first: the testing helpers query the document, not one root. */
const mount = (options: A11yOptions = {}) => {
  cleanupToolbar();
  const extension = a11y({ loadOn: "scan", ...options });
  return mountToolbar(null, {
    extensions: [extension],
    layout: { barWidth: 900, itemWidth: 200 },
  });
};

const barChip = (options: A11yOptions = {}): HTMLElement => {
  const { toolbar } = mount(options);
  const chip = toolbar.item("a11y")?.querySelector<HTMLElement>('[data-dtb-part="a11y-chip"]');
  expect(chip).not.toBeNull();
  return chip as HTMLElement;
};

const barTrigger = (options: A11yOptions = {}): HTMLElement => {
  const { toolbar } = mount(options);
  const trigger = toolbar.item("a11y")?.querySelector<HTMLElement>('[data-dtb-part="trigger"]');
  expect(trigger).not.toBeNull();
  return trigger as HTMLElement;
};

const overflowTrigger = (options: A11yOptions = {}): HTMLElement => {
  const { toolbar } = mount(options);
  toolbar.resize(60);
  expect(toolbar.isOverflowed("a11y")).toBe(true);
  toolbar.openOverflow();
  const trigger = toolbar.overflowMenu()?.querySelector<HTMLElement>('[data-dtb-part="trigger"]');
  expect(trigger).not.toBeNull();
  return trigger as HTMLElement;
};

const overflowChip = (options: A11yOptions = {}): HTMLElement =>
  overflowTrigger(options).querySelector('[data-dtb-part="a11y-chip"]') as HTMLElement;

/** Deliberately no `data-dtb-kind="label"`: the kit sheet tints it. */
const text = (chip: Element): string | null =>
  chip.querySelector('[data-dtb-part="a11y-label"]')?.textContent ?? null;

const value = (chip: Element): string | null =>
  chip.querySelector('[data-dtb-part="a11y-value"]')?.textContent ?? null;

const icons = (element: Element): number =>
  element.querySelectorAll('[data-dtb-part="a11y-icon"]').length;

const ICON = (
  <svg viewBox="0 0 16 16" data-icon="wheelchair">
    <circle cx="8" cy="8" r="7" />
  </svg>
);

afterEach(cleanupToolbar);

describe("the default presentation", () => {
  // Regenerate only against a deliberate change to a11y's bar DOM.
  const DEFAULT_TRIGGER =
    '<button type="button" data-dtb-part="trigger" aria-expanded="false"' +
    ' aria-label="Accessibility (a11y), pending" title="Accessibility: click to scan this page">' +
    '<span data-dtb-part="a11y-chip" data-dtb-status="pending" data-dtb-kind="chip">' +
    '<span data-dtb-kind="dot" data-dtb-severity="unknown" aria-hidden="true"' +
    ' data-dtb-part="a11y-dot"></span>' +
    '<span data-dtb-part="a11y-label">a11y</span>' +
    '<span data-dtb-kind="value" data-dtb-severity="unknown" data-dtb-part="a11y-value">' +
    "scan</span></span></button>";

  // The full label is the only thing the `⋮` menu changes.
  const DEFAULT_OVERFLOW_TRIGGER = DEFAULT_TRIGGER.replace(
    '<span data-dtb-part="a11y-label">a11y</span>',
    '<span data-dtb-part="a11y-label">Accessibility</span>',
  );

  it("paints the bar byte-identically with no option at all", () => {
    expect(barTrigger().outerHTML).toBe(DEFAULT_TRIGGER);
  });

  it("paints the ⋮ row byte-identically with no option at all", () => {
    expect(overflowTrigger().outerHTML).toBe(DEFAULT_OVERFLOW_TRIGGER);
  });

  it('is what an explicit "default" and a bare icon both resolve to', () => {
    // An icon with no preset that paints it does nothing.
    expect(barTrigger({ presentation: { preset: "default", icon: ICON } }).outerHTML).toBe(
      DEFAULT_TRIGGER,
    );
    expect(overflowTrigger({ presentation: "default" }).outerHTML).toBe(DEFAULT_OVERFLOW_TRIGGER);
  });
});

interface PresetRow {
  preset: CompactPreset;
  bar: { icon: boolean; text: string | null; value: string | null };
  menu: { icon: boolean; text: string | null; value: string | null };
  bareBar: { text: string | null; value: string | null };
}

// The completeness check below fails if a preset goes missing.
const PRESETS: readonly PresetRow[] = [
  {
    preset: "default",
    bar: { icon: false, text: "a11y", value: "scan" },
    menu: { icon: false, text: "Accessibility", value: "scan" },
    bareBar: { text: "a11y", value: "scan" },
  },
  {
    preset: "icon",
    bar: { icon: true, text: null, value: null },
    // Guarantee 2 forces text only in the menu; losing the readout is intentional.
    menu: { icon: true, text: "Accessibility", value: null },
    // Guarantee 1: an icon-only preset with no icon paints text, never nothing.
    bareBar: { text: "a11y", value: null },
  },
  {
    preset: "icon-value",
    bar: { icon: true, text: null, value: "scan" },
    menu: { icon: true, text: "Accessibility", value: "scan" },
    bareBar: { text: null, value: "scan" },
  },
  {
    // The short word in the bar, the full label in the menu.
    preset: "icon-label",
    bar: { icon: true, text: "a11y", value: null },
    menu: { icon: true, text: "Accessibility", value: null },
    bareBar: { text: "a11y", value: null },
  },
  {
    preset: "label",
    bar: { icon: false, text: "a11y", value: null },
    menu: { icon: false, text: "Accessibility", value: null },
    bareBar: { text: "a11y", value: null },
  },
  {
    preset: "value",
    bar: { icon: false, text: null, value: "scan" },
    menu: { icon: false, text: "Accessibility", value: "scan" },
    bareBar: { text: null, value: "scan" },
  },
];

describe("presets", () => {
  it("covers every member of the preset union", () => {
    const members: Record<CompactPreset, true> = {
      default: true,
      icon: true,
      "icon-value": true,
      "icon-label": true,
      label: true,
      value: true,
    };
    expect(PRESETS.map((row) => row.preset).sort()).toEqual(Object.keys(members).sort());
  });

  it.each(PRESETS)("$preset in the bar, with an icon", ({ bar, preset }) => {
    const chip = barChip({ presentation: { preset, icon: ICON } });
    expect(icons(chip)).toBe(bar.icon ? 1 : 0);
    expect(text(chip)).toBe(bar.text);
    expect(value(chip)).toBe(bar.value);
  });

  it.each(PRESETS)("$preset in the ⋮ menu, with an icon", ({ menu, preset }) => {
    const chip = overflowChip({ presentation: { preset, icon: ICON } });
    expect(icons(chip)).toBe(menu.icon ? 1 : 0);
    expect(text(chip)).toBe(menu.text);
    expect(value(chip)).toBe(menu.value);
  });

  it.each(PRESETS)("$preset in the bar, with no icon supplied", ({ bareBar, preset }) => {
    const chip = barChip({ presentation: preset });
    expect(icons(chip)).toBe(0);
    expect(text(chip)).toBe(bareBar.text);
    expect(value(chip)).toBe(bareBar.value);
  });

  it.each(PRESETS)("$preset keeps the state attributes, the dot and the name", ({ preset }) => {
    for (const trigger of [
      barTrigger({ presentation: { preset, icon: ICON } }),
      overflowTrigger({ presentation: { preset, icon: ICON } }),
    ]) {
      const chip = trigger.querySelector('[data-dtb-part="a11y-chip"]') as HTMLElement;
      expect(chip.getAttribute("data-dtb-status")).toBe("pending");
      expect(
        chip.querySelector('[data-dtb-part="a11y-dot"]')?.getAttribute("data-dtb-severity"),
      ).toBe("unknown");
      // A preset changes text, not state.
      expect(trigger.getAttribute("aria-label")).toBe("Accessibility (a11y), pending");
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(trigger.getAttribute("title")).toBe("Accessibility: click to scan this page");
    }
  });

  it("hides the icon from assistive technology and clamps it", () => {
    const glyph = barChip({ presentation: { preset: "icon", icon: ICON } }).querySelector(
      '[data-dtb-part="a11y-icon"]',
    );
    expect(glyph?.getAttribute("aria-hidden")).toBe("true");
    expect(glyph?.getAttribute("data-dtb-kind")).toBe("glyph");
    expect(glyph?.querySelector("svg")).not.toBeNull();
  });
});

describe("a scanned state", () => {
  /**
   * Everything above runs in `pending`, where a wrong severity source would still pass. Here a scan
   * gives the value and the dot a real one.
   */
  const CRITICAL = {
    violations: [
      {
        id: "label",
        impact: "critical",
        help: "Form elements must have labels",
        helpUrl: null,
        tags: ["wcag2a"],
        nodes: [{ target: ["#one"], html: '<input id="one">', failureSummary: null }],
      },
    ],
    passes: [],
    incomplete: [],
    testEngine: { version: "4.10.0" },
  };

  const load = (): Promise<AxeLike> =>
    Promise.resolve({ version: "4.10.0", run: () => Promise.resolve(CRITICAL) });

  it("takes the value's severity from the report, not from the pending default", async () => {
    const { toolbar } = mount({ load, presentation: { preset: "icon-value", icon: ICON } });
    await act(async () => {
      await toolbar.invokeCommand("a11y.scan");
    });

    const trigger = toolbar
      .item("a11y")
      ?.querySelector<HTMLElement>('[data-dtb-part="trigger"]') as HTMLElement;
    const chip = trigger.querySelector('[data-dtb-part="a11y-chip"]') as HTMLElement;

    expect(value(chip)).toBe("1");
    expect(
      chip.querySelector('[data-dtb-part="a11y-value"]')?.getAttribute("data-dtb-severity"),
    ).toBe("bad");
    expect(
      chip.querySelector('[data-dtb-part="a11y-dot"]')?.getAttribute("data-dtb-severity"),
    ).toBe("bad");
    // The status, the dot's severity and the violation count all survive the preset.
    expect(chip.getAttribute("data-dtb-status")).toBe("ok");
    expect(trigger.getAttribute("aria-label")).toBe("Accessibility (a11y), 1 violation");
    expect(text(chip)).toBeNull();
    expect(icons(chip)).toBe(1);
  });
});

describe("a function icon", () => {
  it("is invoked with the report, so one option shape serves every extension", () => {
    const seen: A11yReport[] = [];
    const chip = barChip({
      presentation: {
        preset: "icon",
        icon: (report: A11yReport) => {
          seen.push(report);
          return <svg data-icon={report.status} />;
        },
      },
    });
    expect(seen[0]?.status).toBe("pending");
    expect(chip.querySelector('[data-dtb-part="a11y-icon"] svg')?.getAttribute("data-icon")).toBe(
      "pending",
    );
  });

  it("paints text when it returns nothing", () => {
    // Guarantee 1 applies per control, after the function has been resolved.
    const chip = barChip({ presentation: { preset: "icon", icon: () => undefined } });
    expect(icons(chip)).toBe(0);
    expect(text(chip)).toBe("a11y");
  });
});

describe("the render callback", () => {
  it("supplies the chip's children and is told where it is painting", () => {
    const contexts: CompactRenderContext[] = [];
    const render = (report: A11yReport, ctx: CompactRenderContext) => {
      contexts.push(ctx);
      return <b data-dtb-part="a11y-custom">{report.status} scan</b>;
    };

    const trigger = barTrigger({ presentation: { preset: "icon-value", icon: ICON, render } });
    const chip = trigger.querySelector('[data-dtb-part="a11y-chip"]') as HTMLElement;
    expect(chip.querySelector('[data-dtb-part="a11y-custom"]')?.textContent).toBe("pending scan");
    // Replaces the parts, not the chip.
    expect(chip.querySelector('[data-dtb-part="a11y-dot"]')).not.toBeNull();
    expect(chip.getAttribute("data-dtb-status")).toBe("pending");
    expect(trigger.getAttribute("aria-label")).toBe("Accessibility (a11y), pending");
    expect(value(chip)).toBeNull();
    expect(contexts[0]?.preset).toBe("icon-value");
    expect(contexts[0]?.isOverflowed).toBe(false);
    expect(contexts[0]?.isPanelOpen).toBe(false);
    expect(contexts[0]?.icon).toBe(ICON);

    // Honoured in the ⋮ menu too (ADR-004); the row's own `aria-label` still names an icon-only
    // callback.
    const menu = overflowTrigger({ presentation: { render } });
    expect(menu.querySelector('[data-dtb-part="a11y-custom"]')?.textContent).toBe("pending scan");
    expect(menu.querySelector('[data-dtb-part="a11y-dot"]')).not.toBeNull();
    expect(menu.getAttribute("aria-label")).toBe("Accessibility (a11y), pending");
    expect(contexts.at(-1)?.isOverflowed).toBe(true);
  });

  it("falls through to the preset when it returns undefined", () => {
    const render = vi.fn(() => undefined);
    const chip = barChip({ presentation: { preset: "icon-label", icon: ICON, render } });
    expect(render).toHaveBeenCalledTimes(1);
    expect(icons(chip)).toBe(1);
    expect(text(chip)).toBe("a11y");
  });

  it("returning ctx.fallback paints exactly what the preset would have", () => {
    // `fallback` is built the same way as the preset render, so deferring is exact.
    const presetOnly = barTrigger({ presentation: { preset: "icon-value", icon: ICON } });
    const deferred = barTrigger({
      presentation: {
        preset: "icon-value",
        icon: ICON,
        render: (_report: A11yReport, ctx: CompactRenderContext) => ctx.fallback,
      },
    });
    expect(deferred.outerHTML).toBe(presetOnly.outerHTML);

    const menuPresetOnly = overflowTrigger({ presentation: { preset: "icon", icon: ICON } });
    const menuDeferred = overflowTrigger({
      presentation: {
        preset: "icon",
        icon: ICON,
        render: (_report: A11yReport, ctx: CompactRenderContext) => ctx.fallback,
      },
    });
    expect(menuDeferred.outerHTML).toBe(menuPresetOnly.outerHTML);
  });
});

describe("the accessible-name override", () => {
  it("replaces the trigger's aria-label, and leaves title alone", () => {
    const trigger = barTrigger({
      presentation: {
        preset: "icon",
        icon: ICON,
        name: (report: A11yReport) => `Axe: ${report.status}`,
      },
    });
    expect(trigger.getAttribute("aria-label")).toBe("Axe: pending");
    // `title` explains; it does not name, so it is not overridable.
    expect(trigger.getAttribute("title")).toBe("Accessibility: click to scan this page");
  });

  it("ignores a whitespace-only override rather than leaving the control unnamed", () => {
    // An icon-only control with no name is what this extension itself reports.
    const trigger = barTrigger({ presentation: { preset: "icon", icon: ICON, name: () => "   " } });
    expect(trigger.getAttribute("aria-label")).toBe("Accessibility (a11y), pending");
  });
});

/**
 * The bar paints `a11y`, so WCAG 2.5.3 needs that word in the name. No `aria-describedby`: the
 * status is already in the name.
 */
describe("the accessible name", () => {
  it("contains the short word the bar paints, led by the label", () => {
    const trigger = barTrigger();
    expect(trigger.textContent).toContain("a11y");
    expect(trigger.getAttribute("aria-label")).toBe("Accessibility (a11y), pending");
  });

  it("still contains the full word the ⋮ menu paints", () => {
    const trigger = overflowTrigger();
    expect(trigger.textContent).toContain("Accessibility");
    expect(trigger.getAttribute("aria-label")).toContain("Accessibility");
  });

  it("keeps a consumer's own label", () => {
    expect(barTrigger({ label: "Axe" }).getAttribute("aria-label")).toBe("Axe (a11y), pending");
  });

  it("leaves the description to title rather than adding an aria-describedby", () => {
    const trigger = barTrigger();
    // `title` repeats the status with more context, and a browser reads it as the description.
    expect(trigger.getAttribute("aria-label")).toContain("pending");
    expect(trigger.getAttribute("title")).toBe("Accessibility: click to scan this page");
    expect(trigger.getAttribute("aria-describedby")).toBeNull();
    expect(trigger.querySelector('[data-dtb-part="a11y-value"]')?.getAttribute("id")).toBeNull();
  });
});
