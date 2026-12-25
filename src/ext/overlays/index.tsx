/**
 * `@nejcm/dev-toolbar/ext/overlays`: layout boxes, a column grid, an element inspector and focus
 * order, drawn over the running application.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [overlays({ grid: { columns: 12, maxWidth: 1200 } })];
 * ```
 *
 * It never takes a pointer event, draws below the toolbar, and observes nothing while the bar is
 * hidden. The only thing it adds outside its own layer is the layout-boxes stylesheet.
 */
import { createOverlaysRuntime } from "./runtime";
import { OverlaysChip, OverlaysPanel, OverlaysSurface } from "./ui";
import { OVERLAY_IDS, OVERLAY_META } from "./types";
import {
  ALL_PRESETS,
  resolvePresentation,
  resolveStyleNonce,
  withSlotPreset,
} from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput } from "@nejcm/dev-toolbar/kit";
import type { OverlaysRuntimeOptions } from "./runtime";
import type { OverlaysSnapshot } from "./types";
import type {
  DevToolbarExtension,
  ExtensionRuntimeApi,
  ToolbarAlign,
  ToolbarCommand,
} from "../../core/contract";

/** `deferOutlinesUntilStyleNonce` is internal wiring, not a consumer's option. */
export interface OverlaysOptions extends Omit<
  OverlaysRuntimeOptions,
  "deferOutlinesUntilStyleNonce"
> {
  /** Extension id. Default `"overlays"`. */
  id?: string;
  /**
   * Bar label, used by the error chip, the bar trigger's accessible name and
   * the panel's accessible name. Default `"Overlays"`.
   */
  label?: string;
  align?: ToolbarAlign;
  order?: number;
  /**
   * Overflow collapse order. Default `50`. Nothing is lost on collapse — the
   * overlays keep drawing and the palette keeps toggling them.
   */
  priority?: number;
  hidden?: boolean;
  /** Keep the panel mounted after it closes. Default `false` — it holds no state. */
  keepMounted?: boolean;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `OVERLAYS_CSS` yourself. The layout-boxes sheet is the overlay itself, so it
   * is not covered.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheets — the panel/chip sheet and the
   * layout-boxes sheet. Wins over the `styleNonce` slot prop core forwards
   * from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * How the bar control presents itself: a preset, your own icon, a render callback and an
   * accessible-name override.
   *
   * Presets paint the short word `"overlays"`; `label` stays the overflow and accessible name. The
   * error tag always renders. Prefer a `name` that doesn't change with the count, or a screen
   * reader re-announces it on every toggle.
   */
  presentation?: CompactPresentationInput<OverlaysSnapshot>;
}

/**
 * Builds the extension. Call it once: the returned object owns the store, the listeners and the
 * layout-boxes stylesheet.
 */
export function overlays(options: OverlaysOptions = {}): DevToolbarExtension {
  const {
    id = "overlays",
    label = "Overlays",
    align = "start",
    order = 20,
    priority = 50,
    hidden,
    keepMounted = false,
    injectStyles = true,
    styleNonce: optionNonce,
    // An icon or callback has no business reaching the runtime.
    presentation: presentationOption,
    ...runtimeOptions
  } = options;

  const presentation = resolvePresentation(presentationOption);

  // Not in start(api): slot functions run before any effect fires. The boxes sheet is
  // first-writer-wins, so it waits for the slot's nonce unless a factory nonce is given.
  const runtime = createOverlaysRuntime({
    ...runtimeOptions,
    deferOutlinesUntilStyleNonce: true,
  });
  if (optionNonce) runtime.setStyleNonce(optionNonce);

  /** A function, so the Show/Hide label matches live state. */
  const toggles = (): ToolbarCommand[] =>
    OVERLAY_IDS.map((overlayId) => {
      const meta = OVERLAY_META[overlayId];
      const on = runtime.isOn(overlayId);
      return {
        id: `${id}.toggle.${overlayId}`,
        label: `${on ? "Hide" : "Show"} overlay: ${meta.label}`,
        group: "Overlays",
        keywords: ["overlay", "inspect", "visual", overlayId],
        run: () => runtime.toggle(overlayId),
      };
    });

  return {
    id,
    label,
    contractVersion: 2,
    align,
    order,
    priority,
    keepMounted,
    presets: ALL_PRESETS,
    ...(hidden === undefined ? {} : { hidden }),

    start(api: ExtensionRuntimeApi) {
      return runtime.start(api);
    },

    diagnostics: () => runtime.diagnostics(),

    compact: ({ isOverflowed, isPanelOpen, preset, togglePanel, styleNonce }) => (
      <OverlaysChip
        runtime={runtime}
        label={label}
        presentation={withSlotPreset(presentation, preset)}
        isOverflowed={isOverflowed}
        isPanelOpen={isPanelOpen}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
        onToggle={togglePanel}
      />
    ),

    panel: ({ styleNonce }) => (
      <OverlaysPanel
        runtime={runtime}
        label={label}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    // In `overlay`: a collapsed `compact` isn't in the DOM, and `panel` is a drawer pinned to the
    // bar.
    overlay: ({ styleNonce }) => (
      <OverlaysSurface
        runtime={runtime}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    commands: () => [
      ...toggles(),
      {
        id: `${id}.disableAll`,
        label: "Turn every overlay off",
        group: "Overlays",
        keywords: ["reset", "clear", "off", "overlay"],
        run: () => runtime.disableAll(),
      },
    ],
  };
}

export {
  BOXES_CSS,
  BOXES_STYLE_ENTRY,
  DEFAULT_FOCUS_LIMIT,
  ENABLED_KEY,
  createOverlaysRuntime,
  setHostOutlines,
} from "./runtime";
export type { OverlaysRuntime, OverlaysRuntimeOptions } from "./runtime";
export { OVERLAYS_CSS, ensureOverlaysStyles } from "./css";
export {
  DEFAULT_GRID,
  NO_OVERLAYS,
  OVERLAY_IDS,
  OVERLAY_META,
  TABBABLE_SELECTOR,
  accessibleName,
  countEnabled,
  describeElement,
  isInToolbar,
  normalizeGrid,
  parseFlags,
  serializeFlags,
  tabIndexOf,
} from "./types";
export type {
  Edges,
  FocusItem,
  GridSettings,
  HoverTarget,
  OverlayFlags,
  OverlayId,
  OverlayMeta,
  OverlaysSnapshot,
  RectLike,
} from "./types";
