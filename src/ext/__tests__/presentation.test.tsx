import { afterEach, describe, expect, it } from "vitest";
import { cleanupToolbar, mountToolbar } from "@nejcm/dev-toolbar/testing";
import type { ToolbarHandle } from "@nejcm/dev-toolbar/testing";
import type { DevToolbarExtension } from "../../core/contract";
import { describedBy, describedByIds, description } from "../../test-utils/generated-ids";
import { extensionRoster } from "../../test-utils/extension-roster";
import { a11y } from "../a11y";
import { agentBridge } from "../agent";
import { commandMenu } from "../command-menu";
import { diagnostics } from "../diagnostics";
import { environment } from "../environment";
import { flags } from "../flags";
import { metrics } from "../metrics";
import { accessibleName, overlays } from "../overlays";
import { themeEditor } from "../theme-editor";

/**
 * Every bar control has an accessible name, pinned exactly, in a wide bar and in the `⋮` menu. A
 * control's name must come from `aria-label`: chip text is configurable, and `title` would hide an
 * unnamed icon-only button.
 *
 * Exempt: metrics' `⋮` rows are named by their content, because the menu always paints full text.
 *
 * [dev-toolbar/plans/bar-presentation-icons-v1 §Accessible names]
 */

interface BarCase {
  id: string;
  make(): DevToolbarExtension;
  names: readonly string[];
  /** The same, read out of the `⋮` menu. Defaults to `names`. */
  overflowNames?: readonly string[];
}

/**
 * Checked against the roster below, so a new extension can't ship an unchecked bar control. Options
 * are the minimum that paints the interesting state.
 */
const BAR_CASES: Record<string, BarCase> = {
  // The bar paints `a11y`, so WCAG 2.5.3 needs that word in the name. `label` leads because a
  // screen reader reads "a11y" as "a eleven y".
  a11y: { id: "a11y", make: () => a11y(), names: ["Accessibility (a11y), pending"] },
  agent: {
    id: "agent",
    // Only with an icon is this a named node; the bare span is pinned in the extension's own suite.
    make: () => agentBridge({ presentation: { icon: <svg viewBox="0 0 16 16" /> } }),
    names: ["Agent"],
  },
  "command-menu": {
    id: "command-menu",
    make: () => commandMenu({ apple: false }),
    names: ["Commands (Ctrl+K)"],
  },
  diagnostics: { id: "diagnostics", make: () => diagnostics(), names: ["Diagnostics"] },
  environment: {
    id: "environment",
    make: () => environment({ context: { environment: "staging", impersonating: true } }),
    names: ["Environment, staging, impersonating"],
  },
  flags: {
    id: "flags",
    make: () =>
      flags({
        flags: [
          { key: "new-header", type: "boolean", defaultValue: true },
          { key: "checkout.tier", type: "string", defaultValue: "gold" },
        ],
        promoted: [{ flagKey: "new-header" }, { flagKey: "checkout.tier" }],
      }),
    // The chip plus both promoted siblings.
    names: ["Flags", "checkout.tier, gold", "new-header"],
  },
  metrics: {
    id: "metrics",
    make: () =>
      metrics({
        only: ["memory"],
        memory: {
          read: () => ({
            usedJSHeapSize: 48 * 1024 * 1024,
            totalJSHeapSize: 64 * 1024 * 1024,
            jsHeapSizeLimit: 128 * 1024 * 1024,
          }),
        },
      }),
    // The bar paints `mem`, so WCAG 2.5.3 needs that word in the name.
    names: ["Metrics: mem"],
    // Run together because `accessibleName()` concatenates the chip's spans.
    overflowNames: ["Memory48 MB"],
  },
  overlays: { id: "overlays", make: () => overlays(), names: ["Overlays, off"] },
  "theme-editor": {
    id: "theme-editor",
    make: () => themeEditor({ tokens: [{ name: "--brand", type: "color", value: "#000000" }] }),
    names: ["Theme"],
  },
};

/**
 * The `trigger` part plus every `<button>` in the item, which covers the flags chip's promoted
 * siblings.
 */
function barControls(item: HTMLElement): Element[] {
  const controls = new Set<Element>();
  const trigger = item.querySelector('[data-dtb-part="trigger"]');
  if (trigger !== null) controls.add(trigger);
  item.querySelectorAll("button").forEach((button) => controls.add(button));
  return [...controls];
}

const isControl = (element: Element): boolean =>
  element.tagName.toLowerCase() === "button" || element.getAttribute("role") !== null;

/** Content-named by design; see the exemption above. */
const isMetricsOverflowRow = (element: Element): boolean =>
  element.getAttribute("data-dtb-part") === "metrics-overflow-row";

/**
 * `data-dtb-ext-id` isn't unique, because an extension can have a bar item and a menu entry at
 * once, so it is paired with `data-dtb-part`.
 */
function overflowEntry(toolbar: ToolbarHandle, id: string): HTMLElement {
  const entry = toolbar
    .overflowMenu()
    ?.querySelector<HTMLElement>(`[data-dtb-part="overflow-menu-item"][data-dtb-ext-id="${id}"]`);
  expect(entry, `${id} has no ⋮ entry`).not.toBeNull();
  return entry as HTMLElement;
}

function expectNames(controls: Element[], id: string, expected: readonly string[]): void {
  expect(controls.length, `${id} rendered no bar control`).toBeGreaterThan(0);

  for (const control of controls) {
    const name = accessibleName(control);
    expect(name, `${id}: an unnamed bar control`).not.toBeNull();
    expect((name ?? "").trim(), `${id}: a blank bar control name`).not.toBe("");
  }

  expect(
    controls.map((control) => accessibleName(control)).sort(),
    `${id}: the computed bar names moved`,
  ).toEqual([...expected].sort());
}

function expectNamedIndependently(controls: Element[], id: string): void {
  for (const control of controls) {
    const bare = control.cloneNode(false) as Element;
    bare.removeAttribute("title");
    expect(accessibleName(bare), `${id}: named only by its text or its title`).toBe(
      accessibleName(control),
    );
  }
}

afterEach(() => {
  cleanupToolbar();
});

describe("first-party bar presentation", () => {
  it("has exactly one bar case per extension on disk", () => {
    expect(
      Object.keys(BAR_CASES).sort(),
      "bar presentation cases must match the extension roster",
    ).toEqual(extensionRoster().onDisk);
  });

  describe.each(Object.entries(BAR_CASES))("%s", (_name, barCase) => {
    const { id, make, names } = barCase;
    const overflowNames = barCase.overflowNames ?? names;

    describe("in a bar with room", () => {
      const mount = () =>
        mountToolbar(null, {
          extensions: [make()],
          layout: { barWidth: 4000, itemWidth: 120 },
        });

      it("names every bar control, exactly", () => {
        const { toolbar } = mount();
        const item = toolbar.item(id);
        expect(item, `${id} rendered no bar item`).not.toBeNull();

        expectNames(barControls(item as HTMLElement), id, names);
      });

      it("names every bar control independently of its text and its title", () => {
        const { toolbar } = mount();
        const controls = barControls(toolbar.item(id) as HTMLElement).filter(isControl);

        expect(controls.length, `${id} rendered no bar control`).toBeGreaterThan(0);
        expectNamedIndependently(controls, id);
      });
    });

    describe("collapsed into the ⋮ menu", () => {
      const mount = () => {
        const mounted = mountToolbar(null, {
          extensions: [make()],
          layout: { barWidth: 40, itemWidth: 120 },
        });
        expect(mounted.toolbar.overflowedIds(), `${id} did not collapse`).toContain(id);
        mounted.toolbar.openOverflow();
        return mounted;
      };

      it("names every overflowed control, exactly", () => {
        const { toolbar } = mount();

        expectNames(barControls(overflowEntry(toolbar, id)), id, overflowNames);
      });

      it("names every overflowed control independently of its text and its title", () => {
        const { toolbar } = mount();
        const controls = barControls(overflowEntry(toolbar, id))
          .filter(isControl)
          .filter((control) => !isMetricsOverflowRow(control));

        if (id === "metrics") {
          expect(controls).toEqual([]);
          return;
        }
        expect(controls.length, `${id} rendered no overflowed control`).toBeGreaterThan(0);
        expectNamedIndependently(controls, id);
      });
    });
  });
});

/**
 * WCAG 2.5.3 Label in Name, and where the readout is announced from: `aria-label` replaces an
 * element's content, so the value must reach a screen reader another way.
 *
 * With no `aria-describedby`, a browser uses `title` as the description, which already states the
 * readout for every chip but metrics. `/ext/agent` and `/ext/command-menu` have no value.
 */
interface NameCase {
  barWord: string;
  /** `null` for a chip that gets none. */
  description: string | null;
  /** For a chip with no description: where its readout is announced instead. */
  readoutFrom?: "name" | "title";
  /** The visible readout, which must appear wherever `readoutFrom` says. */
  readout?: string;
  /**
   * The same extension under `preset: "label"`, which paints no value to point `aria-describedby`
   * at.
   */
  bare?(): DevToolbarExtension;
}

const LABEL_ONLY = { presentation: "label" } as const;

const NAME_CASES: Record<string, NameCase> = {
  // The status that `scan` stands for is already in the name (`, pending`).
  a11y: { barWord: "a11y", description: null, readoutFrom: "title", readout: "scan" },
  diagnostics: {
    barWord: "diagnostics",
    description: null,
    readoutFrom: "title",
    readout: "capture",
  },
  environment: {
    barWord: "env",
    description: null,
    readoutFrom: "name",
    readout: "staging",
  },
  // The title is `Feature flags: 2 · 0 locally overridden`.
  flags: { barWord: "flags", description: null, readoutFrom: "title", readout: "2" },
  metrics: {
    barWord: "mem",
    // Several readouts in one control, so each value is paired with its label. See
    // `src/ext/metrics/ui.tsx`.
    description: "mem 48 MB",
    bare: () =>
      metrics({
        ...LABEL_ONLY,
        only: ["memory"],
        memory: {
          read: () => ({
            usedJSHeapSize: 48 * 1024 * 1024,
            totalJSHeapSize: 64 * 1024 * 1024,
            jsHeapSizeLimit: 128 * 1024 * 1024,
          }),
        },
      }),
  },
  overlays: {
    barWord: "overlays",
    description: null,
    readoutFrom: "name",
    readout: "off",
  },
  // The title is `Design tokens: 1 · 0 edited locally`.
  "theme-editor": { barWord: "theme", description: null, readoutFrom: "title", readout: "1" },
};

function trigger(toolbar: ToolbarHandle, id: string): HTMLElement {
  const element = toolbar.item(id)?.querySelector<HTMLElement>('[data-dtb-part="trigger"]');
  expect(element, `${id} rendered no bar trigger`).not.toBeNull();
  return element as HTMLElement;
}

describe("label in name, and where the readout is announced", () => {
  const mount = (id: string, extension: DevToolbarExtension) =>
    mountToolbar(null, { extensions: [extension], layout: { barWidth: 4000, itemWidth: 120 } })
      .toolbar;

  describe.each(Object.entries(NAME_CASES))("%s", (id, nameCase) => {
    const make = () => BAR_CASES[id]!.make();

    it("contains the word the bar paints in its accessible name", () => {
      const control = trigger(mount(id, make()), id);
      // Speech input matches case-insensitively, and five of the seven rely on it.
      const name = (accessibleName(control) ?? "").toLowerCase();
      expect(control.textContent, `${id} stopped painting "${nameCase.barWord}"`).toContain(
        nameCase.barWord,
      );
      expect(name, `${id}: the bar word is not in the accessible name`).toContain(
        nameCase.barWord.toLowerCase(),
      );
    });

    if (nameCase.description === null) {
      it(`announces its readout from ${nameCase.readoutFrom} rather than a description`, () => {
        const control = trigger(mount(id, make()), id);
        const readout = nameCase.readout as string;
        expect(control.textContent, `${id} stopped painting "${readout}"`).toContain(readout);
        // Adding an `aria-describedby` here would displace the richer `title`.
        const source =
          nameCase.readoutFrom === "name"
            ? (accessibleName(control) ?? "")
            : (control.getAttribute("title") ?? "");
        expect(source, `${id}: the readout is not in the ${nameCase.readoutFrom}`).toContain(
          readout,
        );
        expect(describedByIds(control), `${id} would displace its own title`).toEqual([]);
      });
    } else {
      it("describes the visible readout neither its name nor its title carries", () => {
        const control = trigger(mount(id, make()), id);
        const readout = nameCase.description as string;
        expect(
          accessibleName(control) ?? "",
          `${id}: the readout is in the name too`,
        ).not.toContain(readout);
        // This chip's `title` says nothing about the numbers.
        expect(
          control.getAttribute("title") ?? "",
          `${id}: the title carries the readout, so it needs no description`,
        ).not.toContain(readout);
        // A pinned attribute alone never proves that it resolves to anything.
        expect(describedBy(control), `${id}: a dangling aria-describedby`).not.toContain(null);
        expect(description(control), `${id}: the description is not the readout`).toBe(readout);
      });

      it("writes no aria-describedby under a preset that paints no value", () => {
        // No value span to point at, and a dangling IDREF announces nothing.
        const control = trigger(mount(id, nameCase.bare!()), id);
        expect(control.querySelector('[data-dtb-kind="value"]')).toBeNull();
        expect(
          describedByIds(control),
          `${id}: an aria-describedby with nothing to point at`,
        ).toEqual([]);
      });
    }
  });
});
