import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { mountToolbar } from "../lifecycle";
import { makeCommand, makeExtension } from "../makeExtension";
import { renderWithToolbar } from "../renderWithToolbar";
import type { DevToolbarExtension } from "../../core/contract";

const mount = mountToolbar;

describe("renderWithToolbar handle", () => {
  it("act()-wraps runCommand, so a command that sets state needs no act() of its own", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    let bump: (() => void) | null = null;
    const Compact = () => {
      const [count, setCount] = useState(0);
      // Not during render: a render-time side effect is its own bug.
      useEffect(() => {
        bump = () => setCount((value) => value + 1);
      }, []);
      return <span data-dtb-part="count">{count}</span>;
    };

    const counter: DevToolbarExtension = {
      id: "counter",
      label: "Counter",
      compact: () => <Compact />,
      commands: [
        {
          id: "counter.bump",
          label: "Bump",
          // A later microtask, which a synchronous `act()` would fail to flush.
          run: async () => {
            await Promise.resolve();
            bump?.();
          },
        },
      ],
    };

    const { toolbar } = mount(null, { extensions: [counter] });
    expect(toolbar.part("count")?.textContent).toBe("0");

    // No `act()` on purpose: the handle owns that.
    expect(await toolbar.runCommand("counter.bump")).toBe(true);
    expect(toolbar.part("count")?.textContent).toBe("1");

    const warnings = error.mock.calls.filter((call) => String(call[0]).includes("not wrapped in"));
    expect(warnings).toEqual([]);
    error.mockRestore();
  });

  it("forwards input to invokeCommand and runCommand, and rejects with what run() threw", async () => {
    const boom = new Error("boom");
    const { toolbar } = mount(null, {
      extensions: [
        makeExtension({
          id: "calc",
          commands: [
            makeCommand({ id: "calc.double", run: (input: { n: number }) => input.n * 2 }),
            makeCommand({
              id: "calc.fail",
              run: () => {
                throw boom;
              },
            }),
          ],
        }),
      ],
    });

    await expect(toolbar.invokeCommand<number>("calc.double", { n: 21 })).resolves.toEqual({
      ok: true,
      result: 42,
    });
    await expect(toolbar.invokeCommand("calc.missing")).resolves.toEqual({
      ok: false,
      reason: "unknown-command",
    });
    await expect(toolbar.runCommand("calc.fail")).rejects.toBe(boom);
    await expect(toolbar.invokeCommand("calc.fail")).rejects.toBe(boom);
  });

  it("rerenders the consumer UI inside the same toolbar", () => {
    const { toolbar, rerender, container } = mount(<div data-dtb-part="consumer">first</div>, {
      extensions: [makeExtension({ id: "one", label: "One" })],
      layout: true,
    });

    expect(toolbar.root()).not.toBeNull();
    toolbar.setPosition("top");

    rerender(<div data-dtb-part="consumer">second</div>);

    // RTL's own `rerender` would have replaced the whole tree.
    expect(toolbar.root()).not.toBeNull();
    expect(container.querySelector('[data-dtb-part="consumer"]')?.textContent).toBe("second");
    expect(toolbar.item("one")).not.toBeNull();
    // The same instance, so its preferences survived.
    expect(toolbar.position()).toBe("top");
    expect(toolbar.height()).toBe("30px");

    // The mutators still reach the tree.
    toolbar.openPanel("one");
    expect(toolbar.activePanelId()).toBe("one");

    rerender();
    expect(toolbar.root()).not.toBeNull();
    expect(container.querySelector('[data-dtb-part="consumer"]')).toBeNull();
  });

  it("escapes an extension id rather than interpolating it into the selector", () => {
    const awkward = 'a"b';
    const backslash = String.raw`c\d`;

    // One of these extensions throws on purpose.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { toolbar } = mount(null, {
      extensions: [
        makeExtension({ id: awkward, label: "Quote", panel: "quoted panel", overlay: "over" }),
        makeExtension({ id: backslash, label: "Backslash" }),
        makeExtension({ id: 'broken"quote', label: "Broken", throwInCompact: true }),
      ],
    });

    expect(toolbar.item(awkward)?.textContent).toBe("Quote");
    expect(toolbar.item(backslash)?.textContent).toBe("Backslash");
    expect(toolbar.overlay(awkward)).not.toBeNull();
    expect(toolbar.errorChip('broken"quote')?.textContent).toBe("Broken: error");

    toolbar.openPanel(awkward);
    expect(toolbar.panel(awkward)?.textContent).toContain("quoted panel");

    // Not a match on the neighbour.
    expect(toolbar.item('a"z')).toBeNull();
    error.mockRestore();
  });

  it("escapes through its own fallback on a host without CSS.escape", () => {
    // `CSS.escape` is inherited, so `delete` would remove nothing: shadow it with `undefined`.
    const css = globalThis.CSS as unknown as { escape?: (value: string) => string };
    const own = Object.getOwnPropertyDescriptor(css, "escape");
    try {
      css.escape = undefined;
      expect(typeof globalThis.CSS.escape).toBe("undefined");

      const quote = 'a"b';
      const backslash = String.raw`c\d`;
      const newline = "e\nf";

      const { toolbar } = mount(null, {
        extensions: [
          makeExtension({ id: quote, label: "Quote" }),
          makeExtension({ id: backslash, label: "Backslash" }),
          // A raw newline needs the `\a ` hex form in a CSS string.
          makeExtension({ id: newline, label: "Newline" }),
        ],
      });

      expect(toolbar.item(quote)?.textContent).toBe("Quote");
      expect(toolbar.item(backslash)?.textContent).toBe("Backslash");
      expect(toolbar.item(newline)?.textContent).toBe("Newline");
      expect(toolbar.item('a"z')).toBeNull();
    } finally {
      if (own) Object.defineProperty(css, "escape", own);
      else delete css.escape;
    }
  });

  it("stops handing out the context once the tree is unmounted", () => {
    const { toolbar, unmount } = mount(null, {
      extensions: [makeExtension({ id: "one", label: "One" })],
    });
    expect(toolbar.context().visible).toBe(true);

    unmount();

    expect(() => toolbar.context()).toThrow(/is not mounted/);
    expect(toolbar.root()).toBeNull();
  });
});

describe("toolbar handle isolation", () => {
  it("scopes DOM queries and visibility to the mounted instance", () => {
    const first = renderWithToolbar(null, {
      instanceId: "first",
      extensions: [makeExtension({ id: "a", panel: true, overlay: true })],
      layout: true,
    });
    const second = renderWithToolbar(null, {
      instanceId: "second",
      extensions: [makeExtension({ id: "b", panel: true, overlay: true })],
      layout: true,
    });

    expect(first.toolbar.barIds()).toEqual(["a"]);
    expect(second.toolbar.barIds()).toEqual(["b"]);
    expect(first.toolbar.root()?.dataset["dtbInstance"]).toBe("first");
    expect(second.toolbar.root()?.dataset["dtbInstance"]).toBe("second");
    expect(second.toolbar.part("root")).toBe(second.toolbar.root());
    expect(second.toolbar.parts("root")).toEqual([second.toolbar.root()]);
    expect(second.toolbar.part("bar")).toBe(second.toolbar.bar());
    expect(second.toolbar.root()?.contains(second.toolbar.bar())).toBe(true);
    expect(second.toolbar.parts("item")).toEqual([second.toolbar.item("b")]);
    expect(first.toolbar.item("b")).toBeNull();
    expect(second.toolbar.item("a")).toBeNull();

    first.toolbar.openPanel("a");
    second.toolbar.openPanel("b");
    expect(first.toolbar.panel("a")).not.toBeNull();
    expect(second.toolbar.panel("b")).not.toBeNull();
    expect(first.toolbar.panel("b")).toBeNull();
    expect(second.toolbar.panel("a")).toBeNull();
    expect(first.toolbar.overlay("b")).toBeNull();
    expect(second.toolbar.overlay("a")).toBeNull();

    const secondRoot = second.toolbar.root();
    first.toolbar.setVisible(false);
    expect(first.toolbar.root()).toBeNull();
    expect(first.toolbar.part("bar")).toBeNull();
    expect(first.toolbar.parts("item")).toEqual([]);
    expect(first.toolbar.panel("a")).toBeNull();
    expect(first.toolbar.barIds()).toEqual([]);
    expect(first.toolbar.overflowedIds()).toEqual([]);
    expect(second.toolbar.root()).toBe(secondRoot);
    expect(second.toolbar.root()?.isConnected).toBe(true);
    expect(second.toolbar.visible()).toBe(true);
    expect(second.toolbar.barIds()).toEqual(["b"]);

    first.toolbar.setVisible(true);
    expect(first.toolbar.barIds()).toEqual(["a"]);
    first.unmount();
    expect(first.toolbar.root()).toBeNull();
    expect(second.toolbar.barIds()).toEqual(["b"]);
    second.unmount();
  });
});
