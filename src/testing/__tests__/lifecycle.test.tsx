/**
 * `cleanup()` unmounts the tree without calling the handle's `unmount`, so the layout teardown is
 * an effect cleanup inside that tree.
 */
import { useEffect, useLayoutEffect } from "react";
import { act, cleanup } from "@testing-library/react";
import { StrictMode, Suspense } from "react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  cleanupToolbar,
  installToolbarLayout,
  makeExtension,
  mountToolbar,
  renderWithToolbar,
} from "@nejcm/dev-toolbar/testing";

const MEASURER_SLOT = Symbol.for("@nejcm/dev-toolbar.measurer");
type Slot = { [MEASURER_SLOT]?: { barWidth(bar: HTMLElement): number } };

const isPristine = () => !(MEASURER_SLOT in globalThis) && !("ResizeObserver" in globalThis);

const bar = () => {
  const element = document.createElement("div");
  element.dataset["dtbPart"] = "bar";
  return element;
};

/** Through the measurer: `offsetWidth` is jsdom's zero whether an install is live or not. */
const measuredBarWidth = () => (globalThis as Slot)[MEASURER_SLOT]?.barWidth(bar());

/**
 * `new ResizeObserver()` in a mount effect is ordinary code, so the fake must exist for every pass.
 */
function Measurer({ into }: { into: string[] }): null {
  useEffect(() => {
    into.push(typeof ResizeObserver);
    const observer = new ResizeObserver(() => {});
    observer.observe(document.body);
    return () => observer.disconnect();
  }, [into]);
  return null;
}

function LayoutMeasurer({ into }: { into: string[] }): null {
  useLayoutEffect(() => {
    into.push(typeof ResizeObserver);
    const observer = new ResizeObserver(() => {});
    return () => observer.disconnect();
  }, [into]);
  return null;
}

function Gate({ pending }: { pending: Promise<void> | null }): null {
  if (pending) throw pending;
  return null;
}

function SuspenseWrapper({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}>{children}</Suspense>;
}

function Throws(): null {
  throw new Error("render blew up");
}

function Tracker({ id, into }: { id: string; into: string[] }): null {
  useEffect(() => {
    return () => {
      into.push(id);
    };
  }, [id, into]);
  return null;
}

/** React re-throws a failing effect cleanup out of `unmount()`. */
function Boom({ message }: { message: string }): null {
  useEffect(() => {
    return () => {
      throw new Error(message);
    };
  }, [message]);
  return null;
}

describe("Testing Library cleanup()", () => {
  it("restores the fake layout, even though nothing called unmount()", () => {
    expect(isPristine()).toBe(true);
    mountToolbar(null, { layout: { barWidth: 640 } });
    expect(measuredBarWidth()).toBe(640);

    cleanup();

    expect(measuredBarWidth()).toBeUndefined();
    expect(isPristine()).toBe(true);
  });

  it("survives StrictMode's double-invoked effects", () => {
    const seen: string[] = [];
    const mounted = mountToolbar(<Measurer into={seen} />, {
      extensions: [makeExtension({ id: "a" }), makeExtension({ id: "b" })],
      layout: { barWidth: 640, itemWidth: 200 },
      renderOptions: { wrapper: StrictMode },
    });

    // StrictMode runs every cleanup in tree order, then every re-mount, so the second pass must
    // still see the fake.
    expect(seen).toEqual(["function", "function"]);

    // The owner effect ran mount → cleanup → mount, so a cleanup-only owner would have unregistered
    // the fake.
    expect(measuredBarWidth()).toBe(640);
    expect(mounted.toolbar.bar()).not.toBeNull();

    expect(mounted.toolbar.overflowedIds()).toEqual([]);
    mounted.toolbar.resize(300);
    expect(mounted.toolbar.overflowedIds()).toContain("b");

    cleanup();
    expect(isPristine()).toBe(true);
  });

  it("keeps the fake installed for a consumer layout effect on StrictMode's second pass", () => {
    const seen: string[] = [];
    mountToolbar(<LayoutMeasurer into={seen} />, {
      layout: true,
      renderOptions: { wrapper: StrictMode },
    });

    expect(seen).toEqual(["function", "function"]);

    cleanup();
    expect(isPristine()).toBe(true);
  });

  it("keeps the collapse resizable after a Suspense boundary hides and reveals the toolbar", async () => {
    const mounted = mountToolbar(<Gate pending={null} />, {
      extensions: [makeExtension({ id: "a" }), makeExtension({ id: "b" })],
      layout: { barWidth: 640, itemWidth: 200 },
      renderOptions: { wrapper: SuspenseWrapper },
    });
    let resolve = () => {};
    const pending = new Promise<void>((done) => {
      resolve = done;
    });

    mounted.rerender(<Gate pending={pending} />);
    await act(async () => {
      mounted.rerender(<Gate pending={null} />);
      resolve();
      await pending;
    });

    mounted.toolbar.resize(300);
    expect(mounted.toolbar.overflowedIds()).toContain("b");
  });

  it("restores the fake layout when the first render throws", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => renderWithToolbar(<Throws />, { layout: true })).toThrow("render blew up");
      expect(isPristine()).toBe(true);
    } finally {
      cleanup();
      spy.mockRestore();
    }
  });
});

describe("mountToolbar / cleanupToolbar", () => {
  it("unmounts what it mounted, newest first", () => {
    const order: string[] = [];
    mountToolbar(<Tracker id="first" into={order} />);
    mountToolbar(<Tracker id="second" into={order} />);
    mountToolbar(<Tracker id="third" into={order} />);

    cleanupToolbar();

    expect(order).toEqual(["third", "second", "first"]);
    expect(document.querySelector('[data-dtb-part="root"]')).toBeNull();
  });

  it("does not unmount a mount the test already unmounted itself", () => {
    const order: string[] = [];
    const first = mountToolbar(<Tracker id="first" into={order} />);
    mountToolbar(<Tracker id="second" into={order} />);

    first.unmount();
    first.unmount();
    expect(order).toEqual(["first"]);

    cleanupToolbar();
    expect(order).toEqual(["first", "second"]);
  });

  it("restores a bare installToolbarLayout() whose restore() was missed", () => {
    installToolbarLayout({ barWidth: 480 });
    installToolbarLayout({ barWidth: 481 });
    expect(measuredBarWidth()).toBe(481);

    cleanupToolbar();

    expect(isPristine()).toBe(true);
    cleanupToolbar();
    expect(isPristine()).toBe(true);
  });
});

/**
 * Regression: a throwing `unmount()` aborted the loop, and the entries after it were unreachable.
 */
describe("cleanupToolbar() when an unmount throws", () => {
  it("unmounts the rest, restores the layout, and re-throws the failure", () => {
    const order: string[] = [];
    mountToolbar(<Tracker id="first" into={order} />);
    mountToolbar(<Boom message="second blew up" />);
    mountToolbar(<Tracker id="third" into={order} />);
    installToolbarLayout({ barWidth: 321 });
    expect(measuredBarWidth()).toBe(321);

    expect(() => cleanupToolbar()).toThrow("second blew up");

    // Already untracked, so nothing else could have unmounted "first".
    expect(order).toEqual(["third", "first"]);
    expect(isPristine()).toBe(true);
  });

  it("does not retry the mount whose unmount threw", () => {
    mountToolbar(<Boom message="blew up once" />);

    expect(() => cleanupToolbar()).toThrow("blew up once");
    // Marked done before `unmount()`: retrying over a half-torn-down root is worse than dropping
    // it.
    expect(() => cleanupToolbar()).not.toThrow();
  });

  it("reports every failure as an AggregateError when more than one throws", () => {
    const order: string[] = [];
    mountToolbar(<Tracker id="first" into={order} />);
    mountToolbar(<Boom message="older blew up" />);
    mountToolbar(<Boom message="newer blew up" />);
    let caught: unknown;

    try {
      cleanupToolbar();
    } catch (error) {
      caught = error;
    }

    // Newest first. These are independent trees, so re-throwing only the first would hide the rest.
    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors.map((error: Error) => error.message)).toEqual([
      "newer blew up",
      "older blew up",
    ]);
    expect(order).toEqual(["first"]);
    expect(isPristine()).toBe(true);
  });
});
