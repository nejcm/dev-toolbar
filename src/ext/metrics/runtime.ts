/**
 * Collectors write raw samples as fast as they arrive. A ticker aggregates them into a throttled
 * store, so a 60 Hz loop moves a chip at most `updateHz` times a second.
 */
import { createThrottledStore, redact, redactUrl, snapshotEquals } from "../../runtime";
import { readPreference, writePreference } from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { ThrottledStore } from "../../runtime";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import { isMetricId, metricView } from "./types";
import type { Collector, CollectorId, MetricView, MetricsSnapshot, NetworkExport } from "./types";

export interface MetricsRuntimeOptions {
  collectors: readonly Collector[];
  /** Aggregations per second. Default `2`; keep it at 4 or below. */
  updateHz?: number;
}

export interface MetricsRuntime {
  readonly store: ThrottledStore<MetricsSnapshot>;
  readonly collectors: readonly Collector[];
  readonly order: readonly CollectorId[];
  /**
   * `null` until `start(api)` runs.
   *
   * @deprecated Use `readPreference`/`writePreference` from `@nejcm/dev-toolbar/kit` with
   * `api.storage`. Removed in the next major.
   */
  storage(): ToolbarStorage | null;
  /** The persisted panel tab, or `null` when nothing valid is stored. */
  readTab(): CollectorId | null;
  /** Persists the panel tab. Never throws. */
  writeTab(id: CollectorId): void;
  start(api: ExtensionRuntimeApi): () => void;
  reset(): void;
  diagnostics(): unknown;
  /**
   * The redacted requests, for `network.export`. The same `requests` array the store holds, so an
   * export and the panel agree.
   */
  exportRequests(limit?: number): NetworkExport;
  /** Rebuilds and publishes now. */
  flush(): void;
}

const now = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

function emptyView(id: CollectorId): MetricView {
  return {
    id,
    label: id,
    title: id,
    status: "unsupported",
    severity: "unknown",
    display: "NA",
    value: Number.NaN,
    unit: "",
    hint: "This metric is switched off.",
    detail: [],
  };
}

const TAB_KEY = "tab";

export function createMetricsRuntime(options: MetricsRuntimeOptions): MetricsRuntime {
  const { collectors, updateHz = 2 } = options;
  const order = collectors.map((collector) => collector.id);
  const tickMs = Math.max(100, Math.round(1000 / Math.max(0.5, updateHz)));

  let revision = 0;
  let storage: ToolbarStorage | null = null;
  let dirty = false;

  const build = (): MetricsSnapshot => {
    const at = now();
    const views: Record<keyof MetricsSnapshot["views"], MetricView> = {
      memory: emptyView("memory"),
      fps: emptyView("fps"),
      delay: emptyView("delay"),
      jank: emptyView("jank"),
      network: emptyView("network"),
    };
    const custom: Record<string, MetricView> = Object.create(null);
    let seriesWritten = 0;
    let requests: MetricsSnapshot["requests"] = [];
    for (const collector of collectors) {
      const view = collector.read(at);
      if (isMetricId(collector.id)) views[collector.id] = view;
      else custom[collector.id] = view;
      seriesWritten += collector.series.times.written;
      if (collector.entries) requests = collector.entries(at);
    }
    revision += 1;
    return { revision, at, order, views, custom, requests, seriesWritten };
  };

  const store = createThrottledStore<MetricsSnapshot>(build(), {
    intervalMs: tickMs,
    // Anchored paths: a collector may be called `revision`.
    equals: snapshotEquals({ ignorePaths: [["revision"], ["at"]] }),
  });

  const publish = () => store.set(build());

  /** Folds bursty collector calls into one microtask. */
  const invalidate = () => {
    if (dirty) return;
    dirty = true;
    queueMicrotask(() => {
      dirty = false;
      publish();
    });
  };

  // The raw id, not JSON, so a tab persisted by an older version still reads back.
  const tab: Preference<CollectorId | null> = {
    key: TAB_KEY,
    encoding: "string",
    fallback: null,
    isValue: (value): value is CollectorId => typeof value === "string" && order.includes(value),
  };
  const readTab = (): CollectorId | null => readPreference(storage, tab);
  const writeTab = (id: CollectorId): void => writePreference(storage, tab, id);

  return {
    store,
    collectors,
    order,
    storage: () => storage,
    readTab,
    writeTab,
    start(api: ExtensionRuntimeApi) {
      storage = api.storage;
      const context = { signal: api.signal, now, invalidate };

      for (const collector of collectors) {
        if (!collector.supported) continue;
        try {
          collector.start(context);
        } catch (error) {
          // A failing collector must not take the others, or start(api), down.
          console.error(
            `[dev-toolbar/ext/metrics] the "${collector.id}" collector threw from start().`,
            error,
          );
        }
      }

      const timer = setInterval(publish, tickMs);
      publish();

      // Collectors keep running; only aggregation stops.
      const stopWatching = api.subscribeVisibility(() => {
        publish();
      });

      // The store must outlive one start/stop cycle: StrictMode's first cleanup would otherwise
      // freeze the chips.
      const dispose = () => {
        clearInterval(timer);
        stopWatching();
      };
      api.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },
    reset() {
      for (const collector of collectors) collector.reset();
      publish();
      store.flush();
    },
    exportRequests(limit?: number) {
      // Not `peek()` alone, which would miss a request that landed since the last tick.
      publish();
      store.flush();
      const snapshot = store.getSnapshot();
      const keep = limit === undefined ? Infinity : Math.max(0, Math.floor(limit));
      // Only when the limit bites, so the array identity holds otherwise.
      const requests =
        keep >= snapshot.requests.length ? snapshot.requests : snapshot.requests.slice(0, keep);
      return {
        generatedAt: new Date().toISOString(),
        // The page URL is the likeliest credential carrier here.
        url: typeof location === "undefined" ? null : redactUrl(location.href),
        count: requests.length,
        retained: snapshot.requests.length,
        truncated: requests.length < snapshot.requests.length,
        requests,
      };
    },
    diagnostics() {
      const at = now();
      const latest = store.peek();
      const payload: Record<string, unknown> = {
        generatedAt: new Date().toISOString(),
        userAgent: typeof navigator === "undefined" ? null : navigator.userAgent,
        url: typeof location === "undefined" ? null : redactUrl(location.href),
        // From the last published snapshot: diagnostics runs on every roster read.
        metrics: latest.order.map((id) => {
          const view = metricView(latest, id);
          return {
            id,
            status: view.status,
            severity: view.severity,
            // `NaN` would become `null` in JSON anyway; keep both shapes the same.
            value: Number.isFinite(view.value) ? view.value : null,
            unit: view.unit,
          };
        }),
      };
      const custom: Record<string, unknown> = Object.create(null);
      for (const collector of collectors) {
        if (isMetricId(collector.id)) payload[collector.id] = collector.diagnostics(at);
        else custom[collector.id] = collector.diagnostics(at);
      }
      if (Object.keys(custom).length > 0) payload.custom = custom;
      // A second pass, for a value added above.
      return redact(payload);
    },
    flush() {
      publish();
      store.flush();
    },
  };
}
