import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

/** Avoids React's "useLayoutEffect does nothing on the server" warning. */
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Written at commit, never during render: a render React abandons would otherwise leave listeners
 * reading a value nothing committed.
 */
export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useIsomorphicLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
