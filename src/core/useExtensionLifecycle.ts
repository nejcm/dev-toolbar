import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import type {
  AnyToolbarCommand,
  DevToolbarExtension,
  ExtensionRuntimeApi,
  ToolbarStorage,
} from "./contract";
import { createExtensionStorage } from "./storage";
import type { ToolbarStore } from "./store";

interface RunningExtension {
  controller: AbortController;
  dispose?: () => void;
  start: unknown;
}

export function useExtensionLifecycle(options: {
  enabled: boolean;
  extensions: readonly DevToolbarExtension[];
  activePanelId: string | null;
  store: ToolbarStore;
  rawStorage: ToolbarStorage;
  instanceId: string;
  visibleRef: RefObject<boolean>;
  subscribeVisibility(callback: (visible: boolean) => void): () => void;
  getCommands(): readonly AnyToolbarCommand[];
  runCommand: ExtensionRuntimeApi["runCommand"];
  invokeCommand: ExtensionRuntimeApi["invokeCommand"];
  getDiagnostics: ExtensionRuntimeApi["getDiagnostics"];
}): void {
  const {
    enabled,
    extensions,
    activePanelId,
    store,
    rawStorage,
    instanceId,
    visibleRef,
    subscribeVisibility,
    getCommands,
    runCommand,
    invokeCommand,
    getDiagnostics,
  } = options;

  // `activePanelId` is persisted, so a panel whose extension becomes hidden must close or it
  // reopens on reload. An absent id is left alone until its extension registers.
  useEffect(() => {
    if (!enabled) return;
    if (activePanelId === null) return;
    const match = extensions.find((extension) => extension.id === activePanelId);
    if (match?.hidden === true) store.closePanel(activePanelId);
  }, [activePanelId, enabled, extensions, store]);

  const runningRef = useRef(new Map<string, RunningExtension>());
  const identityWarnedRef = useRef(new Set<string>());
  useEffect(() => {
    const running = runningRef.current;

    if (!enabled) {
      for (const [id, entry] of Array.from(running)) stopExtension(id, entry);
      running.clear();
      return;
    }

    const present = new Set(
      extensions.filter((extension) => extension.hidden !== true).map((extension) => extension.id),
    );

    // Copied: the loop deletes from `running`.
    for (const [id, entry] of Array.from(running)) {
      if (present.has(id)) continue;
      stopExtension(id, entry);
      running.delete(id);
    }

    for (const extension of extensions) {
      if (extension.hidden === true || typeof extension.start !== "function") {
        continue;
      }
      const existing = running.get(extension.id);
      if (existing) {
        // A rebuilt extension silently loses its state. `{...ext, hidden}` keeps the same `start`,
        // so it does not warn.
        if (existing.start !== extension.start && !identityWarnedRef.current.has(extension.id)) {
          identityWarnedRef.current.add(extension.id);
          console.warn(
            `[dev-toolbar] extension "${extension.id}" was rebuilt after it started. ` +
              "Its start() lifecycle still belongs to the first object, so whatever " +
              "that object owns is unreachable from what the bar now renders. Build " +
              "extensions once, at module scope, not inside render.",
          );
        }
        continue;
      }
      const controller = new AbortController();
      const api: ExtensionRuntimeApi = {
        signal: controller.signal,
        isVisible: () => visibleRef.current,
        subscribeVisibility: (callback) => {
          // Abort must release this subscription, so a signal that is already aborted gets none.
          if (controller.signal.aborted) return () => {};

          const subscriber = (next: boolean) => {
            try {
              callback(next);
            } catch (error) {
              console.error(
                `[dev-toolbar] extension "${extension.id}" threw from its ` +
                  "subscribeVisibility() callback.",
                error,
              );
            }
          };
          const unsubscribeVisibility = subscribeVisibility(subscriber);

          // Also removes the abort listener, so nothing leaks whichever comes first.
          let released = false;
          const unsubscribe = () => {
            if (released) return;
            released = true;
            unsubscribeVisibility();
            controller.signal.removeEventListener("abort", unsubscribe);
          };
          controller.signal.addEventListener("abort", unsubscribe, { once: true });
          return unsubscribe;
        },
        storage: createExtensionStorage(rawStorage, instanceId, extension.id),
        getCommands: () => getCommands(),
        runCommand: (id: string, input?: unknown) => runCommand(id, input),
        invokeCommand: <Out>(id: string, input?: unknown) => invokeCommand<Out>(id, input),
        getDiagnostics: () => getDiagnostics(),
      };
      const entry: RunningExtension = { controller, start: extension.start };
      running.set(extension.id, entry);
      try {
        const dispose = extension.start(api);
        if (typeof dispose === "function") entry.dispose = dispose;
      } catch (error) {
        console.error(`[dev-toolbar] extension "${extension.id}" threw from start().`, error);
        // Stays in `running` so it is not restarted, but releases what it acquired.
        stopExtension(extension.id, entry);
      }
    }
  }, [
    enabled,
    extensions,
    getCommands,
    getDiagnostics,
    instanceId,
    invokeCommand,
    rawStorage,
    runCommand,
    subscribeVisibility,
    visibleRef,
  ]);

  useEffect(() => {
    const running = runningRef.current;
    return () => {
      for (const [id, entry] of Array.from(running)) stopExtension(id, entry);
      running.clear();
    };
  }, []);
}

function stopExtension(id: string, entry: RunningExtension): void {
  try {
    entry.controller.abort();
  } catch {
    /* ignore */
  }
  try {
    entry.dispose?.();
  } catch (error) {
    console.error(`[dev-toolbar] extension "${id}" threw from its start() cleanup.`, error);
  }
}
