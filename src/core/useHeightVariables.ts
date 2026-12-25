import { useEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import type { ToolbarPosition } from "./contract";
import { resolveMeasurer } from "./measurer";

/**
 * Published on `document.documentElement` while exactly one toolbar is mounted and enabled. Covers
 * the bar plus an open panel. With two or more, only each {@link instanceHeightVariable} is
 * published.
 */
export const HEIGHT_VARIABLE = "--dev-toolbar-height";

/** Exported only so a test can check the copy in `src/testing/heightVariable.ts` still agrees. */
export const DEFAULT_INSTANCE_ID = "default";

/**
 * The per-instance form of {@link HEIGHT_VARIABLE}, e.g. `--dev-toolbar-height-admin`. Characters
 * outside `[A-Za-z0-9_-]` fold to `_`, so ids that differ only in punctuation collide.
 */
export function instanceHeightVariable(instanceId: string): string {
  return `${HEIGHT_VARIABLE}-${instanceId.replace(/[^A-Za-z0-9_-]+/g, "_")}`;
}

/** `value` is `null` until the first measurement lands. */
interface MountedInstance {
  value: string | null;
}

// On `globalThis` like `MEASURER_SLOT`: two copies of this module must share one count, or each
// believes itself alone.
const INSTANCES_SLOT: unique symbol = Symbol.for("@nejcm/dev-toolbar.instances");

type InstancesSlot = { [INSTANCES_SLOT]?: Set<MountedInstance> | undefined };

function mountedInstances(): Set<MountedInstance> {
  const host = globalThis as InstancesSlot;
  return (host[INSTANCES_SLOT] ??= new Set());
}

// Always from the whole registry, so the order two instances' effects run in is irrelevant.
function reconcile(): void {
  const instances = mountedInstances();
  const root = document.documentElement;
  const [sole] = instances;
  if (instances.size === 1 && sole !== undefined && sole.value !== null) {
    root.style.setProperty(HEIGHT_VARIABLE, sole.value);
  } else {
    root.style.removeProperty(HEIGHT_VARIABLE);
  }
}

function registerInstance(): MountedInstance {
  const instance: MountedInstance = { value: null };
  mountedInstances().add(instance);
  reconcile();
  return instance;
}

function unregisterInstance(instance: MountedInstance): void {
  mountedInstances().delete(instance);
  reconcile();
}

function publishInstanceHeight(instance: MountedInstance | null, value: string): void {
  if (instance === null) return;
  instance.value = value;
  reconcile();
}

/** Test harness only: forgets a registration left behind by an unmount that threw. */
export function resetMountedInstances(): void {
  mountedInstances().clear();
}

export function useHeightVariables(options: {
  enabled: boolean;
  shouldRender: boolean;
  instanceId: string;
  position: ToolbarPosition;
  panelHeight: number;
  activePanelId: string | null;
  // Not read: a new portal target replaces the root node, which must be re-observed.
  container: HTMLElement | null;
}): RefObject<HTMLDivElement | null> {
  const { enabled, shouldRender, instanceId, position, panelHeight, activePanelId, container } =
    options;
  const rootRef = useRef<HTMLDivElement | null>(null);
  // What this instance owns, and therefore all it ever removes itself.
  const instanceVariable = useMemo(() => instanceHeightVariable(instanceId), [instanceId]);

  // Must stay declared before the measuring effect: the first `write` reports to this token
  // ("publishes on re-enable" pins it).
  const instanceRef = useRef<MountedInstance | null>(null);
  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    const instance = registerInstance();
    instanceRef.current = instance;
    return () => {
      instanceRef.current = null;
      unregisterInstance(instance);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    const root = document.documentElement;
    const node = rootRef.current;
    const write = (value: string) => {
      root.style.setProperty(instanceVariable, value);
      publishInstanceHeight(instanceRef.current, value);
    };
    const clear = () => root.style.removeProperty(instanceVariable);
    if (!shouldRender || !node) {
      write("0px");
      return clear;
    }

    // Resolved per call: the slot can be replaced between two deliveries.
    const publish = () => write(`${Math.round(resolveMeasurer().height(node))}px`);
    publish();

    const observer = resolveMeasurer().observe(publish);
    if (!observer) return clear;
    observer.sync([node]);
    return () => {
      observer.disconnect();
      clear();
    };
  }, [enabled, shouldRender, instanceVariable, position, panelHeight, activePanelId, container]);

  return rootRef;
}
