/**
 * The global-symbol seam a test uses to hand core its own {@link Measurer}. The slot is
 * process-wide, so every test must leave it empty.
 */
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevToolbar } from "../DevToolbar";
import type { DevToolbarExtension } from "../contract";
import { OverflowBar } from "../Overflow";
import { ITEM_SELECTOR, MEASURER_SLOT, domMeasurer, resolveMeasurer } from "../measurer";
import type { Measurer } from "../measurer";

type Slot = { [MEASURER_SLOT]?: Measurer | undefined };

function registerMeasurer(measurer: Measurer): void {
  (globalThis as Slot)[MEASURER_SLOT] = measurer;
}

afterEach(() => {
  delete (globalThis as Slot)[MEASURER_SLOT];
  // Or a failing assertion would leak the spy into every later test.
  vi.restoreAllMocks();
});

/**
 * Fixed numbers, no DOM reads. `observe` returns no subscription, so the layout effect alone
 * measures.
 */
function fakeMeasurer(overrides: Partial<Measurer> = {}): Measurer {
  return {
    barWidth: () => 100,
    itemWidth: () => 60,
    buttonWidth: () => 0,
    chromeWidth: () => 0,
    regionGap: () => 2,
    padding: () => 0,
    height: () => 42,
    observe: () => undefined,
    ...overrides,
  };
}

/**
 * Keeps its callbacks, so `notify` can redeliver: whether a callback re-resolves the slot only
 * shows across two deliveries.
 */
function recordingObserve(): { observe: Measurer["observe"]; notify: () => void } {
  const callbacks: (() => void)[] = [];
  return {
    observe: (notify) => {
      callbacks.push(notify);
      return { sync: () => {}, disconnect: () => {} };
    },
    notify: () => {
      for (const callback of callbacks) callback();
    },
  };
}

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
          {extension.id}
        </div>
      )}
    />,
  );

/** Collapsed items are not in the DOM until the `⋮` popup opens. */
const visibleIds = () =>
  [...document.querySelectorAll(ITEM_SELECTOR)].map(
    (node) => (node as HTMLElement).dataset["dtbExtId"],
  );

const overflowButton = () => screen.queryByRole("button", { name: /More developer toolbar items/ });

describe("the measurer slot", () => {
  it("is the well-known symbol, and answers with the DOM while empty", () => {
    // The string is the contract, so pin it.
    expect(MEASURER_SLOT).toBe(Symbol.for("@nejcm/dev-toolbar.measurer"));
    expect((globalThis as Slot)[MEASURER_SLOT]).toBeUndefined();
    expect(resolveMeasurer()).toBe(domMeasurer);
  });

  it("resolves per call, so a fake registered after this module loaded is still seen", () => {
    const fake = fakeMeasurer();
    expect(resolveMeasurer()).toBe(domMeasurer);
    registerMeasurer(fake);
    expect(resolveMeasurer()).toBe(fake);
    delete (globalThis as Slot)[MEASURER_SLOT];
    // Nothing cached the override.
    expect(resolveMeasurer()).toBe(domMeasurer);
  });

  it("collapses the bar on the registered measurer's widths, touching no DOM geometry", () => {
    // jsdom reports 0x0, so a run reading the real DOM couldn't collapse.
    const offsetWidth = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get");
    registerMeasurer(fakeMeasurer());

    renderBar();

    expect(visibleIds()).toEqual(["a"]);
    expect(overflowButton()).not.toBeNull();
    expect(offsetWidth).not.toHaveBeenCalled();
  });

  it("leaves the bar uncollapsed once the slot is empty again", () => {
    renderBar();
    expect(visibleIds()).toEqual(["a", "b", "c"]);
    expect(overflowButton()).toBeNull();
  });

  it("publishes the height variable from the registered measurer", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    registerMeasurer(fakeMeasurer());

    render(
      <DevToolbar extensions={[]}>
        <div />
      </DevToolbar>,
    );

    expect(document.documentElement.style.getPropertyValue("--dev-toolbar-height")).toBe("42px");
    expect(rect).not.toHaveBeenCalled();
  });

  it("re-reads the slot on every height delivery, not once per effect", () => {
    const deliveries = recordingObserve();
    registerMeasurer(fakeMeasurer({ height: () => 42, observe: deliveries.observe }));

    const view = render(
      <DevToolbar extensions={[]}>
        <div />
      </DevToolbar>,
    );
    expect(document.documentElement.style.getPropertyValue("--dev-toolbar-height")).toBe("42px");

    // Only the slot changes, so the mount-time callback answers, and must resolve the slot fresh.
    registerMeasurer(fakeMeasurer({ height: () => 99, observe: deliveries.observe }));
    view.rerender(
      <DevToolbar extensions={[]}>
        <div />
      </DevToolbar>,
    );
    act(() => deliveries.notify());

    expect(document.documentElement.style.getPropertyValue("--dev-toolbar-height")).toBe("99px");
  });

  it("re-reads the slot on every bar delivery, so a replacement un-collapses the bar", () => {
    const deliveries = recordingObserve();
    registerMeasurer(fakeMeasurer({ observe: deliveries.observe }));

    renderBar();
    expect(visibleIds()).toEqual(["a"]);

    // Only the bar callback takes a full reading, so a wider measurer brings b and c back through
    // it.
    registerMeasurer(fakeMeasurer({ barWidth: () => 300, observe: deliveries.observe }));
    act(() => deliveries.notify());

    expect(visibleIds()).toEqual(["a", "b", "c"]);
    expect(overflowButton()).toBeNull();
  });
});
