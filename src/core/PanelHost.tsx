// oxlint-disable react/refs -- `openedRef` is read during render on purpose; it is written only at commit.
// oxlint-disable jsx-a11y/no-noninteractive-element-interactions -- Panel Escape runs after extension controls handle the key.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import type {
  DevToolbarClassNames,
  DevToolbarExtension,
  PanelSlotProps,
  ToolbarDensity,
  ToolbarPosition,
} from "./contract";
import { cx } from "./context";
import { ExtensionBoundary } from "./ExtensionBoundary";
import { Slot } from "./Bar";
import { ITEM_SELECTOR } from "./measurer";
import { MAX_PANEL_HEIGHT, MIN_PANEL_HEIGHT, clampPanelHeight } from "./store";

export interface PanelHostProps {
  extensions: readonly DevToolbarExtension[];
  activePanelId: string | null;
  position: ToolbarPosition;
  density: ToolbarDensity;
  panelHeight: number;
  setPanelHeight: (height: number) => void;
  closePanel: (id?: string) => void;
  classNames?: DevToolbarClassNames | undefined;
  styleNonce?: string | undefined;
}

const RESIZE_STEP = 16;

/**
 * At most one panel is visible, and a closed panel unmounts unless the extension sets
 * `keepMounted`.
 */
export function PanelHost({
  extensions,
  activePanelId,
  position,
  density,
  panelHeight,
  setPanelHeight,
  closePanel,
  classNames,
  styleNonce,
}: PanelHostProps): ReactNode {
  const openedRef = useRef(new Set<string>());
  // Live height during a drag; persisted on pointerup, not on every pointermove.
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const height = dragHeight ?? panelHeight;

  const endDragRef = useRef<(() => void) | null>(null);

  // Without this, unmounting mid-drag leaves the listeners on `window`.
  useEffect(() => {
    return () => {
      endDragRef.current?.();
    };
  }, []);

  // Written at commit only, so an abandoned render cannot forget or invent a `keepMounted` panel.
  const opened = openedRef.current;

  useLayoutEffect(() => {
    if (activePanelId) opened.add(activePanelId);
    // A hidden extension was torn down, so its `keepMounted` panel must not return with old state.
    for (const extension of extensions) {
      if (extension.hidden === true) opened.delete(extension.id);
    }
  });

  const mounted = extensions.filter((extension) => {
    if (typeof extension.panel !== "function") return false;
    // `hidden` means absent. Core also clears `activePanelId`; this keeps the same commit correct.
    if (extension.hidden === true) return false;
    if (extension.id === activePanelId) return true;
    return extension.keepMounted === true && opened.has(extension.id);
  });

  if (mounted.length === 0) return null;

  const style = {
    "--dtb-panel-height": `${height}px`,
  } as CSSProperties;

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (endDragRef.current) return;
    const { pointerId } = event;
    const startY = event.clientY;
    const startHeight = height;
    const target = event.currentTarget;
    target.setPointerCapture?.(event.pointerId);

    let latest = startHeight;
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      const delta = moveEvent.clientY - startY;
      latest = clampPanelHeight(position === "bottom" ? startHeight - delta : startHeight + delta);
      setDragHeight(latest);
    };
    const removeDragListeners = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (endDragRef.current === removeDragListeners) endDragRef.current = null;
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      removeDragListeners();
      setPanelHeight(latest);
      setDragHeight(null);
    };
    endDragRef.current = removeDragListeners;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onResizerKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = position === "bottom" ? "ArrowUp" : "ArrowDown";
    const shrink = position === "bottom" ? "ArrowDown" : "ArrowUp";
    if (event.key === grow) {
      event.preventDefault();
      setPanelHeight(height + RESIZE_STEP);
    } else if (event.key === shrink) {
      event.preventDefault();
      setPanelHeight(height - RESIZE_STEP);
    }
  };

  const closeAndFocus = (panel: HTMLElement, id: string) => {
    const root = panel.closest<HTMLElement>("[data-dev-toolbar]");
    const item = [...(root?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])].find(
      (node) => node.dataset["dtbExtId"] === id,
    );
    const trigger = item?.querySelector<HTMLElement>('[data-dtb-part="trigger"]');
    const target =
      (trigger?.tabIndex !== undefined && trigger.tabIndex >= 0 && !trigger.matches(":disabled")
        ? trigger
        : item?.querySelector<HTMLElement>(
            'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          )) ??
      root?.querySelector<HTMLElement>('[data-dtb-part="overflow-button"]') ??
      root?.querySelector<HTMLElement>('[data-dtb-part="settings-button"]');
    closePanel(id);
    target?.focus();
  };

  return (
    <>
      {mounted.map((extension) => {
        const isActive = extension.id === activePanelId;
        const slotProps: PanelSlotProps = {
          isActive,
          density,
          height,
          close: () => closePanel(extension.id),
          ...(styleNonce ? { styleNonce } : {}),
        };
        return (
          <div
            key={extension.id}
            data-dtb-part="panel"
            data-dtb-ext-id={extension.id}
            data-dtb-active={isActive ? "true" : undefined}
            data-dtb-close={extension.closeButton === false ? undefined : "true"}
            className={cx(classNames?.panel)}
            style={style}
            hidden={!isActive}
            role="region"
            aria-label={extension.label}
            onKeyDown={(event) => {
              if (
                !isActive ||
                event.key !== "Escape" ||
                event.defaultPrevented ||
                event.nativeEvent.isComposing
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              closeAndFocus(event.currentTarget, extension.id);
            }}
          >
            <div
              data-dtb-part="panel-resizer"
              className={cx(classNames?.panelResizer)}
              role="separator"
              aria-label="Resize developer toolbar panel"
              aria-orientation="horizontal"
              aria-valuenow={height}
              aria-valuemin={MIN_PANEL_HEIGHT}
              aria-valuemax={MAX_PANEL_HEIGHT}
              // A focusable separator is the ARIA window-splitter pattern.
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              onPointerDown={startResize}
              onKeyDown={onResizerKeyDown}
            />
            {extension.closeButton === false ? null : (
              <button
                type="button"
                data-dtb-part="panel-close"
                className={cx(classNames?.panelClose)}
                aria-label={`Close ${extension.label} panel`}
                onClick={(event) => closeAndFocus(event.currentTarget.parentElement!, extension.id)}
              >
                <svg
                  data-dtb-part="panel-close-icon"
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="none"
                >
                  <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
                </svg>
              </button>
            )}
            <div data-dtb-part="panel-body">
              <ExtensionBoundary
                extensionId={extension.id}
                label={extension.label}
                slot="panel"
                classNames={classNames}
              >
                <Slot
                  render={extension.panel as (props: PanelSlotProps) => ReactNode}
                  props={slotProps}
                />
              </ExtensionBoundary>
            </div>
          </div>
        );
      })}
    </>
  );
}
