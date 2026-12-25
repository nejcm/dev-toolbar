/**
 * `@nejcm/dev-toolbar/ext/flags`: feature-flag controls, including flags pinned in the bar.
 *
 * You own the flags: hand it what your application resolved, plus an adapter it calls when somebody
 * sets a local override. Without an adapter the panel is read-only.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [
 *   flags({
 *     // `value` is taken before local overrides.
 *     flags: () => catalogue.map((d) => ({ ...d, value: base[d.key] })),
 *     onOverride: (key, value) => {
 *       if (value === undefined) overrideStore.clear(key);
 *       else overrideStore.set(key, value);
 *     },
 *     promoted: { flagKey: "ui-facelift", label: "UI Facelift 2026" },
 *   }),
 * ];
 * ```
 *
 * Overrides are persisted and re-applied on the next mount, and `?dtb-flags=reset` drops them all
 * before they are applied. Call `readStoredOverrides()` before you render if you need them earlier.
 */
import {
  createFlagsRuntime,
  DEFAULT_RESET_PARAM,
  OVERRIDES_KEY,
  isFlagValue,
  promotionsOf,
  vetOverrides,
} from "./runtime";
import { writeClipboardTextOrThrow } from "../../runtime";
import { FlagsChip, FlagsPanel } from "./ui";
import {
  ALL_PRESETS,
  readInput,
  readStoredRecord,
  resolvePresentation,
  resolveStyleNonce,
  withSlotPreset,
} from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput, ResolvedCompactPresentation } from "@nejcm/dev-toolbar/kit";
import type { FlagsRuntimeOptions } from "./runtime";
import type { FlagReading, FlagValue, FlagView, FlagsInput, FlagsSnapshot } from "./types";
import type {
  CommandInputSchema,
  DevToolbarExtension,
  ExtensionRuntimeApi,
  ToolbarAlign,
  ToolbarCommand,
  ToolbarStorage,
} from "../../core/contract";

export interface FlagsOptions extends Pick<
  FlagsRuntimeOptions,
  | "flags"
  | "onOverride"
  | "onOverridesChange"
  | "pollMs"
  | "promoted"
  | "audience"
  | "redactOptions"
  | "resetParam"
  | "now"
> {
  /** Extension id. Default `"flags"`. */
  id?: string;
  /** Bar label, used by the error chip and the panel's accessible name. Default `"Flags"`. */
  label?: string;
  align?: ToolbarAlign;
  order?: number;
  /** Overflow collapse order. Default `60`, so a promoted flag outlasts the metrics chips. */
  priority?: number;
  hidden?: boolean;
  /** Keep the panel mounted after it closes, preserving the search box. Default `true`. */
  keepMounted?: boolean;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `FLAGS_CSS` yourself.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheet. Wins over the `styleNonce`
   * slot prop core forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * How the flags chip presents itself: a preset, your own icon, a render callback and an
   * accessible-name override. A promoted flag has its own {@link PromotedFlag.presentation}.
   */
  presentation?: CompactPresentationInput<FlagsSnapshot>;
}

/** Builds the extension. Call it once: the returned object owns the store and the override map. */
export function flags(options: FlagsOptions = {}): DevToolbarExtension {
  const {
    id = "flags",
    label = "Flags",
    align = "start",
    order = 0,
    priority = 60,
    hidden,
    keepMounted = true,
    injectStyles = true,
    styleNonce: optionNonce,
    presentation: presentationOption,
    resetParam = DEFAULT_RESET_PARAM,
    ...runtimeOptions
  } = options;

  // In the closure, because a `ReactNode` can't cross into the structurally compared store.
  const presentation = resolvePresentation(presentationOption);
  // By position in `promoted`: two entries can name the same key.
  const promotedPresentations = new Map<number, ResolvedCompactPresentation<FlagView>>();
  promotionsOf(runtimeOptions.promoted).forEach((promotion, index) => {
    promotedPresentations.set(index, resolvePresentation(promotion.presentation));
  });

  // Not in start(api): slot functions run before any effect fires.
  const runtime = createFlagsRuntime({ ...runtimeOptions, resetParam });

  // Rebuilt on every aggregation, so a flag added after mount gets a command. `peek()`, because the
  // store coalesces publishes and a lagging list would disagree with the panel.
  const setInput: CommandInputSchema = {
    fields: {
      key: {
        type: "string",
        required: true,
        description: "The flag's key, exactly as the catalogue spells it.",
      },
      value: {
        // No `null`: `applyOverride` refuses it for all but some variants.
        type: ["boolean", "string", "number"],
        description:
          "The value to force. Must match the flag's own type. `null` is refused " +
          "unless the flag is a variant whose `variants` include it. Omit this " +
          "field to clear the override — omission, not `null`, is what clears.",
      },
    },
  };

  /**
   * For an agent. The per-flag `flags.toggle.<key>` commands stay, because `/ext/command-menu`
   * skips commands that carry `input`.
   */
  const setCommand: ToolbarCommand<{ key: string; value?: FlagValue }> = {
    id: `${id}.set`,
    label: "Set a feature flag override",
    description:
      "Overrides one flag by key, in one call, without opening the panel. Refuses a " +
      "value of the wrong type rather than coercing it, and refuses a key the " +
      "catalogue does not list. Omit `value` to clear the override; `null` is a " +
      "value, accepted only by a variant flag that lists it.",
    group: "Flags",
    keywords: ["flag", "override", "set", "value"],
    input: setInput,
    run: (input) => {
      if (input === null || typeof input !== "object") {
        throw new Error("`flags.set` takes `{ key, value? }`.");
      }
      runtime.applyOverride(input.key, input.value);
    },
  };

  const perFlagCommands = (): ToolbarCommand[] =>
    runtime.store
      .peek()
      .flags.filter((view) => view.type === "boolean" && !view.orphaned)
      .map((view) => ({
        id: `${id}.toggle.${view.key}`,
        label: `Toggle flag: ${view.label}`,
        group: "Flags",
        keywords: ["flag", "override", view.key],
        run: () => runtime.toggle(view.key),
      }));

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

    compact: ({ isOverflowed, isPanelOpen, preset, togglePanel, openPanel, styleNonce }) => (
      <FlagsChip
        runtime={runtime}
        label={label}
        presentation={withSlotPreset(presentation, preset)}
        promotedPresentations={
          preset === undefined
            ? promotedPresentations
            : new Map(
                [...promotedPresentations].map(([index, promotedPresentation]) => [
                  index,
                  withSlotPreset(promotedPresentation, preset),
                ]),
              )
        }
        isOverflowed={isOverflowed}
        isPanelOpen={isPanelOpen}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
        onToggle={togglePanel}
        onOpen={openPanel}
      />
    ),

    diagnostics: () => runtime.diagnostics(),

    panel: ({ styleNonce }) => (
      <FlagsPanel
        runtime={runtime}
        label={label}
        resetParam={resetParam}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    commands: () => [
      setCommand,
      ...perFlagCommands(),
      {
        id: `${id}.clearOverrides`,
        label: "Clear all local flag overrides",
        group: "Flags",
        keywords: ["reset", "revert", "override"],
        run: () => runtime.clearAll(),
      },
      {
        id: `${id}.copyRecipe`,
        label: "Copy flag override recipe",
        group: "Flags",
        keywords: ["clipboard", "share", "override"],
        // The redacted snapshot the panel renders, so this can't bypass masking.
        run: async () => {
          await writeClipboardTextOrThrow(runtime.recipeText());
        },
      },
      {
        id: `${id}.copyJson`,
        label: "Copy flag overrides as JSON",
        group: "Flags",
        keywords: ["diagnostics", "json", "override"],
        run: async () => {
          await writeClipboardTextOrThrow(JSON.stringify(runtime.diagnostics(), null, 2));
        },
      },
      {
        id: `${id}.refresh`,
        label: "Re-read feature flags",
        group: "Flags",
        keywords: ["reload", "refresh"],
        run: () => runtime.refresh(),
      },
    ],
  };
}

export interface ReadStoredOverridesOptions {
  /** The `instanceId` you pass to `<DevToolbar>`. Default `"default"`. */
  instanceId?: string;
  /** The extension id you passed to `flags()`. Default `"flags"`. */
  id?: string;
  /** Storage to read. Default `localStorage`. */
  storage?: ToolbarStorage;
  /** Reset query parameter, matching what you passed to `flags()`. `null` disables it. */
  resetParam?: string | null;
  /** The catalogue, to vet the map as `start()` does. Omit it and the map is returned as parsed. */
  flags?: FlagsInput;
}

/**
 * Reads the persisted override map without mounting anything, so your first paint can agree with
 * the panel. Returns `{}` while `?dtb-flags=reset` is in the URL.
 */
export function readStoredOverrides(
  options: ReadStoredOverridesOptions = {},
): Record<string, FlagValue> {
  const {
    instanceId = "default",
    id = "flags",
    storage,
    resetParam = DEFAULT_RESET_PARAM,
    flags,
  } = options;
  const parsed = readStoredRecord(
    { instanceId, extensionId: id, key: OVERRIDES_KEY, storage, resetParam },
    isFlagValue,
  );
  if (flags === undefined) return parsed;
  // `vetOverrides` returns a null-prototype map, which must not cross the public API.
  return { ...vetOverrides(parsed, readCatalogue(flags)) };
}

// Like the runtime's `readFlags()`, a throwing or non-array catalogue vets nothing out.
function readCatalogue(flags: FlagsInput): readonly FlagReading[] {
  try {
    const value = readInput(flags);
    return Array.isArray(value) ? (value as readonly FlagReading[]) : [];
  } catch (error) {
    console.error(
      "[dev-toolbar/ext/flags] the flags getter passed to readStoredOverrides() threw. " +
        "Returning the stored map unvetted.",
      error,
    );
    return [];
  }
}

export { FLAGS_CSS, ensureFlagsStyles } from "./css";
export {
  createFlagsRuntime,
  DEFAULT_RESET_PARAM,
  OVERRIDES_KEY,
  parseOverrides,
  resetRequested,
  vetOverrides,
} from "./runtime";
export type { FlagsRuntime, FlagsRuntimeOptions } from "./runtime";
export { formatValue, inferType, matchesQuery, parseValue, severityFor } from "./types";
export type {
  FeatureFlagDefinition,
  FlagReading,
  FlagSeverity,
  FlagSource,
  FlagType,
  FlagValue,
  FlagView,
  FlagsInput,
  FlagsSnapshot,
  PromotedFlag,
  ReloadBehavior,
} from "./types";
