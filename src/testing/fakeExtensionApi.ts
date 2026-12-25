/**
 * The `ExtensionRuntimeApi` core hands to `start()`, for driving a runtime without mounting a
 * toolbar. Defaults: visible, no commands or diagnostics, and fresh in-memory storage. Overrides
 * merge over them.
 */
import { createMemoryStorage } from "@nejcm/dev-toolbar";
import type { ExtensionRuntimeApi } from "../core/contract";

export interface FakeExtensionApiOptions extends Partial<ExtensionRuntimeApi> {
  /** Initial visibility. Default `true`. Ignored when `isVisible` is supplied. */
  visible?: boolean;
}

export interface FakeExtensionApi {
  /** Pass this to `start()`. */
  api: ExtensionRuntimeApi;
  /**
   * Flips visibility. Delivery is synchronous and never coalesced, unlike core's: a runtime must
   * not depend on either timing.
   */
  setVisible(visible: boolean): void;
  /**
   * Aborts the internal controller, as core does on unregister or unmount. A `signal` override is
   * not aborted.
   */
  abort(): void;
  /** The controller behind `api.signal`, for a test that needs `reason`. */
  controller: AbortController;
}

export function fakeExtensionApi(options: FakeExtensionApiOptions = {}): FakeExtensionApi {
  const { visible = true, ...overrides } = options;

  const controller = new AbortController();
  const listeners = new Set<(next: boolean) => void>();
  let current = visible;

  const api: ExtensionRuntimeApi = {
    signal: controller.signal,
    isVisible: () => current,
    subscribeVisibility(callback) {
      if (controller.signal.aborted) return () => {};
      // A wrapper per call, so subscribing a callback twice makes two subscriptions, as in core.
      const listener = (next: boolean) => callback(next);
      const unsubscribe = () => {
        listeners.delete(listener);
        controller.signal.removeEventListener("abort", unsubscribe);
      };
      listeners.add(listener);
      controller.signal.addEventListener("abort", unsubscribe, { once: true });
      return unsubscribe;
    },
    storage: createMemoryStorage(),
    getCommands: () => [],
    getDiagnostics: () => [],
    runCommand: async () => false,
    invokeCommand: async () => ({ ok: false, reason: "unknown-command" }) as const,
    // Last, so an explicit override wins. Override both `isVisible` and `subscribeVisibility`, or
    // neither.
    ...overrides,
  };

  return {
    api,
    setVisible(next) {
      if (next === current) return;
      current = next;
      // A copy, so a subscriber added during delivery does not hear this one.
      for (const listener of Array.from(listeners)) {
        try {
          listener(next);
        } catch (error) {
          console.error("[dev-toolbar/testing] a subscribeVisibility() callback threw.", error);
        }
      }
    },
    abort() {
      controller.abort();
    },
    controller,
  };
}
