/**
 * `@nejcm/dev-toolbar/ext/diagnostics`: a diagnostic snapshot for bug reports, plus long-task and
 * responsiveness data.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [
 *   metrics(),
 *   diagnostics({ app: () => ({ release: __RELEASE__, userId: session.userId }) }),
 * ];
 * ```
 *
 * Nothing leaves the machine until copy or download is pressed, and the panel shows exactly that
 * text first. Redaction matches key and value shapes, so a credential under an innocent key can
 * survive: read the text before you send it.
 */
import { createDiagnosticsRuntime } from "./runtime";
import { DiagnosticsChip, DiagnosticsPanel } from "./ui";
import {
  ALL_PRESETS,
  resolvePresentation,
  resolveStyleNonce,
  withSlotPreset,
} from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput } from "@nejcm/dev-toolbar/kit";
import type { DiagnosticsRuntimeOptions } from "./runtime";
import type {
  AnyToolbarCommand,
  DevToolbarExtension,
  ExtensionRuntimeApi,
  ToolbarAlign,
  ToolbarCommand,
} from "../../core/contract";
import type { ConsoleTailReport, DiagnosticSnapshot, DiagnosticsBarView } from "./types";

export interface DiagnosticsOptions extends Omit<DiagnosticsRuntimeOptions, "id"> {
  /** Extension id. Default `"diagnostics"`. */
  id?: string;
  /** Bar label, used by the error chip and the panel's accessible name. Default `"Diagnostics"`. */
  label?: string;
  align?: ToolbarAlign;
  order?: number;
  /**
   * Overflow collapse order. Default `10`, low: a snapshot is something you go looking for once.
   */
  priority?: number;
  hidden?: boolean;
  /**
   * Keep the panel mounted after it closes. Default `false`; the captured snapshot survives either
   * way.
   */
  keepMounted?: boolean;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `DIAGNOSTICS_CSS` yourself.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheet. Wins over the `styleNonce`
   * slot prop core forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * How the bar control presents itself: a preset, your own icon, a render callback and an
   * accessible-name override.
   *
   * Presets paint the short word `"diagnostics"`; `label` stays the overflow and accessible name.
   * The error and warning badge always renders.
   */
  presentation?: CompactPresentationInput<DiagnosticsBarView>;
}

/**
 * Builds the extension. Call it once: the returned object owns the store and the
 * `PerformanceObserver`s.
 */
export function diagnostics(options: DiagnosticsOptions = {}): DevToolbarExtension {
  const {
    id = "diagnostics",
    label = "Diagnostics",
    align = "end",
    order = 10,
    priority = 10,
    hidden,
    keepMounted = false,
    injectStyles = true,
    styleNonce: optionNonce,
    presentation: presentationOption,
    ...runtimeOptions
  } = options;

  const presentation = resolvePresentation(presentationOption);

  // Not in start(api): slot functions run before any effect fires.
  const runtime = createDiagnosticsRuntime({ ...runtimeOptions, id });

  // Only while the tail is capturing: a command that can only answer "turned off" is worse than an
  // absent one.
  const consoleCommands: AnyToolbarCommand[] =
    runtime.tail(0).status === "disabled"
      ? []
      : [
          {
            id: `${id}.console.export`,
            label: "Export the console error tail",
            description:
              "Returns what went wrong on the way here: `window` errors, unhandled " +
              "rejections and patched `console.error`/`console.warn`, newest first. " +
              "Repeats of one message share an entry and raise its `count`, so a render " +
              "loop is one row with a number on it. `console.log` is never captured. " +
              "Every message was masked argument by argument as it was captured — object " +
              "arguments walked by `redact()`, strings matched by value shape and every " +
              "URL in them masked — and this is the same report the snapshot carries, not " +
              "a second, rawer copy of it. A stack is included where there was one, " +
              "scanned for known credential shapes before the length cap. Headers " +
              "are included; a Digest match masks the remaining stack. " +
              "`errors`, `warnings` and `dropped` are `null` rather than `0` when nothing " +
              "was being watched. Omit `limit` for every retained entry.",
            group: "Diagnostics",
            keywords: ["console", "errors", "warnings", "tail", "export", "bug", "report"],
            input: {
              fields: {
                limit: {
                  type: "number",
                  description: "Keep only the newest N grouped entries. Omit for all of them.",
                },
              },
            },
            run: (input) => {
              const { limit } = input ?? {};
              if (limit !== undefined && (typeof limit !== "number" || !Number.isFinite(limit))) {
                throw new Error("`limit` must be a finite number.");
              }
              return runtime.tail(limit);
            },
          } satisfies ToolbarCommand<{ limit?: number } | void, ConsoleTailReport>,
          {
            id: `${id}.console.clear`,
            label: "Clear the console error tail",
            description:
              "Drops every captured message and zeroes the counters on the chip. " +
              "Capture continues; the next error starts a fresh tail. Nothing else " +
              "in the snapshot is affected.",
            group: "Diagnostics",
            keywords: ["console", "errors", "clear", "reset", "tail"],
            run: () => runtime.clearTail(),
          } satisfies ToolbarCommand,
        ];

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

    compact: ({ isOverflowed, isPanelOpen, preset, togglePanel, styleNonce }) => (
      <DiagnosticsChip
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
      <DiagnosticsPanel
        runtime={runtime}
        label={label}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    /**
     * A summary, never the snapshot: the snapshot is built from `api.getDiagnostics()`, so
     * returning it here would nest every capture in the next.
     */
    diagnostics: () => runtime.summary(),

    /**
     * `capture` freezes state for reading later. The copy and download commands re-capture rather
     * than reuse a stale snapshot.
     */
    commands: [
      /**
       * Resolves the captured, already-redacted snapshot, for a caller not looking at the panel.
       */
      {
        id: `${id}.capture`,
        label: "Capture a diagnostic snapshot",
        description:
          "Freezes the current state — page facts, long tasks, and every extension's " +
          "contribution — and resolves the captured snapshot. Already redacted.",
        group: "Diagnostics",
        keywords: ["debug", "report", "bug", "snapshot", "longtask"],
        run: () => runtime.capture(),
      } satisfies ToolbarCommand<void, DiagnosticSnapshot>,
      {
        id: `${id}.copy`,
        label: "Copy diagnostic snapshot (Markdown)",
        group: "Diagnostics",
        keywords: ["debug", "report", "bug", "clipboard", "markdown"],
        run: async () => {
          runtime.capture();
          await runtime.copyOrThrow("markdown");
        },
      },
      {
        id: `${id}.copyJson`,
        label: "Copy diagnostic snapshot (JSON)",
        group: "Diagnostics",
        keywords: ["debug", "report", "bug", "clipboard", "json"],
        run: async () => {
          runtime.capture();
          await runtime.copyOrThrow("json");
        },
      },
      {
        id: `${id}.download`,
        label: "Download diagnostic snapshot (JSON)",
        group: "Diagnostics",
        keywords: ["debug", "report", "bug", "file", "save", "json"],
        // Must throw on failure: the palette has no other feedback channel.
        run: () => {
          runtime.capture();
          if (!runtime.download("json")) {
            throw new Error(
              "Downloads are unavailable here. Copy the snapshot from the panel instead.",
            );
          }
        },
      },
      ...consoleCommands,
    ],
  };
}

export {
  FORMAT_KEY,
  TARGET_CONTRACT_VERSION,
  countMasked,
  countOccurrences,
  createDiagnosticsRuntime,
  renderJson,
  renderMarkdown,
  startDownload,
} from "./runtime";
export type {
  AppContextInput,
  DiagnosticsRuntime,
  DiagnosticsRuntimeOptions,
  Revoker,
} from "./runtime";
export { DIAGNOSTICS_CSS, ensureDiagnosticsStyles } from "./css";
export { LONG_TASK_THRESHOLD_MS, createResponsivenessMonitor } from "./responsiveness";
export type { ResponsivenessMonitor, ResponsivenessOptions } from "./responsiveness";
export { DEFAULT_MESSAGE_CHARS, DEFAULT_STACK_CHARS, DEFAULT_TAIL_SIZE } from "./console";
export type { ConsoleTail, ConsoleTailDeps, ConsoleTailOptions } from "./console";
export { createConsoleTail } from "./console";
export { NO_SNAPSHOT, SNAPSHOT_FORMATS, describeSupport, describeTail } from "./types";
export type {
  ConsoleTailCounts,
  ConsoleTailEntry,
  ConsoleTailLevel,
  ConsoleTailReport,
  ConsoleTailSource,
  ConsoleTailStatus,
  ContributionStatus,
  DiagnosticContribution,
  DiagnosticOmission,
  DiagnosticSnapshot,
  DiagnosticSource,
  DiagnosticsBarView,
  DiagnosticsSnapshotState,
  InteractionReport,
  LayoutShiftReport,
  LongTaskReport,
  LongTaskSample,
  NavigationReport,
  PageReport,
  ResponsivenessReport,
  SnapshotFormat,
  SupportState,
} from "./types";
