import { snapshotEquals } from "./snapshotEquals";
import type { SnapshotEqualsOptions } from "./snapshotEquals";
import { createThrottledStore } from "./throttledStore";
import type { CreateThrottledStoreOptions, ThrottledStore } from "./throttledStore";

export interface DerivedStore<T> extends ThrottledStore<T> {
  /** Builds fresh state without publishing it or advancing the revision, so exports can call it. */
  read(): T;
  /** Advances the revision and writes a fresh build, even when it compares equal. */
  rebuild(): void;
}

export interface CreateDerivedStoreOptions<T>
  extends Omit<CreateThrottledStoreOptions<T>, "equals">, SnapshotEqualsOptions {
  /** Overrides the structural comparison; fields omitted here cannot trigger notifications. */
  signature?: (snapshot: T) => string;
}

/**
 * A throttled store that owns its snapshot's revision. `getSnapshot()` is the published state and
 * `peek()` the latest write.
 */
export function createDerivedStore<T>(
  build: (revision: number) => T,
  options: CreateDerivedStoreOptions<T> = {},
): DerivedStore<T> {
  let revision = 0;
  const { signature, ignorePaths, ...throttleOptions } = options;
  const read = () => build(revision);
  const store = createThrottledStore(read(), {
    ...throttleOptions,
    equals: signature
      ? (a, b) => signature(a) === signature(b)
      : snapshotEquals<T>({ ignorePaths }),
  });

  return Object.assign(store, {
    read,
    rebuild() {
      revision += 1;
      store.set(read());
    },
  });
}
