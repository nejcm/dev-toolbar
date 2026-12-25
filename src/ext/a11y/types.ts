import type { Severity } from "@nejcm/dev-toolbar/kit";

export const A11Y_MARKER = "[dev-toolbar/ext/a11y]";

/** axe's own four impact levels, worst first. */
export type Impact = "critical" | "serious" | "moderate" | "minor";

export const IMPACTS: readonly Impact[] = ["critical", "serious", "moderate", "minor"];

export const IMPACT_SEVERITY: Readonly<Record<Impact, Severity>> = {
  critical: "bad",
  serious: "bad",
  moderate: "warn",
  minor: "warn",
};

export type ScanStatus =
  /** axe-core is not installed, or its module failed to load. */
  | "unsupported"
  /** No scan result is held. Says nothing about axe itself: see `A11ySnapshot.axeLoaded`. */
  | "pending"
  | "ok"
  /** A scan ran and threw. `A11yReport.error` says what. */
  | "failed";

/**
 * The part of axe-core this extension uses. Structural, because an `import type` would break
 * typecheck for a consumer without the optional peer.
 */
export interface AxeLike {
  readonly version?: string;
  run(context?: unknown, options?: unknown): Promise<unknown>;
}

export interface A11yNodeView {
  /**
   * The selector, masked for display. Frame steps are space-separated; a step inside an open shadow
   * root is joined to its host with ` >> `.
   */
  target: string;
  /** axe's HTML snippet, attribute values masked. */
  html: string;
  summary: string | null;
}

export interface A11yViolationView {
  rule: string;
  impact: Impact;
  help: string;
  helpUrl: string | null;
  tags: readonly string[];
  /** Elements axe flagged, of which `nodes` may be the first few. */
  nodeCount: number;
  nodes: readonly A11yNodeView[];
  /** `nodes.length < nodeCount`. */
  truncated: boolean;
}

export interface A11yGroupView {
  impact: Impact;
  count: number;
  violations: readonly A11yViolationView[];
}

/** One scan, already redacted, as the panel renders it and `diagnostics()` returns it. */
export interface A11yReport {
  status: ScanStatus;
  running: boolean;
  /** ISO timestamp of the last completed scan. */
  at: string | null;
  durationMs: number | null;
  axeVersion: string | null;
  /** Why axe is unavailable, when it is. */
  unsupportedReason: string | null;
  /** Why the last scan failed, when it did. */
  error: string | null;
  /** Violated rules. Not elements — see `nodeTotal`. */
  total: number;
  counts: Readonly<Record<Impact, number>>;
  /** Elements across every violation. */
  nodeTotal: number;
  passes: number | null;
  incomplete: number | null;
  /** Non-empty impact groups, worst first. */
  groups: readonly A11yGroupView[];
  /** `selectionKey()` of the highlighted element, or `null`. */
  selected: string | null;
  /** Scans completed since mount. */
  scans: number;
}

export interface RectLike {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface A11yHighlightView {
  key: string;
  rect: RectLike;
  label: string;
  impact: Impact;
}

export interface A11ySnapshot {
  /** Bumped on every publish. */
  revision: number;
  report: A11yReport;
  /** Viewport geometry for the selected element, re-measured on scroll and resize. */
  highlight: readonly A11yHighlightView[];
  /**
   * axe has been imported and exposes `run()`. Under `loadOn: "scan"`, a report can be `"pending"`
   * before that.
   */
  axeLoaded: boolean;
}

export const NO_COUNTS: Readonly<Record<Impact, number>> = {
  critical: 0,
  serious: 0,
  moderate: 0,
  minor: 0,
};

export function emptyReport(status: ScanStatus, reason?: string): A11yReport {
  return {
    status,
    running: false,
    at: null,
    durationMs: null,
    axeVersion: null,
    unsupportedReason: reason ?? null,
    error: null,
    total: 0,
    counts: NO_COUNTS,
    nodeTotal: 0,
    passes: null,
    incomplete: null,
    groups: [],
    selected: null,
    scans: 0,
  };
}

export function worstImpact(counts: Readonly<Record<Impact, number>>): Impact | null {
  return IMPACTS.find((impact) => counts[impact] > 0) ?? null;
}

export function selectionKey(rule: string, index: number): string {
  return `${rule}#${index}`;
}

export function isImpact(value: unknown): value is Impact {
  return IMPACTS.includes(value as Impact);
}
