// @vitest-environment node
/**
 * The `node` environment is load-bearing: with no `window` or `document`, unguarded access is a
 * `ReferenceError`.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DevToolbar } from "../DevToolbar";
import { DevToolbarInset } from "../DevToolbarInset";
import type { DevToolbarExtension, ExtensionRuntimeApi } from "../contract";

/** Read before the line below replaces it. */
const shimmedLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")?.value;

/** Node's own `localStorage` is a lazy getter that prints a warning on first read. */
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: undefined });

it("really is running without a DOM", () => {
  // Under jsdom every assertion below would pass while proving nothing.
  expect(typeof window).toBe("undefined");
  expect(typeof document).toBe("undefined");
  expect(typeof ResizeObserver).toBe("undefined");
  // The setup must not have installed its shim either.
  expect(shimmedLocalStorage).toBeUndefined();
  expect(typeof localStorage).toBe("undefined");
});

describe("server render", () => {
  const spied = (): { extension: DevToolbarExtension; start: ReturnType<typeof vi.fn> } => {
    const start = vi.fn((_api: ExtensionRuntimeApi) => () => {});
    return {
      start,
      extension: {
        id: "ssr",
        label: "SSR",
        start,
        compact: () => <span data-testid="compact">chip</span>,
        overlay: () => <span data-testid="overlay">overlay</span>,
        panel: () => <span data-testid="panel">panel</span>,
      },
    };
  };

  it("emits children only — no toolbar markup of any kind", () => {
    const { extension } = spied();
    const html = renderToString(
      <DevToolbar extensions={[extension]}>
        <main id="app">app</main>
      </DevToolbar>,
    );

    expect(html).toBe('<main id="app">app</main>');
    // So a failure names what leaked.
    expect(html).not.toContain("data-dev-toolbar");
    expect(html).not.toContain("data-dtb-");
  });

  it("does not invoke start() or any slot on the server", () => {
    const { extension, start } = spied();
    const html = renderToString(
      <DevToolbar extensions={[extension]}>
        <main id="app">app</main>
      </DevToolbar>,
    );

    expect(start).not.toHaveBeenCalled();
    expect(html).not.toContain("compact");
    expect(html).not.toContain("overlay");
    expect(html).not.toContain("panel");
  });

  it("renders nothing for the toolbar even with enabled and defaultVisible set", () => {
    // The mount gate keeps the bar out, so the props that would show it must not.
    const html = renderToString(
      <DevToolbar enabled defaultVisible extensions={[]}>
        <main id="app">app</main>
      </DevToolbar>,
    );
    expect(html).toBe('<main id="app">app</main>');
  });

  it("holds DevToolbarInset at its documented defaults: bottom, zero padding", () => {
    const html = renderToString(
      <DevToolbar extensions={[]} defaultPosition="top">
        <DevToolbarInset>app</DevToolbarInset>
      </DevToolbar>,
    );

    // `defaultPosition` is ignored on the server, so the first client render agrees with this
    // string.
    expect(html).toContain('data-dtb-position="bottom"');
    expect(html).toMatch(/padding-bottom:\s*0px/);
    expect(html).not.toContain("--dev-toolbar-height");
  });

  it("survives a storage adapter that throws from every method", () => {
    // A consumer's adapter that throws must not take the server render down.
    const storage = {
      getItem: () => {
        throw new Error("no storage here");
      },
      setItem: () => {
        throw new Error("no storage here");
      },
      removeItem: () => {
        throw new Error("no storage here");
      },
    };

    const html = renderToString(
      <DevToolbar storage={storage} extensions={[]}>
        <main id="app">app</main>
      </DevToolbar>,
    );
    expect(html).toBe('<main id="app">app</main>');
  });
});
