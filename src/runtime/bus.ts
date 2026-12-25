/**
 * A tiny typed event bus. Not a singleton: create one per toolbar or extension, or state leaks
 * between SSR requests, toolbars and tests.
 */

/** One delivery. `K` carries the event name as a literal. */
export interface BusEvent<T = unknown, K extends string = string> {
  type: K;
  payload: T;
  /** `options.now()` at emit time. Defaults to `performance.now()`. */
  at: number;
}

export type BusHandler<T = unknown> = (payload: T, event: BusEvent<T>) => void;

/**
 * The declared event names, without the index signature that `Record<string, unknown>` forces.
 * Falls back to `string` when none are declared.
 */
type DeclaredEventName<Events> = keyof {
  [K in keyof Events as string extends K ? never : number extends K ? never : K]: 0;
} &
  string;

export type BusEventName<Events> = [DeclaredEventName<Events>] extends [never]
  ? keyof Events & string
  : DeclaredEventName<Events>;

/**
 * Every delivery a bus over `Events` can make, discriminated on `type`.
 *
 * Covers only declared names: `emit("not-declared", …)` still compiles, so don't `assertNever` on
 * `event.type`.
 */
export type AnyBusEvent<Events extends Record<string, unknown>> = {
  [K in BusEventName<Events>]: BusEvent<Events[K], K>;
}[BusEventName<Events>];

/** An `onAny` subscriber. `payload` is not correlated with the name: narrow `event` instead. */
export type AnyBusHandler<Events extends Record<string, unknown>> = (
  payload: Events[BusEventName<Events>],
  event: AnyBusEvent<Events>,
) => void;

export interface BusSubscribeOptions {
  /** Unsubscribes when the signal aborts, so a collector rarely needs to keep the returned function. */
  signal?: AbortSignal;
}

/**
 * The publish and subscribe half of `EventBus`. Take this in an option, so an app's own emitter or
 * `createMockBus()` fits too.
 */
export interface BusLike<Events extends Record<string, unknown>> {
  emit<K extends keyof Events & string>(type: K, payload: Events[K]): BusEvent<Events[K], K>;
  on<K extends keyof Events & string>(
    type: K,
    handler: BusHandler<Events[K]>,
    options?: BusSubscribeOptions,
  ): () => void;
}

export interface EventBus<Events extends Record<string, unknown>> extends BusLike<Events> {
  once<K extends keyof Events & string>(
    type: K,
    handler: BusHandler<Events[K]>,
    options?: BusSubscribeOptions,
  ): () => void;
  onAny(handler: AnyBusHandler<Events>, options?: BusSubscribeOptions): () => void;
  /** Live subscribers, optionally for one type. `onAny` counts toward the total. */
  listenerCount(type?: keyof Events & string): number;
  /** Drops every subscriber, and the `abort` listeners of signal-bound ones. */
  clear(): void;
}

export interface CreateEventBusOptions {
  /** Clock for `event.at`. Default `performance.now()`, falling back to `Date.now()`. */
  now?: () => number;
  /**
   * Called when a handler throws; the remaining handlers still run.
   *
   * Keep it total: if `onError` itself throws, the error leaves `emit()` and skips the remaining
   * handlers.
   */
  onError?: (error: unknown, event: BusEvent) => void;
}

const defaultNow = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

export function createEventBus<Events extends Record<string, unknown> = Record<string, unknown>>(
  options: CreateEventBusOptions = {},
): EventBus<Events> {
  const { now = defaultNow } = options;
  const onError =
    options.onError ??
    ((error: unknown, event: BusEvent) => {
      console.error(`[dev-toolbar/runtime] a "${event.type}" handler threw.`, error);
    });

  const handlers = new Map<string, Set<BusHandler<never>>>();
  const anyHandlers = new Set<BusHandler<never>>();

  // Copied: a handler may unsubscribe itself or another mid-dispatch.
  const dispatch = <T>(set: Set<BusHandler<never>> | undefined, payload: T, event: BusEvent<T>) => {
    if (!set || set.size === 0) return;
    if (set.size === 1) {
      const [handler] = set;
      try {
        (handler as unknown as BusHandler<T>)(payload, event);
      } catch (error) {
        onError(error, event as BusEvent);
      }
      return;
    }
    for (const handler of Array.from(set)) {
      try {
        (handler as unknown as BusHandler<T>)(payload, event);
      } catch (error) {
        onError(error, event as BusEvent);
      }
    }
  };

  /** Run by `clear()`: emptying the handler sets alone would leave `abort` listeners attached. */
  const teardowns = new Set<() => void>();

  const bind = (unsubscribe: () => void, signal?: AbortSignal) => {
    // One wrapper for all three exits — manual unsubscribe, abort, `clear()` —
    // so each removes the other two's hold. Idempotent.
    const off = () => {
      teardowns.delete(off);
      signal?.removeEventListener("abort", off);
      unsubscribe();
    };
    teardowns.add(off);
    signal?.addEventListener("abort", off, { once: true });
    return off;
  };

  const on = <K extends keyof Events & string>(
    type: K,
    handler: BusHandler<Events[K]>,
    subscribeOptions?: BusSubscribeOptions,
  ) => {
    if (subscribeOptions?.signal?.aborted) return () => {};
    const set = handlers.get(type) ?? new Set<BusHandler<never>>();
    handlers.set(type, set);
    set.add(handler as unknown as BusHandler<never>);
    // Without the latch a second unsubscribe could evict later subscribers from a reused set.
    let live = true;
    return bind(() => {
      if (!live) return;
      live = false;
      set.delete(handler as unknown as BusHandler<never>);
      if (set.size === 0 && handlers.get(type) === set) handlers.delete(type);
    }, subscribeOptions?.signal);
  };

  return {
    emit<K extends keyof Events & string>(type: K, payload: Events[K]) {
      const event: BusEvent<Events[K], K> = { type, payload, at: now() };
      dispatch(handlers.get(type), payload, event);
      dispatch(anyHandlers, payload, event);
      return event;
    },
    on,
    once(type, handler, subscribeOptions) {
      // Latched apart from `off`: a nested emit can reach this wrapper again
      // through the outer dispatch's copy of the set.
      let fired = false;
      const off = on(
        type,
        (payload, event) => {
          if (fired) return;
          fired = true;
          off();
          handler(payload, event);
        },
        subscribeOptions,
      );
      return off;
    },
    onAny(handler, subscribeOptions) {
      if (subscribeOptions?.signal?.aborted) return () => {};
      anyHandlers.add(handler as unknown as BusHandler<never>);
      let live = true;
      return bind(() => {
        if (!live) return;
        live = false;
        anyHandlers.delete(handler as unknown as BusHandler<never>);
      }, subscribeOptions?.signal);
    },
    listenerCount(type) {
      if (type === undefined) {
        let total = anyHandlers.size;
        for (const set of handlers.values()) total += set.size;
        return total;
      }
      return handlers.get(type)?.size ?? 0;
    },
    clear() {
      // Copied: each teardown removes itself from the set.
      for (const off of Array.from(teardowns)) off();
      teardowns.clear();
      handlers.clear();
      anyHandlers.clear();
    },
  };
}

/**
 * Shared event names. Optional, but `/ext/metrics` reads `network-start` and `network-end`, so an
 * app can instrument its own HTTP client instead of being monkey-patched.
 */
export interface ToolbarEventMap extends Record<string, unknown> {
  navigation: { route: string };
  interaction: { name: string; duration: number };
  "long-task": { duration: number };
  "network-start": {
    requestId: string;
    method: string;
    url: string;
    category?: "api" | "sync" | "asset" | "analytics";
  };
  "network-end": {
    requestId: string;
    status?: number;
    ok: boolean;
    /** Milliseconds. */
    duration: number;
    bytes?: number;
    cached?: boolean;
    error?: string;
    aborted?: boolean;
  };
  "react-commit": { duration: number };
  "flag-changed": { key: string };
  /**
   * One hydrated root or Suspense boundary finished. Emit one per boundary: under streaming SSR
   * there is no single "done" moment.
   */
  hydration: {
    /** Milliseconds, e.g. from a `performance.measure`. */
    duration: number;
    /** Which root or boundary. Omit for a single-root app. */
    boundary?: string;
  };
  /** `onRecoverableError` from `hydrateRoot`. */
  "hydration-error": { message: string; boundary?: string };
}

/** Convenience alias for a bus carrying the shared vocabulary. */
export type ToolbarBus = EventBus<ToolbarEventMap>;
