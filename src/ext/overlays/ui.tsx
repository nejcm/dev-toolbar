import { useLayoutEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  Banner,
  Chip,
  Note,
  Tag,
  renderCompact,
  renderCompactParts,
  resolveAccessibleName,
  resolveCompactControl,
  useExtensionSurface,
} from "@nejcm/dev-toolbar/kit";
import type {
  CompactDefaults,
  CompactParts,
  ResolvedCompactPresentation,
} from "@nejcm/dev-toolbar/kit";
import { ensureOverlaysStyles } from "./css";
import { OVERLAY_IDS, OVERLAY_META, contentBoxOf } from "./types";
import type { FocusItem, GridSettings, HoverTarget, OverlaysSnapshot, RectLike } from "./types";
import type { OverlaysRuntime } from "./runtime";

const box = (rect: RectLike): CSSProperties => ({
  left: `${rect.x}px`,
  top: `${rect.y}px`,
  width: `${Math.max(rect.width, 0)}px`,
  height: `${Math.max(rect.height, 0)}px`,
});

const SHORT_LABEL = "overlays";

const DEFAULTS: CompactDefaults = {
  bar: { icon: false, text: "short", value: true },
  overflow: { icon: false, text: "full", value: true },
};

function iconAndText(label: string, parts: CompactParts, icon: ReactNode): ReactNode {
  return renderCompactParts({
    parts,
    icon,
    iconProps: { "data-dtb-part": "ovl-icon" },
    short: SHORT_LABEL,
    full: label,
    // Not ovl-label, which is the inspector's floating hover label.
    textProps: { "data-dtb-part": "ovl-chip-label" },
  });
}

export interface ChipProps {
  runtime: OverlaysRuntime;
  label: string;
  presentation: ResolvedCompactPresentation<OverlaysSnapshot>;
  isOverflowed: boolean;
  isPanelOpen: boolean;
  injectStyles: boolean;
  styleNonce?: string;
  onToggle(): void;
}

export function OverlaysChip({
  runtime,
  label,
  presentation,
  isOverflowed,
  isPanelOpen,
  injectStyles,
  styleNonce,
  onToggle,
}: ChipProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureOverlaysStyles,
    styleNonce,
  );
  const on = snapshot.activeCount > 0;
  const names = OVERLAY_IDS.filter((id) => snapshot.enabled[id]).map(
    (id) => OVERLAY_META[id].label,
  );
  const state = on ? `${snapshot.activeCount} on` : "off";
  const accessibleLabel = [label, state, snapshot.error === null ? null : "error"]
    .filter((part) => part !== null)
    .join(", ");

  const control = resolveCompactControl(presentation, snapshot, {
    isOverflowed,
    defaults: DEFAULTS,
  });
  const fallback = (
    <>
      {iconAndText(label, control.parts, control.icon)}
      {control.parts.value ? (
        <span data-dtb-kind="value" data-dtb-part="ovl-value">
          {state}
        </span>
      ) : null}
    </>
  );

  return (
    <button
      type="button"
      data-dtb-part="trigger"
      aria-expanded={isPanelOpen}
      aria-label={resolveAccessibleName(presentation.name, snapshot, accessibleLabel)}
      onClick={onToggle}
      title={
        on
          ? `${label}: ${names.join(", ")} — click to choose overlays`
          : `${label}: ${state} — click to choose overlays`
      }
    >
      <Chip
        data-dtb-part="ovl-chip"
        data-dtb-active={on ? "true" : "false"}
        dotProps={{ "data-dtb-part": "ovl-dot" }}
      >
        {renderCompact(
          presentation,
          snapshot,
          { icon: control.icon, isOverflowed, isPanelOpen },
          fallback,
        )}
        {/* State, not presentation: a consumer restyling the chip can't hide that overlays
           failed. */}
        {snapshot.error === null ? null : <Tag data-dtb-part="ovl-tag">error</Tag>}
      </Chip>
    </button>
  );
}

export interface PanelProps {
  runtime: OverlaysRuntime;
  label: string;
  injectStyles: boolean;
  styleNonce?: string;
}

export function OverlaysPanel({ runtime, label, injectStyles, styleNonce }: PanelProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureOverlaysStyles,
    styleNonce,
  );

  return (
    <div data-dtb-part="ovl-panel" aria-label={label}>
      {snapshot.error === null ? null : (
        <Banner data-dtb-part="ovl-error" role="alert">
          {snapshot.error}
        </Banner>
      )}

      <ul data-dtb-part="ovl-rows" data-dtb-kind="list">
        {OVERLAY_IDS.map((id) => {
          const meta = OVERLAY_META[id];
          const on = snapshot.enabled[id] === true;
          return (
            <li
              key={id}
              data-dtb-part="ovl-row"
              data-dtb-kind="row"
              data-dtb-overlay={id}
              data-dtb-on={on ? "true" : "false"}
            >
              <button
                type="button"
                data-dtb-part="ovl-toggle"
                role="switch"
                aria-checked={on}
                onClick={() => runtime.toggle(id)}
              >
                <span aria-hidden="true">{on ? "◉" : "○"}</span>
                <span>{meta.label}</span>
                {meta.touchesHost === true ? (
                  <Tag
                    data-dtb-part="ovl-tag"
                    title="This overlay adds one stylesheet to document.head while it is on. It is removed the moment it is switched off, when the bar is hidden, and on teardown."
                  >
                    stylesheet
                  </Tag>
                ) : null}
              </button>
              <p data-dtb-part="ovl-summary">{meta.summary}</p>
              <p data-dtb-part="ovl-cost">{meta.cost}</p>
              {id === "focus" && on ? (
                <Note data-dtb-part="ovl-note" role="status">
                  {snapshot.focusItems.length} badge
                  {snapshot.focusItems.length === 1 ? "" : "s"} on screen, {snapshot.unnamedCount}{" "}
                  with no accessible name
                  {snapshot.focusTruncated
                    ? " — the scan stopped at the badge limit, so the numbering past that point is incomplete"
                    : ""}
                  . Names are computed by a documented heuristic, not the full accname algorithm;
                  treat a flag as a prompt to check, not a verdict.
                </Note>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div data-dtb-part="ovl-actions">
        <button
          type="button"
          data-dtb-part="trigger"
          disabled={snapshot.activeCount === 0}
          onClick={() => runtime.disableAll()}
        >
          Turn every overlay off
        </button>
        <Note as="span" data-dtb-part="ovl-note" role="status">
          Nothing drawn here can be clicked: the surface is{" "}
          <code>pointer-events: none !important</code>, which no ordinary app rule can undo, and it
          paints below the bar — so a click reaches your page and the toolbar and palette are never
          covered.
        </Note>
      </div>
    </div>
  );
}

export interface SurfaceProps {
  runtime: OverlaysRuntime;
  injectStyles: boolean;
  styleNonce?: string;
}

/** `null` when no overlay is on. */
export function OverlaysSurface({ runtime, injectStyles, styleNonce }: SurfaceProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureOverlaysStyles,
    styleNonce,
  );
  useLayoutEffect(() => {
    runtime.setStyleNonce(styleNonce);
  }, [runtime, styleNonce]);
  if (snapshot.activeCount === 0) return null;

  const drawsSomething =
    snapshot.enabled.grid ||
    (snapshot.enabled.inspect && snapshot.hover !== null) ||
    (snapshot.enabled.focus && snapshot.focusItems.length > 0);
  // `boxes` draws through its stylesheet.
  if (!drawsSomething) return null;

  return (
    <div data-dtb-part="ovl-surface" aria-hidden="true">
      {snapshot.enabled.grid ? <Grid grid={runtime.grid} /> : null}
      {snapshot.enabled.inspect && snapshot.hover !== null ? (
        <Inspector hover={snapshot.hover} />
      ) : null}
      {snapshot.enabled.focus ? (
        <>
          {snapshot.focusItems.map((item) => (
            <FocusBadge key={item.key} item={item} />
          ))}
          {snapshot.focusTruncated ? (
            <div data-dtb-part="ovl-notice">
              focus order: stopped at {snapshot.focusItems.length}+ elements
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function Grid({ grid }: { grid: GridSettings }): ReactNode {
  const column = `calc((100% - ${grid.gutter * (grid.columns - 1)}px) / ${grid.columns})`;
  return (
    <div data-dtb-part="ovl-grid">
      <div
        data-dtb-part="ovl-grid-columns"
        style={{
          width: `min(${grid.maxWidth}px, 100%)`,
          backgroundImage: `repeating-linear-gradient(to right, rgba(255, 64, 129, 0.12) 0, rgba(255, 64, 129, 0.12) ${column}, transparent ${column}, transparent calc(${column} + ${grid.gutter}px))`,
        }}
      />
      {grid.baseline > 0 ? (
        <div
          data-dtb-part="ovl-grid-baseline"
          style={{
            backgroundImage: `repeating-linear-gradient(to bottom, rgba(255, 64, 129, 0.16) 0, rgba(255, 64, 129, 0.16) 1px, transparent 1px, transparent ${grid.baseline}px)`,
          }}
        />
      ) : null}
    </div>
  );
}

const LABEL_HEIGHT = 18;

function Inspector({ hover }: { hover: HoverTarget }): ReactNode {
  const { rect, margin, border, padding } = hover;

  const marginBox: RectLike = {
    x: rect.x - margin.left,
    y: rect.y - margin.top,
    width: rect.width + margin.left + margin.right,
    height: rect.height + margin.top + margin.bottom,
  };
  const contentBox = contentBoxOf(rect, padding, border);

  // Above the box when there's room, else below. `>=` on a rounded rect avoids jitter.
  const above = rect.y >= LABEL_HEIGHT + 4;
  const labelStyle: CSSProperties = {
    left: `${Math.max(2, rect.x)}px`,
    top: above ? `${rect.y - LABEL_HEIGHT - 2}px` : `${rect.y + rect.height + 2}px`,
  };

  const showPadding =
    padding.top + padding.right + padding.bottom + padding.left > 0 &&
    contentBox.width > 0 &&
    contentBox.height > 0;
  const showMargin = margin.top + margin.right + margin.bottom + margin.left > 0;

  return (
    <>
      {showMargin ? (
        <div data-dtb-part="ovl-box" data-dtb-box="margin" style={box(marginBox)} />
      ) : null}
      <div data-dtb-part="ovl-box" data-dtb-box="border" style={box(rect)} />
      {showPadding ? (
        <div data-dtb-part="ovl-box" data-dtb-box="content" style={box(contentBox)} />
      ) : null}
      <div data-dtb-part="ovl-label" style={labelStyle}>
        <span data-dtb-part="ovl-label-target">{hover.description}</span>
        <span data-dtb-part="ovl-label-size">{hover.size}</span>
        {hover.name === null ? (
          <span data-dtb-part="ovl-label-note">no accessible name</span>
        ) : (
          <span data-dtb-part="ovl-label-name">
            {hover.name.length > 40 ? `${hover.name.slice(0, 40)}…` : hover.name}
          </span>
        )}
        {hover.role === null ? null : <span data-dtb-part="ovl-label-note">role={hover.role}</span>}
        {hover.pinned ? <span data-dtb-part="ovl-label-note">fixed</span> : null}
      </div>
    </>
  );
}

function FocusBadge({ item }: { item: FocusItem }): ReactNode {
  const named = item.name !== null;
  return (
    <>
      <div
        data-dtb-part="ovl-focus-box"
        data-dtb-named={named ? "true" : "false"}
        style={box(item.rect)}
      />
      <div
        data-dtb-part="ovl-focus-badge"
        data-dtb-named={named ? "true" : "false"}
        data-dtb-focus-index={item.index}
        style={{
          left: `${Math.max(0, item.rect.x)}px`,
          top: `${Math.max(0, item.rect.y - 14)}px`,
        }}
      >
        <span>{item.index}</span>
        {item.tabIndex !== null && item.tabIndex > 0 ? <span>tabindex={item.tabIndex}</span> : null}
        {item.ariaHidden ? <Tag data-dtb-part="ovl-tag">aria-hidden</Tag> : null}
        <span>
          {named
            ? (item.name as string).length > 24
              ? `${(item.name as string).slice(0, 24)}…`
              : (item.name as string)
            : `${item.tag} — unnamed`}
        </span>
      </div>
    </>
  );
}
