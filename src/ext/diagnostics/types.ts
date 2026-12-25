/** How the snapshot is rendered for copying and downloading. */
export type SnapshotFormat = "markdown" | "json";

export const SNAPSHOT_FORMATS: readonly SnapshotFormat[] = ["markdown", "json"];

/**
 * Whether one `PerformanceObserver` entry type is observed, and if not, why. Counts are `number
 *
 * null` because "none occurred" and "can't tell" are opposite claims.
 */
export type SupportState =
  /** Being observed. The counts mean what they say. */
  | "supported"
  /** The browser has `PerformanceObserver` and does not offer this entry type. */
  | "unsupported"
  /** There is no `PerformanceObserver` here at all (old browser, jsdom, Node). */
  | "unavailable"
  /** `observe()` threw for this type. The message is in the note. */
  | "failed"
  /** Was being observed until the extension was torn down. */
  | "stopped";

export interface LongTaskReport {
  support: SupportState;
  /** Tasks in the rolling window. `null` unless `support` is `"supported"`. */
  count: number | null;
  /** Sum of every task's duration, ms. `null` unless observed. */
  totalDurationMs: number | null;
  /** Sum of `duration - 50` over the window, ms — time beyond the 50ms long-task threshold. `null` unless observed. */
  totalBlockingMs: number | null;
  worst: LongTaskSample | null;
  /** Most recent first, capped. Empty when nothing was observed. */
  recent: LongTaskSample[];
  /** Always populated. Says what the numbers mean, or why there are none. */
  note: string;
}

export interface LongTaskSample {
  /** `performance.now()` origin, ms. */
  startTime: number;
  durationMs: number;
  /** `TaskAttributionTiming` as one redacted line, or `null`. */
  attribution: string | null;
}

export interface InteractionReport {
  support: SupportState;
  /**
   * Interactions in the window, grouped by non-zero `interactionId` like INP. Entries with id 0
   * stay in `eventCount` only. Engines without the field count one entry as one interaction. `null`
   * unless `support` is `"supported"`.
   */
  count: number | null;
  /** Interactions whose longest entry reaches `slowInteractionMs`; `null` unless observed. */
  slowCount: number | null;
  /** Raw `event` entries in the window, before grouping; `null` unless observed. */
  eventCount: number | null;
  /** Longest entry in the worst interaction, ms, INP's per-interaction duration. */
  worstDurationMs: number | null;
  /** The event type of that entry, e.g. `"pointerdown"`. */
  worstType: string | null;
  note: string;
}

export interface LayoutShiftReport {
  support: SupportState;
  /** Shifts not attributed to recent input. `null` unless observed. */
  count: number | null;
  /** Sum of shift scores over the window. `null` unless observed. */
  total: number | null;
  worst: number | null;
  note: string;
}

export interface ResponsivenessReport {
  /** The rolling window every count above is measured over, ms. */
  windowMs: number;
  /** How long this extension has been observing, ms. */
  observedForMs: number;
  longTasks: LongTaskReport;
  interactions: InteractionReport;
  layoutShifts: LayoutShiftReport;
}

/**
 * What the browser can answer about itself. `null` means "not told", never zero. `url` and
 * `referrer` are redacted.
 */
export interface PageReport {
  url: string | null;
  referrer: string | null;
  userAgent: string | null;
  language: string | null;
  timeZone: string | null;
  viewport: string | null;
  devicePixelRatio: number | null;
  online: boolean | null;
  visibility: string | null;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  domElements: number | null;
  navigation: NavigationReport | null;
}

export interface NavigationReport {
  type: string | null;
  responseEndMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
}

/** Core's three statuses, plus one for data that `JSON.stringify` refuses, such as a `BigInt`. */
export type ContributionStatus = "ok" | "absent" | "failed" | "unserialisable";

export interface DiagnosticContribution {
  id: string;
  label: string;
  status: ContributionStatus;
  /** Redacted, and known to survive `JSON.stringify`. Only when `status` is `"ok"`. */
  data?: unknown;
  /** Only when `status` is `"failed"` or `"unserialisable"`. */
  error?: string;
}

/**
 * One line per thing the snapshot could not say. Repeats `contributions` on purpose: a summary
 * buried in the detail goes unread.
 */
export interface DiagnosticOmission {
  id: string;
  label: string;
  reason: string;
}

/* -------------------------------------------------------------------------- */

export type ConsoleTailSource =
  | "console.error"
  | "console.warn"
  | "window.error"
  | "unhandledrejection";

export type ConsoleTailLevel = "error" | "warn";

/** Live event totals for the chip. Counts events, not grouped entries. */
export interface ConsoleTailCounts {
  errors: number;
  warnings: number;
}

/** Statuses that never watched report `null` counts, not zero. */
export type ConsoleTailStatus =
  /** Patched and listening. The counts mean what they say. */
  | "capturing"
  /** Turned off — `console: false`, or every source individually disabled. */
  | "disabled"
  /**
   * Nothing here can be watched: there was no `console` or `window`, or the page has since replaced
   * the patched method. Nothing is re-patched automatically.
   */
  | "unavailable"
  /** `start(api)` has not run yet. Nothing has been captured. */
  | "pending"
  /** Was capturing, no longer is — the toolbar tore this extension down. */
  | "stopped";

/** One grouped message. Repeats from the same source share an entry and bump `count`. */
export interface ConsoleTailEntry {
  source: ConsoleTailSource;
  level: ConsoleTailLevel;
  /** Redacted argument by argument, before they were joined. */
  message: string;
  /**
   * Redacted, then capped. `null` when there was no usable stack, when `maxStackChars` is `0`, or
   * when masking threw.
   */
  stack: string | null;
  /** How many times this message was seen. `1` for a message seen once. */
  count: number;
  /** Clock reading at the first and most recent occurrence, ms. */
  firstAt: number;
  lastAt: number;
}

export interface ConsoleTailReport {
  status: ConsoleTailStatus;
  /** Always populated. Says what the numbers mean, or why there are none. */
  note: string;
  /**
   * The sources being watched at the moment of the report. Empty unless `status` is `"capturing"`.
   */
  watching: readonly ConsoleTailSource[];
  /** Every error-level event seen, grouped repeats included. `null` unless observed. */
  errors: number | null;
  /** Every warn-level event seen, grouped repeats included. `null` unless observed. */
  warnings: number | null;
  /** Distinct messages pushed out of the ring by newer ones. `null` unless observed. */
  dropped: number | null;
  /** True when a `limit` left retained entries out. */
  truncated: boolean;
  /** Newest first. */
  entries: ConsoleTailEntry[];
}

export function describeTail(
  status: ConsoleTailStatus,
  watching: readonly ConsoleTailSource[] = [],
): string {
  switch (status) {
    case "capturing":
      return `Captured from ${watching.join(", ")}. console.log is never captured.`;
    case "disabled":
      return "Console capture is off, so this is unknown — not zero. Pass `console: true`-shaped options to /ext/diagnostics to turn it back on.";
    case "unavailable":
      return "Nothing here is being watched — there is no console or window to patch, or the console this tail patched is no longer the live one. Anything not captured is unknown, not zero.";
    case "pending":
      return "The toolbar has not started this extension yet, so nothing has been captured — this is unknown, not zero.";
    case "stopped":
      return "Capture has stopped — the toolbar tore this extension down. Anything after that point is unknown, not zero.";
  }
}

export interface DiagnosticSnapshot {
  /** ISO 8601, wall clock. */
  generatedAt: string;
  toolbar: {
    contractVersion: number;
    /** This extension's own id, so a second instance is identifiable. */
    capturedBy: string;
    /** Whether the cross-extension roster could be read. `false` before `start(api)` has run. */
    gathered: boolean;
  };
  page: PageReport;
  responsiveness: ResponsivenessReport;
  /**
   * Window errors, unhandled rejections, `console.error` and `console.warn`, grouped and redacted.
   */
  console: ConsoleTailReport;
  /** Consumer-supplied `app` / `session` context, redacted. `null` when none. */
  app: unknown;
  /** One per present, non-hidden extension, plus one per consumer `source`. */
  contributions: DiagnosticContribution[];
  /** Everything above whose status is not `"ok"`. Never elided. */
  omissions: DiagnosticOmission[];
}

export interface DiagnosticsSnapshotState {
  /** Increments on every capture. The store's change signal. */
  revision: number;
  /** `null` until the first capture. */
  snapshot: DiagnosticSnapshot | null;
  /** `performance.now()` of the last capture. */
  capturedAt: number | null;
  /**
   * Seen so far, live, not as of the last capture. `0` while capture is off, unlike the snapshot's
   * `console.errors`, which is `null`.
   */
  errors: number;
  warnings: number;
}

/**
 * What a `presentation` callback is told about the bar control. Not `DiagnosticsSnapshotState`,
 * because a field here can never be renamed without breaking a consumer.
 */
export interface DiagnosticsBarView {
  /** Whether a snapshot has been captured. The dot's and the value's binary state. */
  captured: boolean;
  /** How many things the last capture could not include. */
  omissions: number;
  /** Errors seen so far — live, not as of the last capture, like the badge. */
  errors: number;
  /** Warnings seen so far, on the same live basis. */
  warnings: number;
}

/** A consumer-supplied section, treated exactly like an extension contribution. */
export interface DiagnosticSource {
  id: string;
  label?: string;
  read(): unknown;
}

export const NO_SNAPSHOT: DiagnosticsSnapshotState = {
  revision: 0,
  snapshot: null,
  capturedAt: null,
  errors: 0,
  warnings: 0,
};

export function describeSupport(state: SupportState, entryType: string, detail?: string): string {
  switch (state) {
    case "supported":
      return `Observed via PerformanceObserver ("${entryType}").`;
    case "unsupported":
      return `This browser does not report "${entryType}" entries, so this is unknown — not zero.`;
    case "unavailable":
      return "There is no PerformanceObserver here, so this is unknown — not zero.";
    case "failed":
      return `Observing "${entryType}" failed${detail === undefined ? "" : `: ${detail}`}. This is unknown — not zero.`;
    case "stopped":
      return `Observation of "${entryType}" has stopped — the toolbar tore this extension down. Anything after that point is unknown — not zero.`;
  }
}
