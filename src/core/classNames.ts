import { useRef } from "react";
import type { DevToolbarClassNames } from "./contract";

const EMPTY_CLASS_NAMES: DevToolbarClassNames = {};

function sameClassNames(a: DevToolbarClassNames, b: DevToolbarClassNames): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof DevToolbarClassNames>;
  for (const key of keys) if (a[key] !== b[key]) return false;
  return true;
}

/**
 * Keeps one object identity while the strings are unchanged, so an inline `classNames` object does
 * not defeat the memoised context value and `OverlayHost`.
 */
export function useStableClassNames(next: DevToolbarClassNames | undefined): DevToolbarClassNames {
  const held = useRef<DevToolbarClassNames>(EMPTY_CLASS_NAMES);
  const value = next ?? EMPTY_CLASS_NAMES;
  /* oxlint-disable react/refs -- the render-time write is idempotent and derived only from
     props. */
  if (!sameClassNames(held.current, value)) held.current = value;
  return held.current;
  /* oxlint-enable react/refs */
}
