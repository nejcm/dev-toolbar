/**
 * The frame around a third-party devtool panel. It deliberately does not scope, reset or restyle
 * the embedded subtree. See docs/embedding.md.
 */
import { useEffect } from "react";
import type { CSSProperties, ReactNode } from "react";
import type {
  CompactSlotProps,
  DevToolbarExtension,
  PanelSlotProps,
  ToolbarAlign,
} from "../core/contract";
import { Chip } from "./controls";
import { resolveStyleNonce } from "./nonce";
import { ensureKitStyles } from "./styles";

const DEFAULT_MIN_HEIGHT = 240;

// A copy, because the kit may not value-import core; embed.test.tsx asserts the two stay equal.
const TARGET_CONTRACT_VERSION = 2;

export interface EmbedOptions {
  /** Extension id: dedupe, panel state, storage scope. */
  id: string;
  /** Bar label. The default chip reads it; the panel region is named by it. */
  label: string;
  /**
   * The third-party panel. Not called before the panel first opens. `height` is the panel's current
   * height in pixels.
   */
  render: (props: PanelSlotProps) => ReactNode;
  /**
   * Shown beside the label, e.g. a count. Setting it opts into the kit's chip; otherwise core
   * renders its plain labelled trigger. Ignored when `compact` is supplied.
   */
  value?: ReactNode;
  /** Replace the trigger — core's, or the kit's chip — with your own compact slot. */
  compact?: (props: CompactSlotProps) => ReactNode;
  /**
   * Keep the embedded tool mounted, hidden, while the panel is closed — for a
   * tool that loses state or re-fetches on every mount. Default `false`.
   */
  keepMounted?: boolean;
  /** Show core's close button. Default `true`; set `false` if the tool has its own. */
  closeButton?: boolean;
  /**
   * The frame's `min-height` in pixels. Default `240`. Stops a tool that sizes itself from its
   * container collapsing to nothing.
   */
  minHeight?: number;
  align?: ToolbarAlign;
  order?: number;
  priority?: number;
  hidden?: boolean;
  /** Inject the kit stylesheet for the chip `value` opts into. Default `true`. */
  injectStyles?: boolean;
  /** CSP nonce for that sheet. Wins over the `styleNonce` slot prop core forwards. */
  styleNonce?: string;
}

interface EmbedChipProps extends Pick<CompactSlotProps, "isPanelOpen" | "togglePanel"> {
  label: string;
  value: ReactNode;
  injectStyles: boolean;
  styleNonce: string | undefined;
}

function EmbedChip({
  label,
  value,
  injectStyles,
  styleNonce,
  isPanelOpen,
  togglePanel,
}: EmbedChipProps): ReactNode {
  useEffect(() => {
    if (injectStyles) ensureKitStyles(undefined, styleNonce);
  }, [injectStyles, styleNonce]);

  return (
    <button type="button" data-dtb-part="trigger" aria-expanded={isPanelOpen} onClick={togglePanel}>
      <Chip
        label={label}
        value={value}
        data-dtb-part="embed-chip"
        dotProps={{ "data-dtb-part": "embed-dot" }}
        labelProps={{ "data-dtb-part": "embed-label" }}
        valueProps={{ "data-dtb-part": "embed-value" }}
      />
    </button>
  );
}

interface EmbedFrameProps {
  render: (props: PanelSlotProps) => ReactNode;
  slot: PanelSlotProps;
  style: CSSProperties;
}

/** A component, not a call inside the slot, so `render()` runs only when the frame mounts. */
function EmbedFrame({ render, slot, style }: EmbedFrameProps): ReactNode {
  return (
    <div data-dtb-part="embed-frame" data-dtb-embed="" style={style}>
      {render(slot)}
    </div>
  );
}

/**
 * Builds an extension that hosts a third-party panel. Call it once, at module scope.
 *
 * ```tsx
 * import { embed } from "@nejcm/dev-toolbar/kit";
 * import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
 *
 * const queryDevtools = embed({
 *   id: "tanstack-query",
 *   label: "Query",
 *   keepMounted: true,
 *   render: ({ close }) => (
 *     <ReactQueryDevtoolsPanel client={queryClient} style={{ height: "100%" }} onClose={close} />
 *   ),
 * });
 * ```
 */
export function embed(options: EmbedOptions): DevToolbarExtension {
  const {
    id,
    label,
    render,
    value,
    compact,
    keepMounted = false,
    closeButton = true,
    minHeight = DEFAULT_MIN_HEIGHT,
    align = "start",
    order = 0,
    priority = 0,
    hidden,
    injectStyles = true,
    styleNonce: optionNonce,
  } = options;

  // The panel body's height is core's, so a tool that fills the frame tracks the resizer.
  const frameStyle: CSSProperties = { height: "100%", minHeight: `${minHeight}px` };

  return {
    id,
    label,
    contractVersion: TARGET_CONTRACT_VERSION,
    align,
    order,
    priority,
    keepMounted,
    closeButton,
    ...(hidden === undefined ? {} : { hidden }),

    // Omitted, not `undefined`: core renders its own trigger only for an extension with no
    // `compact`.
    ...(compact !== undefined
      ? { compact }
      : value !== undefined
        ? {
            compact: ({ isPanelOpen, togglePanel, styleNonce }: CompactSlotProps) => (
              <EmbedChip
                label={label}
                value={value}
                injectStyles={injectStyles}
                styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
                isPanelOpen={isPanelOpen}
                togglePanel={togglePanel}
              />
            ),
          }
        : {}),

    panel: (slot) => <EmbedFrame render={render} slot={slot} style={frameStyle} />,
  };
}
