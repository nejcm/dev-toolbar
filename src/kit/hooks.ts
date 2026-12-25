/**
 * Keep this module stateless and free of `[dev-toolbar/ext/…]` markers: every extension shares it
 * (boundary.test.ts).
 */
import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import type { ThrottledStore } from "../runtime";
import type { Source } from "./source";

// `useLayoutEffect` warns during SSR in React 18; there is nothing to assign on a server anyway.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Reads a live extension snapshot and optionally injects its stylesheet. `getSnapshot` also serves
 * as the server snapshot, so it must not throw.
 */
export function useExtensionSurface<T>(
  store: Pick<ThrottledStore<T>, "subscribe" | "getSnapshot">,
  inject: boolean,
  ensureStyles: (doc?: Document, nonce?: string) => unknown,
  nonce?: string,
): T {
  useEffect(() => {
    if (inject) ensureStyles(undefined, nonce);
    // First-writer-wins: a nonce arriving after injection never reaches the sheet.
  }, [inject, ensureStyles, nonce]);

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * Assigns a React-owned value into a module-scope `Source`, so subscribers see it in the same
 * commit. Not cleared on unmount: a reset would read as "absent" between StrictMode's double mount.
 */
export function useSource<T>(source: Pick<Source<T>, "set">, value: T): void {
  useIsomorphicLayoutEffect(() => {
    source.set(value);
  }, [source, value]);
}
