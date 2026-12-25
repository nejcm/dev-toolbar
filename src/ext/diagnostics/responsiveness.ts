/**
 * Long-task and responsiveness observation. No engine supports all three entry types reliably, so
 * every count is `number
 *
 * null`: a false zero would close a line of investigation.
 */
import { createRingBuffer, describeError, redact, redactUrl } from "../../runtime";
import type { RedactOptions, RingBuffer } from "../../runtime";
import { describeSupport } from "./types";
import type {
  InteractionReport,
  LayoutShiftReport,
  LongTaskReport,
  LongTaskSample,
  ResponsivenessReport,
  SupportState,
} from "./types";

/** The Long Tasks specification's threshold. */
export const LONG_TASK_THRESHOLD_MS = 50;

export interface ResponsivenessOptions {
  /** Rolling window every count is measured over, ms. Default `60000`. */
  windowMs?: number;
  /** Samples retained per entry type. Default `120`. For `event`, non-zero ids share one slot. */
  historySize?: number;
  /** Long tasks listed in `recent`. Default `5`. */
  recentSize?: number;
  /** An `event` entry longer than this counts as slow, ms. Default `200`. */
  slowInteractionMs?: number;
  /** Clock. Default `performance.now()`, falling back to `Date.now()`. */
  now?: () => number;
  /** Applied to every foreign string the monitor keeps: attribution and observer failures. */
  redactOptions?: RedactOptions;
}

export interface ResponsivenessMonitor {
  /** Idempotent: calling it twice does not double-observe. */
  start(): void;
  stop(): void;
  reset(): void;
  report(): ResponsivenessReport;
  /** Test seam: feed entries without a real `PerformanceObserver`. */
  ingest(entryType: string, entries: readonly unknown[]): void;
  /** Test seam: what `observe()` actually achieved, per entry type. */
  readonly support: Readonly<Record<string, SupportState>>;
}

interface TimedSample {
  at: number;
  value: number;
  label?: string;
  attribution?: string | null;
  /**
   * `PerformanceEventTiming.interactionId`: non-zero groups entries; `0` means no interaction
   * (per the Event Timing spec, most non-pointer/key events); `undefined` means the engine does
   * not report it.
   */
  interactionId?: number;
  /** Raw `event` entries folded into this sample; `1` for ungrouped samples and other rings. */
  entries?: number;
}

/** A throw here would cost the whole snapshot, not just this section. */
const defaultNow = (): number => {
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
  } catch {}
  try {
    return Date.now();
  } catch {
    return 0;
  }
};

const LONG_TASK = "longtask";
const EVENT = "event";
const LAYOUT_SHIFT = "layout-shift";

interface EntryLike {
  startTime?: unknown;
  duration?: unknown;
  name?: unknown;
  value?: unknown;
  hadRecentInput?: unknown;
  attribution?: unknown;
  interactionId?: unknown;
}

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const part = (value: string, options: RedactOptions | undefined): string => {
  try {
    return redact(value, options);
  } catch {
    return "[unreadable]";
  }
};

/**
 * `TaskAttributionTiming` as one line, or `null`. Each field is masked before the join: `redact()`
 * would find nothing in the assembled sentence.
 */
function describeAttribution(raw: unknown, options: RedactOptions | undefined): string | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const first = raw[0] as {
    name?: unknown;
    containerType?: unknown;
    containerName?: unknown;
    containerId?: unknown;
    containerSrc?: unknown;
  } | null;
  if (first === null || typeof first !== "object") return null;
  const parts: string[] = [];
  if (typeof first.containerType === "string" && first.containerType !== "") {
    parts.push(part(first.containerType, options));
  } else if (typeof first.name === "string" && first.name !== "") {
    parts.push(part(first.name, options));
  }
  if (typeof first.containerId === "string" && first.containerId !== "") {
    parts.push(`#${part(first.containerId, options)}`);
  }
  if (typeof first.containerName === "string" && first.containerName !== "") {
    parts.push(`[name=${part(first.containerName, options)}]`);
  }
  if (typeof first.containerSrc === "string" && first.containerSrc !== "") {
    parts.push(redactUrl(first.containerSrc, options));
  }
  return parts.length === 0 ? null : parts.join(" ");
}

export function createResponsivenessMonitor(
  options: ResponsivenessOptions = {},
): ResponsivenessMonitor {
  const {
    windowMs = 60_000,
    historySize = 120,
    recentSize = 5,
    slowInteractionMs = 200,
    now = defaultNow,
    redactOptions,
  } = options;

  const longTasks = createRingBuffer<TimedSample>(historySize);
  const interactions = createRingBuffer<TimedSample>(historySize);
  const shifts = createRingBuffer<TimedSample>(historySize);
  /** So later entries fold into one slot. Removed on eviction. */
  const byInteractionId = new Map<number, TimedSample>();
  /** Latest `at` each ring has evicted: inside the window, that ring's figures are partial. */
  const evictedAt = new Map<RingBuffer<TimedSample>, number>();
  const keep = (ring: RingBuffer<TimedSample>, sample: TimedSample): TimedSample | undefined => {
    const evicted = ring.size === ring.capacity ? ring.at(0) : undefined;
    if (evicted !== undefined) {
      evictedAt.set(ring, Math.max(evictedAt.get(ring) ?? Number.NEGATIVE_INFINITY, evicted.at));
    }
    ring.push(sample);
    return evicted;
  };
  const partial = (ring: RingBuffer<TimedSample>, since: number): string =>
    (evictedAt.get(ring) ?? Number.NEGATIVE_INFINITY) >= since
      ? ` Only the newest ${ring.capacity} samples are counted: older ones inside this window ` +
        "were dropped once the history filled (historySize)."
      : "";
  /**
   * Sticky false once an entry lacks a usable `interactionId`. `reset()` preserves it, because page
   * capability does not change.
   */
  let groupingAvailable = true;

  const support: Record<string, SupportState> = {
    [LONG_TASK]: "unavailable",
    [EVENT]: "unavailable",
    [LAYOUT_SHIFT]: "unavailable",
  };
  const detail: Record<string, string | undefined> = {};

  let observers: PerformanceObserver[] = [];
  let startedAt: number | null = null;

  const record = (entryType: string, entry: EntryLike): void => {
    const at = numberOr(entry.startTime, now());
    if (entryType === LONG_TASK) {
      keep(longTasks, {
        at,
        value: numberOr(entry.duration, 0),
        attribution: describeAttribution(entry.attribution, redactOptions),
      });
      return;
    }
    if (entryType === EVENT) {
      // `0` means "not part of an interaction", unlike an omitted id.
      const id =
        typeof entry.interactionId === "number" && Number.isFinite(entry.interactionId)
          ? entry.interactionId
          : undefined;
      if (id === undefined) groupingAvailable = false;
      const value = numberOr(entry.duration, 0);
      const label = typeof entry.name === "string" ? entry.name : "event";
      const existing = id === undefined || id === 0 ? undefined : byInteractionId.get(id);
      if (existing !== undefined) {
        // Group at ingest so one interaction uses one ring slot.
        existing.entries = (existing.entries ?? 1) + 1;
        // Use the earliest entry time regardless of delivery order.
        if (at < existing.at) existing.at = at;
        // INP uses the longest entry's duration.
        if (value > existing.value) {
          existing.value = value;
          existing.label = label;
        }
        return;
      }
      const sample: TimedSample = {
        at,
        value,
        label,
        entries: 1,
        ...(id === undefined ? {} : { interactionId: id }),
      };
      const evicted = keep(interactions, sample);
      // Remove an evicted id from the live map.
      if (
        evicted?.interactionId !== undefined &&
        byInteractionId.get(evicted.interactionId) === evicted
      ) {
        byInteractionId.delete(evicted.interactionId);
      }
      if (id !== undefined && id !== 0) byInteractionId.set(id, sample);
      return;
    }
    if (entryType === LAYOUT_SHIFT) {
      // Per the spec, a shift within 500ms of input is expected.
      if (entry.hadRecentInput === true) return;
      keep(shifts, { at, value: numberOr(entry.value, 0) });
    }
  };

  const ingest = (entryType: string, entries: readonly unknown[]): void => {
    for (const entry of entries) {
      if (entry === null || typeof entry !== "object") continue;
      record(entryType, entry as EntryLike);
    }
  };

  const observe = (entryType: string): void => {
    const Ctor = (
      globalThis as {
        PerformanceObserver?: typeof PerformanceObserver;
      }
    ).PerformanceObserver;
    if (typeof Ctor !== "function") {
      support[entryType] = "unavailable";
      return;
    }
    // Absent on older engines: there, let `observe()` throw.
    const supported = (Ctor as unknown as { supportedEntryTypes?: readonly string[] })
      .supportedEntryTypes;
    if (Array.isArray(supported) && !supported.includes(entryType)) {
      support[entryType] = "unsupported";
      return;
    }
    try {
      const observer = new Ctor((list) => {
        // Nothing upstream catches a throw here, and it would recur per entry.
        try {
          ingest(entryType, list.getEntries());
        } catch {
          /* a malformed entry must not take the page down */
        }
      });
      observer.observe({ type: entryType, buffered: true });
      observers.push(observer);
      support[entryType] = "supported";
    } catch (error) {
      support[entryType] = "failed";
      // The message can reach a ticket.
      detail[entryType] = describeError(error, redactOptions).message;
    }
  };

  const windowed = (
    ring: ReturnType<typeof createRingBuffer<TimedSample>>,
    since: number,
  ): TimedSample[] => {
    const out: TimedSample[] = [];
    for (let index = 0; index < ring.size; index += 1) {
      const sample = ring.at(index);
      if (sample === undefined || sample.at < since) continue;
      out.push(sample);
    }
    return out;
  };

  const longTaskReport = (since: number): LongTaskReport => {
    const state = support[LONG_TASK] as SupportState;
    const note = describeSupport(state, LONG_TASK, detail[LONG_TASK]);
    if (state !== "supported") {
      return {
        support: state,
        count: null,
        totalDurationMs: null,
        totalBlockingMs: null,
        worst: null,
        recent: [],
        note,
      };
    }
    const samples = windowed(longTasks, since);
    let total = 0;
    let blocking = 0;
    let worst: TimedSample | null = null;
    for (const sample of samples) {
      total += sample.value;
      blocking += Math.max(0, sample.value - LONG_TASK_THRESHOLD_MS);
      if (worst === null || sample.value > worst.value) worst = sample;
    }
    const toSample = (sample: TimedSample): LongTaskSample => ({
      startTime: Math.round(sample.at),
      durationMs: Math.round(sample.value),
      attribution: sample.attribution ?? null,
    });
    return {
      support: state,
      count: samples.length,
      totalDurationMs: Math.round(total),
      totalBlockingMs: Math.round(blocking),
      worst: worst === null ? null : toSample(worst),
      recent: samples.slice(-recentSize).reverse().map(toSample),
      note:
        `${note} A long task is one over ${LONG_TASK_THRESHOLD_MS} ms; blocking time is the excess ` +
        "above that threshold. Entries buffered by the browser from before the " +
        "toolbar started are included where it retained them." +
        partial(longTasks, since),
    };
  };

  const interactionReport = (since: number): InteractionReport => {
    const state = support[EVENT] as SupportState;
    const note = describeSupport(state, EVENT, detail[EVENT]);
    if (state !== "supported") {
      return {
        support: state,
        count: null,
        slowCount: null,
        eventCount: null,
        worstDurationMs: null,
        worstType: null,
        note,
      };
    }
    // Id-0 samples stay in `eventCount` but not in the interaction counts.
    const samples = windowed(interactions, since);
    let count = 0;
    let entryCount = 0;
    let slow = 0;
    let worst: TimedSample | null = null;
    for (const sample of samples) {
      entryCount += sample.entries ?? 1;
      if (sample.interactionId === 0) continue;
      count += 1;
      if (sample.value >= slowInteractionMs) slow += 1;
      if (worst === null || sample.value > worst.value) worst = sample;
    }
    const grouping = groupingAvailable
      ? `Counted by interactionId, the way INP is measured: the several entries one click or key press emits ` +
        `(pointerdown, pointerup, click …) count as one interaction, at their longest duration. ` +
        `${entryCount} raw event ${entryCount === 1 ? "entry was" : "entries were"} reported in the window; ` +
        "entries the specification gives interactionId 0 — mousedown, mouseup, mouseover, pointermove, keypress " +
        "and composition events, which belong to no interaction — are in that total but not in the count."
      : `This engine reports no interactionId, so each of the ${entryCount} raw event ` +
        `${entryCount === 1 ? "entry" : "entries"} is counted separately — one click can appear as several interactions.`;
    return {
      support: state,
      count,
      slowCount: slow,
      eventCount: entryCount,
      worstDurationMs: worst === null ? null : Math.round(worst.value),
      worstType: worst?.label ?? null,
      note:
        `${note} ${grouping} Only events the browser considered worth reporting appear here — ` +
        `by default that is everything over 104 ms. "Slow" is ${slowInteractionMs} ms or more.` +
        partial(interactions, since),
    };
  };

  const shiftReport = (since: number): LayoutShiftReport => {
    const state = support[LAYOUT_SHIFT] as SupportState;
    const note = describeSupport(state, LAYOUT_SHIFT, detail[LAYOUT_SHIFT]);
    if (state !== "supported") {
      return { support: state, count: null, total: null, worst: null, note };
    }
    const samples = windowed(shifts, since);
    let total = 0;
    let worst = 0;
    for (const sample of samples) {
      total += sample.value;
      if (sample.value > worst) worst = sample.value;
    }
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    return {
      support: state,
      count: samples.length,
      total: round(total),
      worst: samples.length === 0 ? null : round(worst),
      note:
        `${note} Shifts within 500 ms of user input are excluded, per the specification.` +
        partial(shifts, since),
    };
  };

  return {
    get support() {
      return support;
    },

    start() {
      if (startedAt !== null) return;
      startedAt = now();
      observe(LONG_TASK);
      observe(EVENT);
      observe(LAYOUT_SHIFT);
    },

    stop() {
      for (const observer of observers) {
        try {
          observer.disconnect();
        } catch {
          /* a disconnect that throws must not block the rest of teardown */
        }
      }
      observers = [];
      startedAt = null;
      // New buffered observers replay retained entries.
      longTasks.clear();
      interactions.clear();
      byInteractionId.clear();
      shifts.clear();
      evictedAt.clear();
      groupingAvailable = true;
      // A report after teardown must not claim live observation.
      for (const entryType of [LONG_TASK, EVENT, LAYOUT_SHIFT]) {
        if (support[entryType] === "supported") support[entryType] = "stopped";
      }
    },

    reset() {
      longTasks.clear();
      interactions.clear();
      byInteractionId.clear();
      shifts.clear();
      evictedAt.clear();
    },

    ingest,

    report(): ResponsivenessReport {
      const at = now();
      const since = at - windowMs;
      return {
        windowMs,
        observedForMs: startedAt === null ? 0 : Math.round(at - startedAt),
        longTasks: longTaskReport(since),
        interactions: interactionReport(since),
        layoutShifts: shiftReport(since),
      };
    },
  };
}
