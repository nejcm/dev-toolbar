/**
 * Stubs `window.location` for one call. jsdom's `location` isn't assignable, hence
 * `Object.defineProperty`.
 */
export function withLocation<T>(patch: Partial<Location>, fn: () => T): T {
  const original = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...original, ...patch },
  });
  try {
    return fn();
  } finally {
    Object.defineProperty(window, "location", { configurable: true, value: original });
  }
}

export interface HistoryUrlStub {
  location: { href: string; search: string; pathname: string; hash: string };
  state: { marker: "keep" };
  calls: unknown[][];
}

/**
 * Stubs `location` and `history` for one call, until async callbacks settle. The default
 * `replaceState` applies the next URL to the stub.
 */
export function withHistoryUrl<T>(
  href: string,
  fn: (stub: HistoryUrlStub) => T,
  options?: {
    history?: null;
    replaceState?: (...args: unknown[]) => void;
  },
): T {
  const url = new URL(href);
  const location = {
    href: url.href,
    search: url.search,
    pathname: url.pathname,
    hash: url.hash,
  };
  const state = { marker: "keep" as const };
  const calls: unknown[][] = [];
  const history =
    options?.history === null
      ? undefined
      : {
          state,
          replaceState: (...args: unknown[]) => {
            calls.push(args);
            if (options?.replaceState) {
              options.replaceState(...args);
              return;
            }
            const updated = new URL(String(args[2]), url.origin);
            location.href = updated.href;
            location.search = updated.search;
            location.pathname = updated.pathname;
            location.hash = updated.hash;
          },
        };
  const originalLocation = window.location;
  const originalHistory = window.history;
  Object.defineProperty(window, "location", { configurable: true, value: location });
  Object.defineProperty(window, "history", { configurable: true, value: history });
  const restore = () => {
    Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    Object.defineProperty(window, "history", { configurable: true, value: originalHistory });
  };
  try {
    const result = fn({ location, state, calls });
    if (result instanceof Promise) return result.finally(restore) as T;
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}
