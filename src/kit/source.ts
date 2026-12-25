/**
 * Live input, so an extension built at module scope can follow state that notifies. A Zustand or
 * Redux store works as-is.
 */

/** A value that can be read now and reports when it changes. */
export interface Readable<T> {
  read(): T;
  /** Notify on change. Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}

/** The shape a Zustand or Redux store already has. */
export interface ReadableStore<T> {
  getState(): T;
  subscribe(listener: () => void): () => void;
}

/** A `Readable` that can also be assigned, from a React effect or anywhere else. */
export interface Source<T> extends Readable<T> {
  set(next: T): void;
}

/**
 * The value itself, a getter (re-read on a timer), or something subscribable (re-read on notify).
 * Unsafe where `T` itself can carry `subscribe` next to `read` or `getState`.
 */
export type Input<T> = T | (() => T) | Readable<T> | ReadableStore<T>;

type Shape = Partial<Record<"read" | "getState" | "subscribe", unknown>>;

/** True for a `Readable` or a `{ getState, subscribe }` store, including a function carrying both. */
export function isReadable<T>(input: Input<T>): input is Readable<T> | ReadableStore<T> {
  if (input === null || (typeof input !== "object" && typeof input !== "function")) return false;
  const shape = input as Shape;
  return (
    typeof shape.subscribe === "function" &&
    (typeof shape.read === "function" || typeof shape.getState === "function")
  );
}

export function readInput<T>(input: Input<T>): T {
  if (isReadable(input)) {
    return "read" in input && typeof input.read === "function"
      ? input.read()
      : (input as ReadableStore<T>).getState();
  }
  return typeof input === "function" ? (input as () => T)() : input;
}

/** A writable `Readable`. `set()` notifies only when the value changed by `Object.is`. */
export function createSource<T>(initial: T): Source<T> {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (Object.is(next, current)) return;
      current = next;
      // Snapshot first: a listener that unsubscribes mid-notify must not skip its neighbour.
      for (const listener of Array.from(listeners)) listener();
    },
  };
}

/**
 * One `Readable` over several. `compute` runs on every `read()` and is not memoised. A throwing
 * `subscribe` unwinds the inputs already subscribed; teardown stops every input, then rethrows the
 * first error.
 */
export function derive<T>(
  inputs: readonly (Readable<unknown> | ReadableStore<unknown>)[],
  compute: () => T,
): Readable<T> {
  return {
    read: compute,
    subscribe(listener) {
      const stops: (() => void)[] = [];
      const stopEach = (): unknown[] => {
        const errors: unknown[] = [];
        for (const stop of stops.splice(0)) {
          try {
            stop();
          } catch (error) {
            errors.push(error);
          }
        }
        return errors;
      };
      try {
        for (const input of inputs) stops.push(input.subscribe(listener));
      } catch (error) {
        stopEach();
        throw error;
      }
      return () => {
        const errors = stopEach();
        if (errors.length > 0) throw errors[0];
      };
    },
  };
}
