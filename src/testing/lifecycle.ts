import { renderWithToolbar } from "./renderWithToolbar";
import type { RenderWithToolbarOptions, RenderWithToolbarResult } from "./renderWithToolbar";
import { restoreToolbarLayouts } from "./layout";

interface Entry {
  unmount: () => void;
  done: boolean;
}

const mounted: Entry[] = [];

/**
 * `renderWithToolbar` that remembers what it mounted, for `cleanupToolbar()`. The returned
 * `unmount` is idempotent.
 */
export function mountToolbar(
  ui?: Parameters<typeof renderWithToolbar>[0],
  options: RenderWithToolbarOptions = {},
): RenderWithToolbarResult {
  const result = renderWithToolbar(ui, options);
  const entry: Entry = { unmount: result.unmount, done: false };
  mounted.push(entry);

  return {
    ...result,
    unmount: () => {
      if (entry.done) return;
      entry.done = true;
      const at = mounted.indexOf(entry);
      if (at !== -1) mounted.splice(at, 1);
      result.unmount();
    },
  };
}

/**
 * Unmounts everything `mountToolbar()` mounted, newest first, and restores any fake layout. Call it
 * from an `afterEach`: RTL's auto-cleanup does not cover these mounts.
 *
 * A throwing unmount does not stop the rest; failures are re-thrown at the end.
 */
export function cleanupToolbar(): void {
  const errors: unknown[] = [];
  try {
    for (const entry of mounted.splice(0).reverse()) {
      if (entry.done) continue;
      entry.done = true;
      try {
        entry.unmount();
      } catch (error) {
        errors.push(error);
      }
    }
  } finally {
    restoreToolbarLayouts();
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(
      errors,
      `[dev-toolbar/testing] cleanupToolbar(): ${errors.length} mounts failed to unmount.`,
    );
  }
}
