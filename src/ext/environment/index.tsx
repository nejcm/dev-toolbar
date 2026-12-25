/**
 * `@nejcm/dev-toolbar/ext/environment`: environment, build and signed-in user context. You supply
 * it all; only route, viewport and connection are read from the browser, and those rows are
 * labelled `detected`.
 *
 * Every value is redacted on the way in, and a changed row is tagged `masked`. For a restricted
 * view pass `fields`, or leave the extension out of the array.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [
 *   environment({ context: { environment: "staging", release: __RELEASE__, commit: __COMMIT__ } }),
 * ];
 * ```
 */
import { writeClipboardTextOrThrow } from "../../runtime";
import { createEnvironmentRuntime } from "./runtime";
import { EnvironmentChip, EnvironmentPanel } from "./ui";
import {
  ALL_PRESETS,
  resolvePresentation,
  resolveStyleNonce,
  withSlotPreset,
} from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput } from "@nejcm/dev-toolbar/kit";
import type { EnvironmentContextInput, EnvironmentRuntimeOptions } from "./runtime";
import type { EnvironmentSnapshot } from "./types";
import type { DevToolbarExtension, ExtensionRuntimeApi, ToolbarAlign } from "../../core/contract";

export interface EnvironmentOptions extends Pick<
  EnvironmentRuntimeOptions,
  "pollMs" | "fields" | "detect" | "maskPii" | "redactOptions"
> {
  /** Extension id. Default `"environment"`. */
  id?: string;
  /** Bar label, used by the chip and its accessible name. Default `"Environment"`. */
  label?: string;
  align?: ToolbarAlign;
  order?: number;
  priority?: number;
  hidden?: boolean;
  /** What you know. An object, a function re-read every `pollMs`, or a store. */
  context?: EnvironmentContextInput;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `ENVIRONMENT_CSS` yourself.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheet. Wins over the `styleNonce`
   * slot prop core forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * How the bar control presents itself: a preset, your own icon, a render callback and an
   * accessible-name override. Callbacks see the redacted `EnvironmentSnapshot`.
   *
   * Presets paint the short word `"env"`; `label` stays the accessible name. Use
   * `kindLabel(snapshot)` to paint the same value a preset would.
   */
  presentation?: CompactPresentationInput<EnvironmentSnapshot>;
}

/** Builds the extension. Call it once: the returned object owns the store and its listeners. */
export function environment(options: EnvironmentOptions = {}): DevToolbarExtension {
  const {
    id = "environment",
    label = "Environment",
    align = "start",
    order = 0,
    priority = 0,
    hidden,
    injectStyles = true,
    styleNonce: optionNonce,
    context,
    pollMs,
    fields,
    detect,
    maskPii,
    redactOptions,
    presentation: presentationOption,
  } = options;

  const presentation = resolvePresentation(presentationOption);

  // Not in start(api): slot functions run before any effect fires.
  const runtime = createEnvironmentRuntime({
    context,
    pollMs,
    fields,
    detect,
    maskPii,
    redactOptions,
  });

  return {
    id,
    label,
    contractVersion: 2,
    align,
    order,
    priority,
    presets: ALL_PRESETS,
    ...(hidden === undefined ? {} : { hidden }),

    start(api: ExtensionRuntimeApi) {
      return runtime.start(api);
    },

    compact: ({ isOverflowed, isPanelOpen, preset, togglePanel, styleNonce }) => (
      <EnvironmentChip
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

    diagnostics: () => runtime.diagnostics(),

    panel: ({ styleNonce }) => (
      <EnvironmentPanel
        runtime={runtime}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    commands: [
      {
        id: `${id}.copy`,
        label: "Copy environment summary",
        group: "Environment",
        keywords: ["release", "commit", "clipboard", "context"],
        // The redacted snapshot the panel renders, so this can't bypass masking.
        run: async () => {
          await writeClipboardTextOrThrow(runtime.snapshotText());
        },
      },
      {
        id: `${id}.copyJson`,
        label: "Copy environment context as JSON",
        group: "Environment",
        keywords: ["diagnostics", "json", "context"],
        run: async () => {
          await writeClipboardTextOrThrow(JSON.stringify(runtime.diagnostics(), null, 2));
        },
      },
      {
        id: `${id}.refresh`,
        label: "Re-read environment context",
        group: "Environment",
        keywords: ["reload", "refresh"],
        run: () => runtime.refresh(),
      },
    ],
  };
}

export { ENVIRONMENT_CSS, ensureEnvironmentStyles } from "./css";
export { createEnvironmentRuntime, maskEmails } from "./runtime";
export type {
  EnvironmentContextInput,
  EnvironmentRuntime,
  EnvironmentRuntimeOptions,
} from "./runtime";
export { FIELD_SPECS, GROUP_LABELS, kindLabel, severityForKind } from "./types";
export type {
  EnvironmentContext,
  EnvironmentFieldId,
  EnvironmentFieldView,
  EnvironmentGroup,
  EnvironmentKind,
  EnvironmentSeverity,
  EnvironmentSnapshot,
  ImpersonationContext,
} from "./types";
