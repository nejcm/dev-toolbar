/**
 * A store that publishes at most once per interval: the first write after idle at once, the last
 * write of a burst always.
 */

export type Unsubscribe = () => void;

export interface ThrottledStore<T> {
  /** Stable between notifications. Safe as a `useSyncExternalStore` snapshot. */
  getSnapshot(): T;
  /** After `destroy()`, a no-op returning a no-op unsubscribe. */
  subscribe(listener: () => void): Unsubscribe;
  /** The most recent write, published or not. For tests and diagnostics. */
  peek(): T;
  set(next: T): void;
  update(next: (previous: T) => T): void;
  /** Publishes any pending write immediately and cancels the trailing timer. */
  flush(): void;
  /**
   * Cancels the timer and drops every listener. Idempotent and permanent.
   *
   * A pending write is discarded unless `flush: true`, because publishing during teardown can
   * re-enter a caller that is itself unwinding.
   */
  destroy(destroyOptions?: { flush?: boolean }): void;
  /** Notifications emitted so far. The coalescing assertion in the tests. */
  readonly published: number;
}

export interface CreateThrottledStoreOptions<T> {
  /** Minimum milliseconds between notifications. Default `250` (4 Hz). */
  intervalMs?: number;
  /** Clock. Default `performance.now()`, falling back to `Date.now()`. */
  now?: () => number;
  /** Timer, returning its own cancel function. Injectable for tests or `requestIdleCallback`. */
  schedule?: (callback: () => void, delayMs: number) => () => void;
  /** Skip the notification when the published value did not change. `Object.is` by default. */
  equals?: (a: T, b: T) => boolean;
  /**
   * Called when a listener throws; the remaining listeners still run. If `onError` itself throws,
   * the error reaches the caller.
   */
  onError?: (error: unknown, value: T) => void;
}

const defaultNow = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

const defaultSchedule = (callback: () => void, delayMs: number) => {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
};

export function createThrottledStore<T>(
  initial: T,
  options: CreateThrottledStoreOptions<T> = {},
): ThrottledStore<T> {
  const {
    intervalMs = 250,
    now = defaultNow,
    schedule = defaultSchedule,
    equals = Object.is,
    onError = (error: unknown, _value: T) => {
      console.error("[dev-toolbar/runtime] a store listener threw.", error);
    },
  } = options;

  let published = initial;
  let pending = initial;
  let lastPublishedAt = Number.NEGATIVE_INFINITY;
  let cancelTimer: (() => void) | null = null;
  let destroyed = false;
  let publishCount = 0;

  const listeners = new Set<() => void>();

  const emit = () => {
    // Captured once: a re-entrant `set()` could advance `published` before a later listener throws.
    const value = published;
    // Copied: a listener may unsubscribe itself while being notified.
    for (const listener of Array.from(listeners)) {
      try {
        listener();
      } catch (error) {
        onError(error, value);
      }
    }
  };

  const publish = () => {
    if (cancelTimer) {
      cancelTimer();
      cancelTimer = null;
    }
    lastPublishedAt = now();
    if (equals(published, pending)) return;
    published = pending;
    publishCount += 1;
    emit();
  };

  const write = (next: T) => {
    if (destroyed) return;
    pending = next;
    if (cancelTimer) return;
    const elapsed = now() - lastPublishedAt;
    if (elapsed >= intervalMs) {
      publish();
      return;
    }
    cancelTimer = schedule(
      () => {
        cancelTimer = null;
        publish();
      },
      Math.max(0, intervalMs - elapsed),
    );
  };

  return {
    getSnapshot: () => published,
    peek: () => pending,
    subscribe(listener) {
      if (destroyed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: write,
    update(next) {
      write(next(pending));
    },
    flush() {
      if (destroyed) return;
      publish();
    },
    destroy(destroyOptions) {
      // A second destroy({ flush: true }) must not publish with no listener left.
      if (!destroyed && destroyOptions?.flush === true) publish();
      destroyed = true;
      if (cancelTimer) {
        cancelTimer();
        cancelTimer = null;
      }
      listeners.clear();
    },
    get published() {
      return publishCount;
    },
  };
}
