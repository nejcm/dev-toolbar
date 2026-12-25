import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DevToolbarExtension } from "../contract";
import { OverflowBar } from "../Overflow";
import { installToolbarLayout, type ToolbarLayoutHandle } from "@nejcm/dev-toolbar/testing";

const part = (node: Element) => (node as HTMLElement).dataset["dtbPart"];
let layout: ToolbarLayoutHandle | undefined;

// No button measurement, so core keeps its 28px fallback.
const layoutOf = (barWidth: number, paddingX = 0) =>
  installToolbarLayout({ barWidth, itemWidth: 60, overflowButtonWidth: 0, paddingX, gap: 2 });

/**
 * Item-resize tests flush only the item observer: firing the bar's would re-measure everything and
 * carry the test.
 */
const observerOf = (targetPart: "item" | "bar") =>
  layout!
    .getObservers()
    .find((observer) => observer.getTargets().some((target) => part(target) === targetPart))!;

afterEach(() => {
  // Unstub first: a later `unstubAllGlobals()` would put the fake ResizeObserver back after
  // `restore()`.
  vi.unstubAllGlobals();
  layout?.restore();
  layout = undefined;
});

const ext = (id: string, priority: number): DevToolbarExtension => ({
  id,
  label: id,
  priority,
  compact: () => <span>{id}</span>,
});

const renderBar = () =>
  render(
    <OverflowBar
      startItems={[ext("a", 3), ext("b", 1), ext("c", 2)]}
      endItems={[]}
      renderItem={(extension, { isOverflowed }) => (
        <div
          key={extension.id}
          data-dtb-part="item"
          data-dtb-ext-id={extension.id}
          data-dtb-overflowed={isOverflowed ? "true" : undefined}
        >
          {extension.compact?.({
            isOverflowed,
            isPanelOpen: false,
            density: "compact",
            openPanel: () => {},
            closePanel: () => {},
            togglePanel: () => {},
          })}
        </div>
      )}
    />,
  );

const renderRegions = (
  startItems: readonly DevToolbarExtension[],
  endItems: readonly DevToolbarExtension[],
) =>
  render(
    <OverflowBar
      startItems={startItems}
      endItems={endItems}
      renderItem={(extension, { isOverflowed }) => (
        <div
          key={extension.id}
          data-dtb-part="item"
          data-dtb-ext-id={extension.id}
          data-dtb-overflowed={isOverflowed ? "true" : undefined}
        >
          {extension.id}
        </div>
      )}
    />,
  );

const regionIds = (align: "start" | "end") =>
  [
    ...document.querySelectorAll(
      `[data-dtb-part="region"][data-dtb-align="${align}"] > [data-dtb-part="item"]`,
    ),
  ].map((node) => (node as HTMLElement).dataset["dtbExtId"]);

const menuIds = () =>
  [...document.querySelectorAll('[data-dtb-part="overflow-menu-item"]')].map(
    (node) => (node as HTMLElement).dataset["dtbExtId"],
  );

describe("OverflowBar", () => {
  it("collapses low-priority items into the ⋮ menu when space runs out", () => {
    layout = layoutOf(100);

    renderBar();

    const bar = document.querySelector('[data-dtb-part="bar"]')!;
    const inBar = [...bar.querySelectorAll('[data-dtb-part="item"]')].map(
      (node) => (node as HTMLElement).dataset["dtbExtId"],
    );
    expect(inBar).toEqual(["a"]);

    const button = screen.getByRole("button", {
      name: "More developer toolbar items",
    });
    fireEvent.click(button);

    const menu = document.querySelector('[data-dtb-part="overflow-menu"]')!;
    expect(
      [...menu.querySelectorAll('[data-dtb-part="overflow-menu-item"]')].map(
        (node) => (node as HTMLElement).dataset["dtbExtId"],
      ),
    ).toEqual(["b", "c"]);
  });

  it("recomputes when the ResizeObserver fires, and re-expands when space returns", () => {
    layout = layoutOf(1000);

    renderBar();

    const idsInBar = () =>
      [...document.querySelectorAll('[data-dtb-part="region"] > [data-dtb-part="item"]')].map(
        (node) => (node as HTMLElement).dataset["dtbExtId"],
      );

    expect(idsInBar()).toEqual(["a", "b", "c"]);

    const resize = (width: number) => {
      act(() => layout!.resize(width));
    };

    resize(100);
    expect(idsInBar()).toEqual(["a"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).not.toBeNull();

    // Sticky cached widths: collapsed items weren't in the DOM to be measured.
    resize(1000);
    expect(idsInBar()).toEqual(["a", "b", "c"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).toBeNull();
  });

  it("dismisses the ⋮ menu on Escape and on an outside click", () => {
    layout = layoutOf(100);

    renderBar();

    const open = () =>
      fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    const menu = () => document.querySelector('[data-dtb-part="overflow-menu"]');

    open();
    expect(menu()).not.toBeNull();
    expect(menu()!.querySelectorAll('[data-dtb-part="overflow-menu-item"]').length).toBe(2);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(menu()).toBeNull();

    open();
    expect(menu()).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(menu()).toBeNull();
  });

  it("keeps everything in the bar when it fits", () => {
    layout = layoutOf(1000);

    renderBar();

    const bar = document.querySelector('[data-dtb-part="bar"]')!;
    expect(bar.querySelectorAll('[data-dtb-part="item"]').length).toBe(3);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).toBeNull();
  });
});

/** The `⋮` button lives inside the end region and shares its width. */
describe("OverflowBar with a non-empty end region", () => {
  const setUp = (width: number) => {
    layout = layoutOf(width);
  };

  it("collapses across both regions by priority, ignoring which region an item is in", () => {
    // Every item is 60 wide, gap 2, button 28. At 160 available the two
    // lowest priorities must go — b (start, 1) then e (end, 2):
    //   drop b:        3×60 + 2×2 + 2 + 28 = 214 > 160
    //   drop b and e:  2×60 + 2   + 2 + 28 = 152 ≤ 160
    setUp(160);
    renderRegions([ext("a", 3), ext("b", 1)], [ext("d", 5), ext("e", 2)]);

    expect(regionIds("start")).toEqual(["a"]);
    expect(regionIds("end")).toEqual(["d"]);

    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    // Start-region items, then end-region items.
    expect(menuIds()).toEqual(["b", "e"]);
  });

  it("puts the ⋮ button in the end region, after the end items that stayed", () => {
    // 60 more room than above; one collapse now suffices:
    //   drop b: 3×60 + 2×2 + 2 + 28 = 214 ≤ 220 — e stays next to the button.
    setUp(220);
    renderRegions([ext("a", 3), ext("b", 1)], [ext("d", 5), ext("e", 2)]);

    expect(regionIds("start")).toEqual(["a"]);
    expect(regionIds("end")).toEqual(["d", "e"]);

    const region = document.querySelector(
      '[data-dtb-part="region"][data-dtb-align="end"]',
    ) as HTMLElement;
    const button = document.querySelector('[data-dtb-part="overflow-button"]') as HTMLElement;
    expect(button.parentElement).toBe(region);
    expect(button.previousElementSibling).toBe(region.querySelector('[data-dtb-ext-id="e"]'));
    expect([...region.children].at(-1)).toBe(button);
  });

  it("collapses an end-only bar into a button that shares its own region", () => {
    // Two end items, nothing in the start region:
    //   as rendered: 2×60 + 2 = 122 > 100, so something must collapse
    //   drop e:      60 + 2 + 28 = 90 ≤ 100
    setUp(100);
    renderRegions([], [ext("d", 5), ext("e", 2)]);

    expect(regionIds("start")).toEqual([]);
    expect(regionIds("end")).toEqual(["d"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    expect(menuIds()).toEqual(["e"]);
  });

  it("re-expands the end region and drops the button when the width returns", () => {
    // All four fit in 4×60 + 3×2 = 246.
    setUp(160);
    renderRegions([ext("a", 3), ext("b", 1)], [ext("d", 5), ext("e", 2)]);
    expect(regionIds("end")).toEqual(["d"]);

    act(() => layout!.resize(1000));

    expect(regionIds("start")).toEqual(["a", "b"]);
    expect(regionIds("end")).toEqual(["d", "e"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).toBeNull();
  });
});

/** `clientWidth` is the padding box, and both regions always render with a gap between them. */
describe("OverflowBar available width", () => {
  it("keeps the bar's own horizontal padding out of the collapse math", () => {
    // a, b and c are 60 wide with a 2px gap: 3×60 + 2×2 = 184, which fits the
    // 190px padding box but not the 176px it leaves for items:
    //   190 − 6 − 6 (padding) − 2 (the empty end region's gap) = 176 < 184
    //   drop b: 2×60 + 2 + 2 + 28 = 152 ≤ 176, so one item is enough
    layout = layoutOf(190, 6);

    renderBar();

    const bar = document.querySelector('[data-dtb-part="bar"]')!;
    expect(
      [...bar.querySelectorAll('[data-dtb-part="region"] > [data-dtb-part="item"]')].map(
        (node) => (node as HTMLElement).dataset["dtbExtId"],
      ),
    ).toEqual(["a", "c"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).not.toBeNull();
  });

  it("charges that gap once every start item has collapsed out of the bar", () => {
    // Once b collapses, the now-empty start region still takes the
    // inter-region gap, which is enough to force d out too:
    //   as rendered:  3×60 + 2×2 = 184 > 153
    //   drop b:       2×60 + 2 + 2 + 28 = 152 ≤ 153
    //   empty start:  153 − 2 = 151 < 152
    //   drop b and d: 60 + 2 + 28 = 90 ≤ 151
    layout = layoutOf(153);

    renderRegions([ext("b", 1)], [ext("d", 5), ext("e", 9)]);

    expect(regionIds("start")).toEqual([]);
    expect(regionIds("end")).toEqual(["e"]);

    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    expect(menuIds()).toEqual(["b", "d"]);
  });

  it("recollapses when --dtb-padding-x is overridden after mount, because the bar's own reading carries it", () => {
    // Padding is re-read on every measurement. 200 − 2 (the empty end region's gap) = 198 ≥ 3×60 +
    // 2×2 = 184
    layout = layoutOf(200);
    renderBar();
    expect(regionIds("start")).toEqual(["a", "b", "c"]);

    // 40px a side; nothing resizes an item, so only the bar's own reading
    // (now reporting the new padding) can see this.
    //   200 − 80 (padding) − 2 = 118 < 184
    //   drop b:       2×60 + 2 + 2 + 28 = 152 > 118
    //   drop b and c: 60 + 2 + 28 = 90 ≤ 118
    act(() => layout!.setPaddingX(40));

    expect(regionIds("start")).toEqual(["a"]);
    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    expect(menuIds()).toEqual(["b", "c"]);

    // Not a one-way ratchet.
    act(() => layout!.setPaddingX(0));
    expect(regionIds("start")).toEqual(["a", "b", "c"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).toBeNull();
  });

  it("recollapses when a bar reading sees a --dtb-item-gap override after mount", () => {
    layout = layoutOf(200);
    renderBar();
    expect(regionIds("start")).toEqual(["a", "b", "c"]);

    // A wider gap costs the items twice over: once between each adjacent pair,
    // and once for the gap the empty end region still takes.
    //   200 − 30 = 170 < 3×60 + 2×30 = 240
    //   drop b:       2×60 + 30 + 30 + 28 = 208 > 170
    //   drop b and c: 60 + 30 + 28 = 118 ≤ 170
    act(() => layout!.setGap(30));

    expect(regionIds("start")).toEqual(["a"]);
    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    expect(menuIds()).toEqual(["b", "c"]);

    act(() => layout!.setGap(2));
    expect(regionIds("start")).toEqual(["a", "b", "c"]);
  });

  it("charges the gap the empty region still takes between the two regions", () => {
    // `computeOverflow` charges one gap between adjacent items, which covers
    // the inter-region gap only when both hold items; the empty start region
    // takes one anyway:
    //   as rendered: 2×60 + 2 = 122 ≤ 123, but 123 − 2 = 121 < 122
    //   drop e:      60 + 2 + 28 = 90 ≤ 121
    layout = layoutOf(123);

    renderRegions([], [ext("d", 5), ext("e", 2)]);

    expect(regionIds("end")).toEqual(["d"]);

    fireEvent.click(screen.getByRole("button", { name: "More developer toolbar items" }));
    expect(menuIds()).toEqual(["e"]);
  });
});

/**
 * A disclosure, not an ARIA menu: a `menuitem` may not contain the interactive content extensions
 * render.
 */
describe("OverflowBar ⋮ popup", () => {
  const setUp = () => {
    layout = layoutOf(100);
  };

  const renderCompact = (compact: (id: string) => ReactNode) =>
    render(
      <OverflowBar
        startItems={[
          { id: "a", label: "a", priority: 3, compact: () => compact("a") },
          { id: "b", label: "b", priority: 1, compact: () => compact("b") },
          { id: "c", label: "c", priority: 2, compact: () => compact("c") },
        ]}
        endItems={[]}
        renderItem={(extension, { isOverflowed }) => (
          <div key={extension.id} data-dtb-part="item" data-dtb-ext-id={extension.id}>
            {extension.compact?.({
              isOverflowed,
              isPanelOpen: false,
              density: "compact",
              openPanel: () => {},
              closePanel: () => {},
              togglePanel: () => {},
            })}
          </div>
        )}
      />,
    );

  const trigger = () => screen.getByRole("button", { name: "More developer toolbar items" });
  const popup = () => document.querySelector<HTMLElement>('[data-dtb-part="overflow-menu"]');

  it("points the ⋮ button at the popup it controls", () => {
    setUp();
    renderCompact((id) => <span>{id}</span>);

    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().getAttribute("aria-controls")).toBeNull();

    fireEvent.click(trigger());

    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(trigger().getAttribute("aria-controls")).toBe(popup()!.id);
    expect(popup()!.id).not.toBe("");
  });

  it("is a labelled group rather than an ARIA menu, since its entries hold buttons", () => {
    setUp();
    renderCompact((id) => (
      <button type="button">
        {"open "}
        {id}
      </button>
    ));

    fireEvent.click(trigger());

    expect(popup()!.getAttribute("role")).toBe("group");
    expect(popup()!.getAttribute("aria-label")).toBe("More developer toolbar items");
    expect(document.querySelectorAll('[role="menu"],[role="menuitem"]').length).toBe(0);
  });

  it("moves focus to the first focusable entry when it opens", () => {
    setUp();
    renderCompact((id) => (
      <button type="button">
        {"open "}
        {id}
      </button>
    ));

    fireEvent.click(trigger());

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "open b" }));
  });

  it("focuses the popup itself when nothing inside it can take focus", () => {
    setUp();
    renderCompact((id) => <span>{id}</span>);

    fireEvent.click(trigger());

    expect(document.activeElement).toBe(popup());
  });

  it("closes on Escape and hands focus back to the ⋮ button", () => {
    setUp();
    renderCompact((id) => (
      <button type="button">
        {"open "}
        {id}
      </button>
    ));

    fireEvent.click(trigger());
    expect(popup()).not.toBeNull();

    fireEvent.keyDown(document.activeElement ?? document, { key: "Escape" });

    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("leaves the popup open for an Escape a control inside it handled", () => {
    setUp();
    renderCompact((id) => (
      <input
        aria-label={`edit ${id}`}
        onKeyDown={(event) => {
          if (event.key === "Escape") event.preventDefault();
        }}
      />
    ));

    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "edit b" }), { key: "Escape" });

    expect(popup()).not.toBeNull();
  });

  it("leaves the popup open for an Escape that ends IME composition", () => {
    setUp();
    renderCompact((id) => <input aria-label={`edit ${id}`} />);

    fireEvent.click(trigger());
    fireEvent.keyDown(screen.getByRole("textbox", { name: "edit b" }), {
      key: "Escape",
      isComposing: true,
    });

    expect(popup()).not.toBeNull();
  });

  it("closes on an outside click without pulling focus back", () => {
    setUp();
    renderCompact((id) => (
      <button type="button">
        {"open "}
        {id}
      </button>
    ));

    fireEvent.click(trigger());
    fireEvent.mouseDown(document.body);

    expect(popup()).toBeNull();
    expect(document.activeElement).not.toBe(trigger());
  });
});

/**
 * Regression: only the bar was observed, so a chip growing on its own store change was never
 * re-measured.
 */
describe("OverflowBar per-item width observation", () => {
  const setUp = (width: number) => {
    layout = layoutOf(width);
  };

  const idsInBar = () =>
    [...document.querySelectorAll('[data-dtb-part="region"] > [data-dtb-part="item"]')].map(
      (node) => (node as HTMLElement).dataset["dtbExtId"],
    );

  it("collapses when a chip grows on its own tick — the bar's own box never changes, so only the item observer can see it", () => {
    setUp(1000);
    renderBar();
    const item = observerOf("item");
    expect(idsInBar()).toEqual(["a", "b", "c"]);

    // `a` re-renders wider entirely on its own — no prop change, no render of
    // OverflowBar, no change to the bar's own box.
    //   available 1000 − 2 (the empty end region's gap) = 998
    //   as rendered: 900 + 60 + 60 + 2×2 = 1024 > 998
    //   drop b:      900 + 60 + 2 + 2 + 28 = 992 ≤ 998
    layout!.setItemWidth("a", 900, false);

    // Only the item observer: the bar's box is unchanged.
    act(() => item.flush());

    expect(idsInBar()).toEqual(["a", "c"]);
    expect(document.querySelector('[data-dtb-part="overflow-button"]')).not.toBeNull();
  });

  it("observes the item hosts and both regions — neither box alone sees every change", () => {
    setUp(1000);
    renderBar();
    const item = observerOf("item");
    const bar = observerOf("bar");

    // A flex-constrained region doesn't resize when a child grows. A wider gap shrinks the region
    // but not its hosts.
    const hosts = [
      ...document.querySelectorAll('[data-dtb-part="region"] > [data-dtb-part="item"]'),
    ];
    const regions = [...document.querySelectorAll('[data-dtb-part="region"]')];
    expect(hosts).toHaveLength(3);
    expect(regions).toHaveLength(2);
    expect([...item.getTargets()]).toEqual([...hosts, ...regions]);
    expect([...item.getTargets()].map(part)).toEqual(["item", "item", "item", "region", "region"]);
    expect([...bar.getTargets()].map(part)).toEqual(["bar"]);
  });

  it("keeps the observed set in step with the rendered item hosts as items collapse and return", () => {
    setUp(100);
    renderBar();
    const item = observerOf("item");
    const bar = observerOf("bar");

    // Collapsed chips have a different part name. Regions stay observed throughout.
    const observed = () =>
      [...item.getTargets()]
        .filter((node) => part(node) === "item")
        .map((node) => (node as HTMLElement).dataset["dtbExtId"]);
    const regionsObserved = () => [...item.getTargets()].filter((n) => part(n) === "region").length;
    expect(observed()).toEqual(["a"]);
    expect(regionsObserved()).toBe(2);

    layout!.resize(1000, false);
    act(() => bar.flush());

    expect(observed()).toEqual(["a", "b", "c"]);
    expect(regionsObserved()).toBe(2);
  });

  it("settles a chip sized by its own collapse on the decision that fits, and still hears it grow for real", () => {
    setUp(1000);
    renderBar();
    const item = observerOf("item");
    const bar = observerOf("bar");
    expect(idsInBar()).toEqual(["a", "b", "c"]);

    // A chip whose width depends on whether it's collapsed — the pathological
    // case cycle detection exists for, with no fixed point. Only the item
    // observer fires; the bar's own box never changes.
    //   available: 1000 − 2 (the empty end region's gap) = 998
    //   a at 900, everything in the bar: 900 + 60 + 60 + 2×2 = 1024 > 998
    //   a at 900, b collapsed:          900 + 60 + 2 + 2 + 28 = 992 ≤ 998
    const flip = (width: number) => {
      layout!.setItemWidth("a", width, false);
      act(() => item.flush());
      return idsInBar();
    };

    expect(flip(900)).toEqual(["a", "c"]);

    // A return to a decision already held is refused while the one in hand fits.
    expect(flip(60)).toEqual(["a", "c"]);
    expect(flip(900)).toEqual(["a", "c"]);
    expect(flip(60)).toEqual(["a", "c"]);

    // A chip that genuinely grows is heard even mid-cycle. a at 950, b collapsed: 1042 > 998. b and
    // c collapsed: 980 ≤ 998.
    expect(flip(950)).toEqual(["a"]);

    // The bar's own observer forgets the cycle and acts on the width set during the refused passes.
    layout!.resize(999, false);
    layout!.setItemWidth("a", 900, false);
    act(() => bar.flush());
    expect(idsInBar()).toEqual(["a", "c"]);
  });

  it("terminates on the decision that fits when a chip's width changes synchronously with the collapse — the case no observer delivery separates", () => {
    setUp(1000);
    renderBar();
    const item = observerOf("item");
    const bar = observerOf("bar");
    expect(idsInBar()).toEqual(["a", "b", "c"]);

    // Different on the very next layout, with no delivery in between. This once looped into
    // "Maximum update depth exceeded".
    const host = document.querySelector<HTMLElement>('[data-dtb-ext-id="a"]')!;
    Object.defineProperty(host, "offsetWidth", {
      configurable: true,
      get: () =>
        document.querySelector('[data-dtb-part="region"] > [data-dtb-ext-id="b"]') ? 900 : 60,
    });

    // ∅ → {b} → ∅ → {b}, and the next return to ∅ is refused: it was already held, and {b} fits.
    act(() => item.flush());
    expect(idsInBar()).toEqual(["a", "c"]);

    // Settled: more deliveries change nothing.
    act(() => item.flush());
    expect(idsInBar()).toEqual(["a", "c"]);

    // The bar's own observer forgets the cycle, so it runs again and settles again.
    layout!.resize(999, false);
    act(() => bar.flush());
    expect(idsInBar()).toEqual(["a", "c"]);
    expect(document.querySelector('[data-dtb-part="bar"]')).not.toBeNull();
  });

  it("disconnects both observers on unmount", () => {
    setUp(1000);
    const { unmount } = renderBar();
    const item = observerOf("item");
    const bar = observerOf("bar");

    expect(item).toBeDefined();

    unmount();

    expect(item.getTargets().length).toBe(0);
    expect(bar.getTargets().length).toBe(0);
  });

  it("renders everything and observes nothing where ResizeObserver is undefined", () => {
    layout = layoutOf(100);
    vi.stubGlobal("ResizeObserver", undefined);

    renderBar();

    expect(layout!.getObservers()).toEqual([]);
    // The window-resize fallback still measures. What must not exist is a polling timer.
    expect(idsInBar()).toEqual(["a"]);
  });
});
