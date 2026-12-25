/**
 * The module caches its import at module scope, so each test needs a fresh copy. The Jest fallback
 * can't run here: `module` doesn't exist in ESM.
 */
import { act as realAct, render as realRender } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactTestingLibrary } from "../reactTestingLibrary";

const freshReactTestingLibraryModule = async () => {
  vi.resetModules();
  return import("../reactTestingLibrary");
};

afterEach(() => {
  // `doUnmock`, the non-hoisted form, pairs with `doMock` below.
  vi.doUnmock("@testing-library/react");
  vi.resetModules();
});

describe("testingLibraryReady", () => {
  it("resolves once the dynamic import of @testing-library/react settles", async () => {
    const mod = await freshReactTestingLibraryModule();

    await expect(mod.testingLibraryReady).resolves.toBeUndefined();

    // Resolving it populates the cache.
    const lib = mod.requireTestingLibrary();
    expect(typeof lib.render).toBe("function");
    expect(typeof lib.act).toBe("function");
  });
});

describe("setTestingLibrary", () => {
  it("makes requireTestingLibrary() return the supplied implementation immediately", async () => {
    const mod = await freshReactTestingLibraryModule();

    const act = vi.fn((callback: () => void): void => {
      callback();
    });
    const fake: ReactTestingLibrary = { act, render: vi.fn(realRender) };

    mod.setTestingLibrary(fake);

    // setTestingLibrary wins synchronously, settled or not.
    expect(mod.requireTestingLibrary()).toBe(fake);
  });

  it("is what subsequent renderWithToolbar() calls use", async () => {
    vi.resetModules();
    const rtlMod = await import("../reactTestingLibrary");

    const fakeRender = vi.fn(realRender);
    const fakeAct = vi.fn((callback: () => void): void => {
      realAct(callback);
    });
    rtlMod.setTestingLibrary({ act: fakeAct, render: fakeRender });

    // Resolves against the reset registry, so it gets this exact instance, and a second copy of
    // core.
    const { renderWithToolbar } = await import("../renderWithToolbar");
    const { toolbar, unmount } = renderWithToolbar(null);

    expect(fakeRender).toHaveBeenCalledTimes(1);

    // Every mutator runs through act(), so this proves the injected one is used.
    toolbar.toggleVisible();
    expect(fakeAct).toHaveBeenCalled();

    unmount();
  });
});

describe("requireTestingLibrary", () => {
  it("throws a message naming every remedy when RTL is absent and nothing was injected", async () => {
    vi.resetModules();
    vi.doMock("@testing-library/react", () =>
      Promise.reject(new Error("Cannot find module '@testing-library/react'")),
    );

    const mod = await import("../reactTestingLibrary");
    // The eager import's rejection is swallowed; this waits for it to settle.
    await mod.testingLibraryReady;

    expect(() => mod.requireTestingLibrary()).toThrow(
      /needs @testing-library\/react.*npm install --save-dev @testing-library\/react.*setTestingLibrary\(require\('@testing-library\/react'\)\).*setTestingLibrary\(await import\('@testing-library\/react'\)\).*setupFilesAfterEnv.*Underlying error:/s,
    );
  });
});
