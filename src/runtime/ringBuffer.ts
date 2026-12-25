/**
 * Bounded ring buffers. Storage is allocated once, so a collector sampling at 60Hz gives the GC
 * nothing to walk.
 */

/**
 * Far past any sparkline, and under every engine's typed-array limit, so allocation never throws.
 */
const MAX_CAPACITY = 1 << 24;

/** Clamps a requested capacity to an integer from 1 to `MAX_CAPACITY`. */
export function clampCapacity(capacity: number): number {
  if (!Number.isFinite(capacity)) return capacity > 0 ? MAX_CAPACITY : 1;
  return Math.max(1, Math.min(MAX_CAPACITY, Math.floor(capacity) || 1));
}

export interface RingBuffer<T> {
  readonly capacity: number;
  /** Slots currently filled, `<= capacity`. */
  readonly size: number;
  /** Total pushes ever, including the ones that were overwritten. */
  readonly written: number;
  /** Overwrites the oldest slot once full. Allocates nothing. */
  push(value: T): void;
  /** `0` is the oldest retained item. */
  at(index: number): T | undefined;
  /** Newest item, or `undefined` when empty. */
  last(): T | undefined;
  /** Oldest to newest. Pass `into` to reuse an array instead of allocating. */
  toArray(into?: T[]): T[];
  /** The newest `count` items, oldest to newest. */
  latest(count: number, into?: T[]): T[];
  /** Oldest to newest, without materialising an array at all. */
  forEach(visit: (value: T, index: number) => void): void;
  clear(): void;
}

/** `capacity` is clamped by `clampCapacity`. */
export function createRingBuffer<T>(capacity: number): RingBuffer<T> {
  const slots = clampCapacity(capacity);
  // oxlint-disable-next-line unicorn/no-new-array -- fixed-capacity preallocation, not an element
  const store = new Array<T | undefined>(slots);
  let head = 0;
  let size = 0;
  let written = 0;

  const indexOf = (index: number) => (head - size + index + slots * 2) % slots;

  return {
    capacity: slots,
    get size() {
      return size;
    },
    get written() {
      return written;
    },
    push(value) {
      store[head] = value;
      head = (head + 1) % slots;
      if (size < slots) size += 1;
      written += 1;
    },
    at(index) {
      if (index < 0 || index >= size) return undefined;
      return store[indexOf(index)];
    },
    last() {
      if (size === 0) return undefined;
      return store[(head - 1 + slots) % slots];
    },
    toArray(into) {
      const target = into ?? [];
      target.length = size;
      for (let index = 0; index < size; index += 1) {
        target[index] = store[indexOf(index)] as T;
      }
      return target;
    },
    latest(count, into) {
      const take = Math.max(0, Math.min(size, Math.floor(count) || 0));
      const target = into ?? [];
      target.length = take;
      const offset = size - take;
      for (let index = 0; index < take; index += 1) {
        target[index] = store[indexOf(offset + index)] as T;
      }
      return target;
    },
    forEach(visit) {
      for (let index = 0; index < size; index += 1) {
        visit(store[indexOf(index)] as T, index);
      }
    },
    clear() {
      // Drop references so a ring of objects doesn't pin them; keep the array.
      for (let index = 0; index < slots; index += 1) store[index] = undefined;
      head = 0;
      size = 0;
      written = 0;
    },
  };
}

export interface NumericRingStats {
  min: number;
  max: number;
  mean: number;
  last: number;
  count: number;
}

/**
 * A {@link NumericRing} without `push` and `clear`, so `times` and `values` cannot get out of step.
 */
export interface NumericRingView {
  readonly capacity: number;
  readonly size: number;
  readonly written: number;
  at(index: number): number;
  last(): number;
  /**
   * Fills `into` oldest to newest and returns how many values were written. When `into` is shorter
   * than `size`, the newest are kept. Slots past the return value are left as the caller had them.
   */
  copyInto(into: Float64Array | number[]): number;
  /**
   * Fills and returns `into` when given; allocates otherwise.
   *
   * Non-finite samples are not filtered: one `NaN` makes `mean` `NaN`, while `min` and `max` skip
   * it. An empty ring gives `NaN` for every field but `count`.
   */
  stats(into?: NumericRingStats): NumericRingStats;
  forEach(visit: (value: number, index: number) => void): void;
}

/** A ring of numbers backed by a `Float64Array`. */
export interface NumericRing extends NumericRingView {
  push(value: number): void;
  clear(): void;
}

export function createNumericRing(capacity: number): NumericRing {
  const slots = clampCapacity(capacity);
  const store = new Float64Array(slots);
  let head = 0;
  let size = 0;
  let written = 0;

  const indexOf = (index: number) => (head - size + index + slots * 2) % slots;

  return {
    capacity: slots,
    get size() {
      return size;
    },
    get written() {
      return written;
    },
    push(value) {
      store[head] = value;
      head = (head + 1) % slots;
      if (size < slots) size += 1;
      written += 1;
    },
    at(index) {
      if (!Number.isInteger(index) || index < 0 || index >= size) return Number.NaN;
      return store[indexOf(index)] as number;
    },
    last() {
      if (size === 0) return Number.NaN;
      return store[(head - 1 + slots) % slots] as number;
    },
    copyInto(into) {
      const take = Math.min(size, into.length);
      const offset = size - take;
      for (let index = 0; index < take; index += 1) {
        into[index] = store[indexOf(offset + index)] as number;
      }
      return take;
    },
    stats(into) {
      const target = into ?? { min: 0, max: 0, mean: 0, last: 0, count: 0 };
      if (size === 0) {
        target.min = Number.NaN;
        target.max = Number.NaN;
        target.mean = Number.NaN;
        target.last = Number.NaN;
        target.count = 0;
        return target;
      }
      let min = Number.POSITIVE_INFINITY;
      let max = Number.NEGATIVE_INFINITY;
      let sum = 0;
      for (let index = 0; index < size; index += 1) {
        const value = store[indexOf(index)] as number;
        if (value < min) min = value;
        if (value > max) max = value;
        sum += value;
      }
      target.min = min;
      target.max = max;
      target.mean = sum / size;
      target.last = store[(head - 1 + slots) % slots] as number;
      target.count = size;
      return target;
    },
    forEach(visit) {
      for (let index = 0; index < size; index += 1) {
        visit(store[indexOf(index)] as number, index);
      }
    },
    clear() {
      store.fill(0);
      head = 0;
      size = 0;
      written = 0;
    },
  };
}

/** Parallel timestamp and value rings, to avoid an object per sample. */
export interface TimeSeries {
  readonly capacity: number;
  readonly size: number;
  readonly times: NumericRingView;
  readonly values: NumericRingView;
  /** `at` must not decrease between pushes: `valueAt` and `countSince` scan assuming it. */
  push(at: number, value: number): void;
  /** Newest value, or `NaN`. */
  last(): number;
  /** Newest timestamp, or `NaN`. */
  lastAt(): number;
  /** Oldest retained sample at or after `since`, or `NaN` when there is none. */
  valueAt(since: number): number;
  /** Number of samples with `at >= since`. */
  countSince(since: number): number;
  clear(): void;
}

export function createTimeSeries(capacity: number): TimeSeries {
  const times = createNumericRing(capacity);
  const values = createNumericRing(capacity);
  return {
    capacity: times.capacity,
    get size() {
      return times.size;
    },
    times,
    values,
    push(at, value) {
      times.push(at);
      values.push(value);
    },
    last: () => values.last(),
    lastAt: () => times.last(),
    valueAt(since) {
      for (let index = 0; index < times.size; index += 1) {
        if (times.at(index) >= since) return values.at(index);
      }
      return Number.NaN;
    },
    countSince(since) {
      let count = 0;
      for (let index = times.size - 1; index >= 0; index -= 1) {
        if (times.at(index) < since) break;
        count += 1;
      }
      return count;
    },
    clear() {
      times.clear();
      values.clear();
    },
  };
}
