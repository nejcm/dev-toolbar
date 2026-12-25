import { useCallback, useEffect, useRef } from "react";
import type { RefObject } from "react";
import type { ToolbarPosition } from "./contract";
import type { DevToolbarProps } from "./DevToolbar";
import { useLatestRef } from "./latest";
import type { ToolbarState, ToolbarStore } from "./store";
import type { ResolvedViewerSettings } from "./viewerSettings";

export function useControlledToolbarState(
  store: ToolbarStore,
  state: ToolbarState,
  viewerSettings: Pick<ResolvedViewerSettings, "sections">,
  props: Pick<
    DevToolbarProps,
    "visible" | "position" | "onVisibleChange" | "onPositionChange" | "onPanelChange"
  >,
): {
  visible: boolean;
  setVisible(next: boolean): void;
  toggleVisible(): void;
  setPosition(next: ToolbarPosition): void;
  visibleRef: RefObject<boolean>;
  subscribeVisibility(callback: (visible: boolean) => void): () => void;
} {
  const { visible: visibleProp, position: positionProp } = props;
  const positionSection = viewerSettings.sections.position;
  const visibleControlled = visibleProp !== undefined;
  const positionControlled = positionProp !== undefined;
  const hasVisibleChangeHandler = props.onVisibleChange !== undefined;
  const hasPositionChangeHandler = props.onPositionChange !== undefined;
  const effectiveVisible = visibleProp ?? state.visible;
  const visibilitySubscribersRef = useRef(new Set<(visible: boolean) => void>());
  const lastNotifiedVisibleRef = useRef(effectiveVisible);
  const visibleRef = useLatestRef(effectiveVisible);
  const onVisibleChangeRef = useLatestRef(props.onVisibleChange);
  const onPositionChangeRef = useLatestRef(props.onPositionChange);
  const onPanelChangeRef = useLatestRef(props.onPanelChange);

  useEffect(() => {
    if (lastNotifiedVisibleRef.current === effectiveVisible) return;
    lastNotifiedVisibleRef.current = effectiveVisible;
    for (const subscriber of Array.from(visibilitySubscribersRef.current)) {
      subscriber(effectiveVisible);
    }
  }, [effectiveVisible]);

  const subscribeVisibility = useCallback((callback: (visible: boolean) => void) => {
    visibilitySubscribersRef.current.add(callback);
    return () => {
      visibilitySubscribersRef.current.delete(callback);
    };
  }, []);

  const reportVisibleChange = useCallback(
    (next: boolean): void => {
      try {
        onVisibleChangeRef.current?.(next);
      } catch (error) {
        console.error("[dev-toolbar] onVisibleChange handler threw.", error);
      }
    },
    [onVisibleChangeRef],
  );
  const reportPositionChange = useCallback(
    (next: ToolbarPosition): void => {
      try {
        onPositionChangeRef.current?.(next);
      } catch (error) {
        console.error("[dev-toolbar] onPositionChange handler threw.", error);
      }
    },
    [onPositionChangeRef],
  );
  const reportPanelChange = useCallback(
    (next: string | null): void => {
      try {
        onPanelChangeRef.current?.(next);
      } catch (error) {
        console.error("[dev-toolbar] onPanelChange handler threw.", error);
      }
    },
    [onPanelChangeRef],
  );

  // The snapshot the first render saw. A child's mount effect runs before this one, so a later
  // baseline would swallow its change; the rendered `state` is the server snapshot and would report
  // every persisted preference.
  const observedStateRef = useRef(store.getSnapshot());
  useEffect(() => {
    const observe = () => {
      const previous = observedStateRef.current;
      const next = store.getSnapshot();
      if (next === previous) return;
      observedStateRef.current = next;
      if (next.visible !== previous.visible) reportVisibleChange(next.visible);
      if (positionSection && next.position !== previous.position) {
        reportPositionChange(next.position);
      }
      if (next.activePanelId !== previous.activePanelId) reportPanelChange(next.activePanelId);
    };
    // Before subscribing, so a change made since the first render is reported.
    observe();
    return store.subscribe(observe);
  }, [store, reportVisibleChange, reportPositionChange, reportPanelChange, positionSection]);

  const controlWarningsRef = useRef(new Set<string>());
  const previousVisibleControlledRef = useRef<boolean | null>(null);
  const previousPositionControlledRef = useRef<boolean | null>(null);
  const warnControlOnce = useCallback((key: string, message: string): void => {
    if (controlWarningsRef.current.has(key)) return;
    controlWarningsRef.current.add(key);
    console.warn(`[dev-toolbar] ${message}`);
  }, []);

  useEffect(() => {
    const previousVisibleControlled = previousVisibleControlledRef.current;
    if (previousVisibleControlled !== null && previousVisibleControlled !== visibleControlled) {
      const transition = previousVisibleControlled
        ? "controlled to uncontrolled"
        : "uncontrolled to controlled";
      warnControlOnce(
        `visible:${transition}`,
        `<DevToolbar> changed from ${transition} for "visible". Do not switch between controlled and uncontrolled props.`,
      );
    }
    previousVisibleControlledRef.current = visibleControlled;

    const previousPositionControlled = previousPositionControlledRef.current;
    if (previousPositionControlled !== null && previousPositionControlled !== positionControlled) {
      const transition = previousPositionControlled
        ? "controlled to uncontrolled"
        : "uncontrolled to controlled";
      warnControlOnce(
        `position:${transition}`,
        `<DevToolbar> changed from ${transition} for "position". Do not switch between controlled and uncontrolled props.`,
      );
    }
    previousPositionControlledRef.current = positionControlled;
  }, [positionControlled, visibleControlled, warnControlOnce]);

  useEffect(() => {
    if (visibleControlled && onVisibleChangeRef.current === undefined) {
      warnControlOnce(
        "visible:missing-callback",
        `<DevToolbar> controlled "visible" needs an "onVisibleChange" callback; internal visibility controls are inert.`,
      );
    }
    if (positionControlled && onPositionChangeRef.current === undefined) {
      warnControlOnce(
        "position:missing-callback",
        `<DevToolbar> controlled "position" needs an "onPositionChange" callback; internal position controls are inert.`,
      );
    }
  }, [
    hasPositionChangeHandler,
    hasVisibleChangeHandler,
    positionControlled,
    visibleControlled,
    onPositionChangeRef,
    onVisibleChangeRef,
    warnControlOnce,
  ]);

  const setVisible = useCallback(
    (next: boolean) => {
      if (visibleControlled) {
        if (next !== visibleProp) reportVisibleChange(next);
        return;
      }
      store.setVisible(next);
    },
    [reportVisibleChange, store, visibleControlled, visibleProp],
  );
  // Not closed over visibility: the identity stays stable, and two batched toggles cancel.
  const toggleVisible = useCallback(
    () => (visibleControlled ? setVisible(!visibleRef.current) : store.toggleVisible()),
    [visibleControlled, visibleRef, setVisible, store],
  );
  const setPosition = useCallback(
    (next: ToolbarPosition) => {
      if (positionControlled) {
        if (next !== positionProp) reportPositionChange(next);
        return;
      }
      if (!positionSection) return;
      store.setPosition(next);
    },
    [positionControlled, positionProp, reportPositionChange, positionSection, store],
  );

  return {
    visible: effectiveVisible,
    setVisible,
    toggleVisible,
    setPosition,
    visibleRef,
    subscribeVisibility,
  };
}
