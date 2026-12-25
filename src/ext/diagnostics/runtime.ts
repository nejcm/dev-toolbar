/**
 * Everything is redacted once, on the way in, and never serialised first: `redact()` can't see the
 * keys of a string. Panel, clipboard, download and commands all read that one object. Masking and
 * omissions are both made visible.
 */
import {
  REDACTED,
  formatError,
  redactProse,
  redactUrl,
  writeClipboardText,
  writeClipboardTextOrThrow,
} from "../../runtime";
import type { RedactOptions, ThrottledStore } from "../../runtime";
import { createThrottledStore } from "../../runtime";
import {
  readDiagnosticsRoster,
  readPreference,
  redactForExport,
  writePreference,
} from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import { createConsoleTail } from "./console";
import type { ConsoleTailOptions } from "./console";
import { createResponsivenessMonitor } from "./responsiveness";
import type { ResponsivenessOptions } from "./responsiveness";
import { NO_SNAPSHOT, SNAPSHOT_FORMATS, describeTail } from "./types";
import type {
  ConsoleTailReport,
  DiagnosticContribution,
  DiagnosticOmission,
  DiagnosticSnapshot,
  DiagnosticSource,
  DiagnosticsSnapshotState,
  LongTaskSample,
  NavigationReport,
  PageReport,
  ResponsivenessReport,
  SnapshotFormat,
} from "./types";

/** Kept in sync with core by hand: this file imports no value from core. */
export const TARGET_CONTRACT_VERSION = 2;

export const FORMAT_KEY = "format";

export type AppContextInput = unknown | (() => unknown);

export interface DiagnosticsRuntimeOptions extends ResponsivenessOptions {
  id?: string;
  /**
   * The `app` and `session` blocks: an object, or a function read at capture time. Redacted. A
   * throwing getter becomes a visible omission.
   */
  app?: AppContextInput;
  /**
   * Extra named sections for the ticket, such as router state. One that can't be read is listed in
   * `omissions`.
   */
  sources?: readonly DiagnosticSource[];
  /** Merged into every `redact()` call. `extraKeys` is the usual reason. */
  redactOptions?: RedactOptions;
  /** Long tasks listed per snapshot. Default `5`. */
  recentSize?: number;
  /** The console and error tail. On by default; `false` turns it off. */
  console?: ConsoleTailOptions | false;
}

export interface DiagnosticsRuntime {
  readonly store: ThrottledStore<DiagnosticsSnapshotState>;
  /**
   * `null` until `start(api)` runs.
   *
   * @deprecated Use `readPreference`/`writePreference` from `@nejcm/dev-toolbar/kit` with
   * `api.storage`. Removed in the next major.
   */
  storage(): ToolbarStorage | null;
  start(api: ExtensionRuntimeApi): () => void;
  /** Builds a fresh snapshot, publishes it, and returns it. Never throws. */
  capture(): DiagnosticSnapshot;
  /** The last captured snapshot, or `null`. Does not capture. */
  latest(): DiagnosticSnapshot | null;
  /** Captures if nothing has been captured yet, then returns it. */
  ensure(): DiagnosticSnapshot;
  /** Renders an already-captured snapshot. Captures first if there is none. */
  render(format: SnapshotFormat): string;
  /** How many values the mask replaced. One number for both formats. */
  maskedCount(): number;
  /** Predictable and derived from `generatedAt`. */
  filename(format: SnapshotFormat): string;
  copy(format: SnapshotFormat): Promise<boolean>;
  /**
   * For commands: throws when the write did not happen, because the palette treats a resolve as
   * success.
   */
  copyOrThrow(format: SnapshotFormat): Promise<void>;
  /** `true` only when a download was actually started. */
  download(format: SnapshotFormat): boolean;
  /** A summary of the last capture, never the snapshot itself. */
  summary(): unknown;
  /**
   * The console and error tail as it stands now, already redacted, newest first. `limit` keeps the
   * newest N grouped entries.
   */
  tail(limit?: number): ConsoleTailReport;
  /** Drops every captured entry and zeroes the counters. Keeps capturing. */
  clearTail(): void;
  /** Persisted panel format. */
  readFormat(): SnapshotFormat;
  writeFormat(format: SnapshotFormat): void;
}

/** Can't throw: `capture()` reads it outside the build's guard. */
const now = (): number => {
  try {
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
  } catch {
    /* fall through to the wall clock */
  }
  try {
    return Date.now();
  } catch {
    return 0;
  }
};

/** Can't throw, or a patched `Date` would break the failure path too. */
const nowIso = (): string => {
  try {
    return new Date().toISOString();
  } catch {
    return "unknown";
  }
};

interface NavigatorLike {
  userAgent?: string;
  language?: string;
  onLine?: boolean;
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

function readNavigation(): NavigationReport | null {
  if (typeof performance === "undefined" || typeof performance.getEntriesByType !== "function") {
    return null;
  }
  try {
    const entry = performance.getEntriesByType("navigation")[0] as
      | {
          type?: string;
          responseEnd?: number;
          domContentLoadedEventEnd?: number;
          loadEventEnd?: number;
        }
      | undefined;
    if (entry === undefined) return null;
    const ms = (value: unknown): number | null =>
      typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
    return {
      type: typeof entry.type === "string" ? entry.type : null,
      responseEndMs: ms(entry.responseEnd),
      domContentLoadedMs: ms(entry.domContentLoadedEventEnd),
      loadEventMs: ms(entry.loadEventEnd),
    };
  } catch {
    return null;
  }
}

/**
 * `null` means "not answered". `url` and `referrer` get `redactUrl`, because an OAuth callback can
 * carry `?access_token=`.
 */
function readPage(options: RedactOptions | undefined): PageReport {
  const nav = (globalThis as { navigator?: NavigatorLike }).navigator;
  const win = (
    globalThis as {
      window?: { innerWidth?: number; innerHeight?: number; devicePixelRatio?: number };
    }
  ).window;
  const doc = (
    globalThis as {
      document?: {
        referrer?: string;
        visibilityState?: string;
        getElementsByTagName?: (name: string) => { length: number };
      };
    }
  ).document;

  const size =
    typeof win?.innerWidth === "number" && typeof win?.innerHeight === "number"
      ? `${Math.round(win.innerWidth)}×${Math.round(win.innerHeight)}`
      : null;

  let timeZone: string | null = null;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    timeZone = null;
  }

  let domElements: number | null = null;
  try {
    domElements = doc?.getElementsByTagName?.("*").length ?? null;
  } catch {
    domElements = null;
  }

  const href =
    typeof location === "undefined" || typeof location.href !== "string" ? null : location.href;

  return {
    url: href === null ? null : redactUrl(href, options),
    referrer:
      typeof doc?.referrer === "string" && doc.referrer !== ""
        ? redactUrl(doc.referrer, options)
        : null,
    userAgent: typeof nav?.userAgent === "string" ? nav.userAgent : null,
    language: typeof nav?.language === "string" ? nav.language : null,
    timeZone,
    viewport: size,
    devicePixelRatio: typeof win?.devicePixelRatio === "number" ? win.devicePixelRatio : null,
    online: typeof nav?.onLine === "boolean" ? nav.onLine : null,
    visibility: typeof doc?.visibilityState === "string" ? doc.visibilityState : null,
    hardwareConcurrency:
      typeof nav?.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
    deviceMemoryGb: typeof nav?.deviceMemory === "number" ? nav.deviceMemory : null,
    domElements,
    navigation: readNavigation(),
  };
}

/**
 * True while any runtime publishes. Module-level, so two runtimes can't feed each other's logs
 * back.
 */
let publishing = false;

const whilePublishing = (body: () => void): void => {
  const outer = publishing;
  publishing = true;
  try {
    body();
  } finally {
    publishing = outer;
  }
};

export function createDiagnosticsRuntime(
  options: DiagnosticsRuntimeOptions = {},
): DiagnosticsRuntime {
  const { id = "diagnostics", app, sources = [], redactOptions } = options;
  const mask = redactOptions?.mask ?? REDACTED;

  const monitor = createResponsivenessMonitor(options);
  // Not in `start()`: `report()` must answer "pending" before then.
  const tail = createConsoleTail(options.console, {
    redactOptions,
    now: options.now ?? now,
    onChange: () => publishCounts(),
  });

  let api: ExtensionRuntimeApi | null = null;
  let storage: ToolbarStorage | null = null;
  let revocations: Revoker[] = [];

  /**
   * Never assemble a sentence from foreign parts and then redact the sentence: mask the parts
   * first.
   */
  const maskProse = (value: string): string => redactProse(value, redactOptions);

  const describeSafely = (error: unknown): string => formatError(error, redactOptions);

  const takeData = (
    entry: { id: string; label: string },
    read: () => unknown,
  ): DiagnosticContribution => {
    let raw: unknown;
    try {
      raw = read();
    } catch (error) {
      return {
        id: entry.id,
        label: entry.label,
        status: "failed",
        error: describeSafely(error),
      };
    }
    const exported = redactForExport(raw, redactOptions);
    return exported.status === "ok"
      ? { id: entry.id, label: entry.label, status: "ok", data: exported.value }
      : { id: entry.id, label: entry.label, ...exported };
  };

  const gather = (): {
    contributions: DiagnosticContribution[];
    gathered: boolean;
  } => {
    const read = readDiagnosticsRoster(api, redactOptions);
    if (!read.gathered) {
      // Unreachable today, but kept at the boundary that matters.
      const contributions: DiagnosticContribution[] =
        read.error === undefined
          ? []
          : [
              {
                id: "*",
                label: "Extension roster",
                status: "failed",
                error: `core's getDiagnostics() threw — ${read.error}`,
              },
            ];
      return { contributions, gathered: false };
    }
    const contributions: DiagnosticContribution[] = [];
    for (const entry of read.entries) {
      // Its own summary would describe the previous capture.
      if (entry.id === id) continue;
      if (entry.status === "failed") {
        const { errorName, ...rest } = entry;
        contributions.push(
          errorName === undefined ? rest : { ...rest, error: `${errorName}: ${entry.error}` },
        );
        continue;
      }
      contributions.push(entry);
    }
    return { contributions, gathered: true };
  };

  const REASONS: Record<DiagnosticContribution["status"], string> = {
    ok: "",
    absent: "present, but declares no diagnostics() — nothing to include.",
    failed: "could not be read.",
    unserialisable: "returned something that will not serialise.",
  };

  const omissionsFor = (
    contributions: readonly DiagnosticContribution[],
    gathered: boolean,
  ): DiagnosticOmission[] => {
    const omissions: DiagnosticOmission[] = [];
    if (!gathered) {
      omissions.push({
        id: "*",
        label: "Every other extension",
        reason:
          "the toolbar had not started this extension when the snapshot was " +
          "taken, so no extension could be asked. Capture again with the panel " +
          "open, or check that this core implements getDiagnostics().",
      });
    }
    for (const entry of contributions) {
      if (entry.status === "ok") continue;
      omissions.push({
        id: entry.id,
        label: entry.label,
        reason:
          entry.error === undefined
            ? REASONS[entry.status]
            : `${REASONS[entry.status]} ${entry.error}`,
      });
    }
    return omissions;
  };

  /** Attribution strings are the only foreign data here. */
  const readResponsiveness = (): ResponsivenessReport => {
    const report = monitor.report();
    const clean = (sample: LongTaskSample): LongTaskSample => ({
      ...sample,
      attribution: sample.attribution === null ? null : maskProse(sample.attribution),
    });
    return {
      ...report,
      longTasks: {
        ...report.longTasks,
        worst: report.longTasks.worst === null ? null : clean(report.longTasks.worst),
        recent: report.longTasks.recent.map(clean),
      },
    };
  };

  const buildSnapshot = (): DiagnosticSnapshot => {
    const { contributions, gathered } = gather();

    for (const source of sources) {
      const label = source.label ?? source.id;
      contributions.push(takeData({ id: source.id, label }, () => source.read()));
    }

    const appContribution =
      app === undefined
        ? null
        : takeData({ id: "app", label: "App context" }, () =>
            typeof app === "function" ? (app as () => unknown)() : app,
          );

    const omissions = omissionsFor(contributions, gathered);
    if (appContribution !== null && appContribution.status !== "ok") {
      omissions.unshift({
        id: "app",
        label: "App context",
        reason:
          appContribution.error === undefined
            ? REASONS[appContribution.status]
            : `${REASONS[appContribution.status]} ${appContribution.error}`,
      });
    }

    return {
      generatedAt: nowIso(),
      toolbar: {
        contractVersion: TARGET_CONTRACT_VERSION,
        capturedBy: id,
        gathered,
      },
      page: readPage(redactOptions),
      responsiveness: readResponsiveness(),
      // Already redacted, entry by entry, on the way into the ring.
      console: safeTail(),
      app: appContribution?.status === "ok" ? appContribution.data : null,
      contributions,
      omissions,
    };
  };

  /** A throw anywhere becomes a snapshot that says the capture failed. */
  const build = (): DiagnosticSnapshot => {
    try {
      return buildSnapshot();
    } catch (error) {
      console.error(
        "[dev-toolbar/ext/diagnostics] building the snapshot threw. Reporting " +
          "a snapshot that says so; a getter on the app context or in a " +
          "source is the usual cause.",
        error,
      );
      return failedSnapshot(error);
    }
  };

  const safeReport = (): ResponsivenessReport => {
    try {
      return monitor.report();
    } catch {
      return {
        windowMs: 0,
        observedForMs: 0,
        longTasks: {
          support: "failed",
          count: null,
          totalDurationMs: null,
          totalBlockingMs: null,
          worst: null,
          recent: [],
          note: "the responsiveness monitor could not be read.",
        },
        interactions: {
          support: "failed",
          count: null,
          slowCount: null,
          eventCount: null,
          worstDurationMs: null,
          worstType: null,
          note: "the responsiveness monitor could not be read.",
        },
        layoutShifts: {
          support: "failed",
          count: null,
          total: null,
          worst: null,
          note: "the responsiveness monitor could not be read.",
        },
      };
    }
  };

  const safeTail = (limit?: number): ConsoleTailReport => {
    try {
      return tail.report(limit);
    } catch {
      return {
        status: "unavailable",
        note: describeTail("unavailable"),
        watching: [],
        errors: null,
        warnings: null,
        dropped: null,
        truncated: false,
        entries: [],
      };
    }
  };

  const failedSnapshot = (error: unknown): DiagnosticSnapshot => ({
    generatedAt: nowIso(),
    toolbar: {
      contractVersion: TARGET_CONTRACT_VERSION,
      capturedBy: id,
      gathered: false,
    },
    page: {
      url: null,
      referrer: null,
      userAgent: null,
      language: null,
      timeZone: null,
      viewport: null,
      devicePixelRatio: null,
      online: null,
      visibility: null,
      hardwareConcurrency: null,
      deviceMemoryGb: null,
      domElements: null,
      navigation: null,
    },
    responsiveness: safeReport(),
    console: safeTail(),
    app: null,
    contributions: [],
    omissions: [
      {
        id: "*",
        label: "The whole snapshot",
        // The omissions banner is the worst place to leak.
        reason: `building it threw — ${describeSafely(error)}. Nothing below is complete.`,
      },
    ],
  });

  const store = createThrottledStore<DiagnosticsSnapshotState>(NO_SNAPSHOT, {
    intervalMs: 100,
    // The store's default clock is unguarded.
    now,
    // Guarding `store.set()` alone misses the throttle's trailing edge, which notifies from a timer
    // after that guard is down.
    onError: (error) => {
      whilePublishing(() => {
        // A throwing host console must not escape `flush()`.
        try {
          console.error("[dev-toolbar/diagnostics] a store listener threw.", error);
        } catch {
          /* nothing left to report it to */
        }
      });
    },
  });

  // Off the current task: React logs its dev warnings during render, and a synchronous
  // `store.set()` there would trigger another.
  let countsPending = false;
  /** False before `start()` and after disposal. */
  let live = false;
  const publishCounts = (): void => {
    if (countsPending || publishing) return;
    countsPending = true;
    const write = () => {
      countsPending = false;
      // Scheduled while running, arriving after teardown.
      if (!live) return;
      whilePublishing(() => {
        const { errors, warnings } = tail.counts();
        const previous = store.peek();
        if (previous.errors === errors && previous.warnings === warnings) return;
        store.set({ ...previous, errors, warnings });
      });
    };
    try {
      if (typeof queueMicrotask === "function") {
        queueMicrotask(write);
        return;
      }
      setTimeout(write, 0);
    } catch {
      // No scheduler at all: write now rather than lose the count.
      write();
    }
  };

  const capture = (): DiagnosticSnapshot => {
    const snapshot = build();
    const previous = store.peek();
    const { errors, warnings } = tail.counts();
    store.set({
      revision: previous.revision + 1,
      snapshot,
      capturedAt: now(),
      errors,
      warnings,
    });
    store.flush();
    return snapshot;
  };

  const ensure = (): DiagnosticSnapshot => store.peek().snapshot ?? capture();

  const render = (format: SnapshotFormat): string =>
    format === "json" ? renderJson(ensure()) : renderMarkdown(ensure(), mask);

  /** `storage` may throw, for example when site data is blocked. */
  const formatPreference: Preference<SnapshotFormat> = {
    key: FORMAT_KEY,
    encoding: "string",
    fallback: "markdown",
    isValue: (value): value is SnapshotFormat => SNAPSHOT_FORMATS.includes(value as SnapshotFormat),
  };
  const readFormat = (): SnapshotFormat => readPreference(storage, formatPreference);

  const filename = (format: SnapshotFormat): string => {
    // `:` and `.` are awkward in a filename.
    const stamp = ensure().generatedAt.replace(/[:.]/g, "-");
    return `dev-toolbar-diagnostics-${stamp}.${format === "json" ? "json" : "md"}`;
  };

  return {
    store,
    storage: () => storage,
    capture,
    latest: () => store.peek().snapshot,
    ensure,
    render,
    filename,

    maskedCount() {
      return countMasked(ensure(), mask);
    },

    summary() {
      const state = store.peek();
      const snapshot = state.snapshot;
      return {
        captured: snapshot !== null,
        revision: state.revision,
        // Milliseconds since the document loaded, unlike `generatedAt`.
        capturedAt: state.capturedAt,
        generatedAt: snapshot?.generatedAt ?? null,
        // False when the roster could not be read at all.
        gathered: snapshot?.toolbar.gathered ?? null,
        contributionCount: snapshot?.contributions.length ?? 0,
        omissionCount: snapshot?.omissions.length ?? 0,
        // The ids alone: the reasons belong in the snapshot.
        omissions: (snapshot?.omissions ?? []).map((omission) => omission.id),
        console: (() => {
          const report = safeTail(0);
          return {
            status: report.status,
            errors: report.errors,
            warnings: report.warnings,
            dropped: report.dropped,
            watching: report.watching,
          };
        })(),
        format: readFormat(),
      };
    },

    async copy(format) {
      return writeClipboardText(render(format));
    },

    async copyOrThrow(format) {
      await writeClipboardTextOrThrow(
        render(format),
        "The snapshot is in the Diagnostics panel — copy it from there.",
      );
    },

    download(format) {
      const text = render(format);
      const mime =
        format === "json" ? "application/json;charset=utf-8" : "text/markdown;charset=utf-8";
      const revoke = startDownload(text, filename(format), mime);
      if (revoke === null) return false;
      // Trims only spent revokers: revoking early could cancel a download in flight.
      revocations.push(revoke);
      revocations = revocations.filter((entry) => !entry.spent());
      return true;
    },

    tail: (limit) => safeTail(limit),

    clearTail() {
      tail.clear();
      // The chip must drop to zero without waiting for a capture.
      publishCounts();
    },

    readFormat,

    writeFormat(next) {
      writePreference(storage, formatPreference, next);
    },

    start(runtimeApi: ExtensionRuntimeApi) {
      api = runtimeApi;
      storage = runtimeApi.storage;

      // Keeps observing while the bar is hidden: the long task you want happens while using the
      // app.
      monitor.start();
      // Also while hidden.
      tail.start();
      live = true;

      const dispose = () => {
        // The store can't cancel a booked trailing publish without `destroy()`, which would forbid
        // a restart.
        whilePublishing(() => store.flush());
        live = false;
        // It would notify subscribers of an extension that is gone.
        countsPending = false;
        monitor.stop();
        tail.stop();
        // An un-revoked object URL is a retained Blob.
        for (const revoke of revocations) revoke();
        revocations = [];
        api = null;
      };
      runtimeApi.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },
  };
}

export function renderJson(snapshot: DiagnosticSnapshot): string {
  try {
    return JSON.stringify(snapshot, null, 2);
  } catch (error) {
    // Unreachable: every contribution was proved serialisable going in.
    return JSON.stringify(
      {
        generatedAt: snapshot.generatedAt,
        error: `this snapshot could not be serialised — ${safeDescribe(error)}`,
      },
      null,
      2,
    );
  }
}

/** A fence needs more backticks than any run inside it, or the block ends early. */
const block = (body: string, language: string): string => {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) {
    if (run.length > longest) longest = run.length;
  }
  const ticks = "`".repeat(Math.max(3, longest + 1));
  return `${ticks}${language}\n${body}\n${ticks}`;
};

const fence = (value: unknown): string => {
  let body: string;
  try {
    body = JSON.stringify(value, null, 2) ?? "null";
  } catch (error) {
    body = `"unserialisable — ${safeDescribe(error)}"`;
  }
  return block(body, "json");
};

/** A raw `|` splits the row and a newline ends the table. */
const cell = (value: unknown): string => {
  if (value === null || value === undefined) return "_unknown_";
  let text: string;
  try {
    text = String(value);
  } catch {
    return "_unreadable_";
  }
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
};

const row = (label: string, value: unknown): string => `| ${label} | ${cell(value)} |`;

/** Markdown for pasting into a ticket, built from the already-redacted snapshot. */
export function renderMarkdown(snapshot: DiagnosticSnapshot, mask: string = REDACTED): string {
  const lines: string[] = [];
  const total = snapshot.contributions.length;
  const ok = snapshot.contributions.filter((entry) => entry.status === "ok").length;

  lines.push("# Diagnostic snapshot");
  lines.push("");
  lines.push(
    `Generated \`${snapshot.generatedAt}\` by \`${snapshot.toolbar.capturedBy}\` ` +
      `(dev-toolbar contract ${snapshot.toolbar.contractVersion}).`,
  );
  lines.push("");

  // Before the data: a warning at the bottom of a long paste goes unread.
  if (snapshot.omissions.length > 0) {
    lines.push(
      `## Incomplete — ${snapshot.omissions.length} thing${snapshot.omissions.length === 1 ? "" : "s"} could not be included`,
    );
    lines.push("");
    for (const omission of snapshot.omissions) {
      lines.push(`- \`${omission.id}\` (${omission.label}): ${omission.reason}`);
    }
    lines.push("");
  } else {
    lines.push(`Complete: ${ok} of ${total} contributions included.`);
    lines.push("");
  }

  lines.push("## Page");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| --- | --- |");
  const page = snapshot.page;
  lines.push(row("URL", page.url));
  lines.push(row("Referrer", page.referrer));
  lines.push(row("User agent", page.userAgent));
  lines.push(row("Language", page.language));
  lines.push(row("Time zone", page.timeZone));
  lines.push(
    row(
      "Viewport",
      page.viewport === null
        ? null
        : `${page.viewport}${page.devicePixelRatio === null ? "" : ` @${page.devicePixelRatio}x`}`,
    ),
  );
  lines.push(row("Online", page.online));
  lines.push(row("Visibility", page.visibility));
  lines.push(row("CPU cores", page.hardwareConcurrency));
  lines.push(
    row("Device memory", page.deviceMemoryGb === null ? null : `${page.deviceMemoryGb} GB`),
  );
  lines.push(row("DOM elements", page.domElements));
  if (page.navigation !== null) {
    lines.push(row("Navigation type", page.navigation.type));
    lines.push(
      row(
        "Response end",
        page.navigation.responseEndMs === null ? null : `${page.navigation.responseEndMs} ms`,
      ),
    );
    lines.push(
      row(
        "DOMContentLoaded",
        page.navigation.domContentLoadedMs === null
          ? null
          : `${page.navigation.domContentLoadedMs} ms`,
      ),
    );
    lines.push(
      row(
        "Load event",
        page.navigation.loadEventMs === null ? null : `${page.navigation.loadEventMs} ms`,
      ),
    );
  }
  lines.push("");

  const responsiveness = snapshot.responsiveness;
  lines.push(`## Responsiveness — last ${Math.round(responsiveness.windowMs / 1000)} s`);
  lines.push("");
  lines.push(`Observed for ${Math.round(responsiveness.observedForMs / 1000)} s.`);
  lines.push("");
  const tasks = responsiveness.longTasks;
  lines.push(
    `- **Long tasks:** ${tasks.count === null ? "_unknown_" : tasks.count}` +
      (tasks.count === null
        ? ""
        : `, ${tasks.totalBlockingMs} ms blocking (${tasks.totalDurationMs} ms total)`),
  );
  lines.push(`  - ${tasks.note}`);
  if (tasks.worst !== null) {
    lines.push(
      `  - Worst: ${tasks.worst.durationMs} ms at ${tasks.worst.startTime} ms` +
        (tasks.worst.attribution === null ? "" : ` — ${tasks.worst.attribution}`),
    );
  }
  if (tasks.recent.length > 0) lines.push("  - Most recent:");
  for (const sample of tasks.recent) {
    lines.push(
      `    - ${sample.durationMs} ms at ${sample.startTime} ms` +
        (sample.attribution === null ? "" : ` — ${sample.attribution}`),
    );
  }
  const events = responsiveness.interactions;
  lines.push(
    `- **Interactions:** ${events.count === null ? "_unknown_" : events.count}` +
      // Grouped by `interactionId`, so the raw entry count differing is normal.
      (events.eventCount === null
        ? ""
        : ` (${events.eventCount} event ${events.eventCount === 1 ? "entry" : "entries"})`) +
      // An empty window would otherwise print `worst null ms (null)`.
      (events.count === null || events.worstDurationMs === null
        ? ""
        : `, ${events.slowCount} slow, worst ${events.worstDurationMs} ms (${events.worstType})`),
  );
  lines.push(`  - ${events.note}`);
  const shifts = responsiveness.layoutShifts;
  lines.push(
    `- **Layout shifts:** ${shifts.count === null ? "_unknown_" : shifts.count}` +
      (shifts.count === null || shifts.worst === null
        ? ""
        : `, ${shifts.total} total, worst ${shifts.worst}`),
  );
  lines.push(`  - ${shifts.note}`);
  lines.push("");

  const tail = snapshot.console;
  lines.push(
    `## Console — ${tail.errors === null ? "_unknown_" : tail.errors} error${tail.errors === 1 ? "" : "s"}, ` +
      `${tail.warnings === null ? "_unknown_" : tail.warnings} warning${tail.warnings === 1 ? "" : "s"}`,
  );
  lines.push("");
  lines.push(tail.note);
  lines.push("");
  if (tail.dropped !== null && tail.dropped > 0) {
    lines.push(
      `${tail.dropped} older message${tail.dropped === 1 ? "" : "s"} fell out of the buffer before this was taken.`,
    );
    lines.push("");
  }
  for (const entry of tail.entries) {
    lines.push(
      `- **${entry.level}** \`${entry.source}\`${entry.count === 1 ? "" : ` ×${entry.count}`}: ` +
        // A newline in the message would otherwise end the list.
        cell(entry.message),
    );
    if (entry.stack !== null) {
      lines.push("");
      lines.push(block(entry.stack, ""));
      lines.push("");
    }
  }
  if (tail.entries.length === 0 && (tail.errors === 0 || tail.errors === null)) {
    lines.push("_Nothing captured._");
  }
  lines.push("");

  if (snapshot.app !== null && snapshot.app !== undefined) {
    lines.push("## App context");
    lines.push("");
    lines.push(fence(snapshot.app));
    lines.push("");
  }

  for (const entry of snapshot.contributions) {
    lines.push(`## ${entry.label} — \`${entry.id}\``);
    lines.push("");
    if (entry.status === "ok") {
      lines.push(fence(entry.data));
    } else {
      lines.push(`_${entry.status}_ — ${entry.error ?? "this extension contributed nothing."}`);
    }
    lines.push("");
  }

  const masked = countMasked(snapshot, mask);
  lines.push("---");
  lines.push("");
  lines.push(
    masked === 0
      ? "No values were masked. Credential-shaped keys and values are masked " +
          "before anything is rendered, copied or downloaded — none matched here."
      : `${masked} value${masked === 1 ? "" : "s"} masked as \`${mask}\` before this was rendered.`,
  );
  lines.push("");
  return lines.join("\n");
}

/**
 * Counts how many values the mask replaced, from the snapshot's JSON: the rendered Markdown
 * mentions the mask itself. Includes the percent-encoded form a mask takes inside a URL.
 */
export function countMasked(snapshot: DiagnosticSnapshot, mask: string = REDACTED): number {
  let serialised: string;
  try {
    serialised = JSON.stringify(snapshot) ?? "";
  } catch {
    return 0;
  }
  let total = countOccurrences(serialised, mask);
  let encoded: string;
  try {
    encoded = encodeURIComponent(mask);
  } catch {
    // Lone surrogate in a custom mask.
    return total;
  }
  if (encoded !== mask) total += countOccurrences(serialised, encoded);
  return total;
}

export function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/**
 * `String(value)` on a hostile object can throw. Only for the engine's own serialisation errors; a
 * thrown value goes through `formatError()`.
 */
function safeDescribe(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "a value that could not be described";
  }
}

/**
 * Starts a download and returns its revoker, or `null` when the environment can't. The anchor is
 * attached because Firefox has ignored `click()` on a detached one, and revocation is deferred
 * because several browsers would cancel the download.
 */
/** A revoker that can be asked whether it has already run. */
export interface Revoker {
  (): void;
  /** True once the object URL has been revoked, by teardown or by its timer. */
  spent(): boolean;
}

export function startDownload(text: string, name: string, mime: string): Revoker | null {
  if (typeof document === "undefined" || typeof Blob === "undefined") {
    return null;
  }
  const urls = (globalThis as { URL?: typeof URL }).URL;
  if (typeof urls?.createObjectURL !== "function") return null;

  let url: string;
  try {
    url = urls.createObjectURL(new Blob([text], { type: mime }));
  } catch {
    return null;
  }

  let revoked = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const revoke = (() => {
    if (revoked) return;
    revoked = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    try {
      urls.revokeObjectURL?.(url);
    } catch {
      /* nothing left to do about it */
    }
  }) as Revoker;
  revoke.spent = () => revoked;
  try {
    timer = setTimeout(revoke, 60_000);
  } catch {
    // Without a timer the URL is revoked on teardown instead.
    timer = null;
  }

  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return revoke;
  } catch {
    revoke();
    return null;
  }
}
