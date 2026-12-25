/**
 * The returned object must stay complete, or a widened `ExtensionRuntimeApi` becomes a type error
 * at every call site.
 */
import { describe, expect, it, vi } from "vitest";
import { fakeExtensionApi } from "../fakeExtensionApi";
import type { ExtensionRuntimeApi } from "../../core/contract";

describe("fakeExtensionApi", () => {
  it("returns every member of the contract, so no call site has to add one", () => {
    const { api } = fakeExtensionApi();
    expect(Object.keys(api).sort()).toEqual([
      "getCommands",
      "getDiagnostics",
      "invokeCommand",
      "isVisible",
      "runCommand",
      "signal",
      "storage",
      "subscribeVisibility",
    ]);
  });

  it("defaults to visible, empty and permissionless", async () => {
    const { api } = fakeExtensionApi();
    expect(api.isVisible()).toBe(true);
    expect(api.getCommands()).toEqual([]);
    expect(api.getDiagnostics()).toEqual([]);
    expect(api.signal.aborted).toBe(false);
    expect(await api.runCommand("anything")).toBe(false);
    expect(await api.invokeCommand("anything")).toEqual({
      ok: false,
      reason: "unknown-command",
    });
  });

  it("gives each call its own storage, so tests cannot leak into each other", () => {
    const first = fakeExtensionApi();
    first.api.storage.setItem("k", "1");
    expect(fakeExtensionApi().api.storage.getItem("k")).toBeNull();
  });

  it("drives visibility through both halves at once", () => {
    const { api, setVisible } = fakeExtensionApi();
    const seen = vi.fn();
    const release = api.subscribeVisibility(seen);

    setVisible(false);
    expect(api.isVisible()).toBe(false);
    expect(seen).toHaveBeenCalledWith(false);

    release();
    setVisible(true);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(api.isVisible()).toBe(true);
  });

  it("starts hidden when asked", () => {
    expect(fakeExtensionApi({ visible: false }).api.isVisible()).toBe(false);
  });

  it("aborts the signal and stops notifying, the way an unmount does", () => {
    const { api, setVisible, abort } = fakeExtensionApi();
    const seen = vi.fn();
    api.subscribeVisibility(seen);

    abort();
    expect(api.signal.aborted).toBe(true);

    // Or a test would pass against an extension that never unsubscribed.
    setVisible(false);
    expect(seen).not.toHaveBeenCalled();
    // The toolbar outlives an unregistered extension.
    expect(api.isVisible()).toBe(false);
  });

  it("releases subscriptions when the exposed controller aborts directly", () => {
    const { api, setVisible, controller } = fakeExtensionApi();
    const seen = vi.fn();
    api.subscribeVisibility(seen);

    controller.abort("reason");
    setVisible(false);

    expect(seen).not.toHaveBeenCalled();
  });

  it("keeps a callback subscribed twice as two subscriptions, as core does", () => {
    const { api, setVisible } = fakeExtensionApi();
    const seen = vi.fn();
    const first = api.subscribeVisibility(seen);
    api.subscribeVisibility(seen);

    setVisible(false);
    expect(seen).toHaveBeenCalledTimes(2);

    first();
    setVisible(true);
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it("logs a throwing callback under the testing marker", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { api, setVisible } = fakeExtensionApi();
      const error = new Error("boom");
      api.subscribeVisibility(() => {
        throw error;
      });

      setVisible(false);
      expect(spy).toHaveBeenCalledWith(
        "[dev-toolbar/testing] a subscribeVisibility() callback threw.",
        error,
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("takes an override for every member, `visible` aside", async () => {
    const command = { id: "a", label: "A", run: () => {} };
    const controller = new AbortController();
    const { api } = fakeExtensionApi({
      signal: controller.signal,
      getCommands: () => [command],
      runCommand: async () => true,
      // `invokeCommand<Out>` promises the caller's `Out`, which a fake that resolves a number can't
      // honour.
      invokeCommand: (async () => ({
        ok: true,
        result: 7,
      })) as ExtensionRuntimeApi["invokeCommand"],
      getDiagnostics: () => [{ id: "x", label: "X", status: "absent" as const }],
    });

    expect(api.getCommands()).toEqual([command]);
    expect(await api.runCommand("a")).toBe(true);
    expect(await api.invokeCommand("a")).toEqual({ ok: true, result: 7 });
    expect(api.getDiagnostics()).toHaveLength(1);
    controller.abort();
    expect(api.signal.aborted).toBe(true);
  });
});
