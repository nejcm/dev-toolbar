/**
 * It must never report a number where the truth is "this browser cannot tell me". jsdom has no
 * `PerformanceObserver`, so a fake one drives the other states.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LONG_TASK_THRESHOLD_MS, createResponsivenessMonitor } from "../responsiveness";

type Callback = (list: { getEntries(): unknown[] }) => void;

interface FakeObserverControl {
  emit(entryType: string, entries: unknown[]): void;
  /** Hands the callback a list object directly, so it can be made hostile. */
  emitRaw(entryType: string, list: { getEntries(): unknown[] }): void;
  observed: string[];
  disconnects: number;
}

/**
 * `supported: null` means no `supportedEntryTypes` property at all (older engines). `throwFor`
 * lists types whose `observe()` throws (Safari).
 */
function installObserver(supported: string[] | null, throwFor: string[] = []): FakeObserverControl {
  const control: FakeObserverControl = {
    observed: [],
    disconnects: 0,
    emit(entryType, entries) {
      control.emitRaw(entryType, { getEntries: () => entries });
    },
    emitRaw(entryType, list) {
      for (const [type, callback] of callbacks) {
        if (type === entryType) callback(list);
      }
    },
  };
  const callbacks: [string, Callback][] = [];

  class FakeObserver {
    static supportedEntryTypes?: string[];
    #callback: Callback;
    constructor(callback: Callback) {
      this.#callback = callback;
    }
    observe({ type }: { type: string }) {
      if (throwFor.includes(type)) throw new Error(`no ${type} here`);
      control.observed.push(type);
      callbacks.push([type, this.#callback]);
    }
    disconnect() {
      control.disconnects += 1;
    }
  }
  if (supported !== null) FakeObserver.supportedEntryTypes = supported;

  vi.stubGlobal("PerformanceObserver", FakeObserver);
  return control;
}

const longTask = (startTime: number, duration: number, attribution?: unknown) => ({
  entryType: "longtask",
  name: "self",
  startTime,
  duration,
  ...(attribution === undefined ? {} : { attribution }),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createResponsivenessMonitor — honest degradation", () => {
  it("says unknown, not zero, when there is no PerformanceObserver", () => {
    // jsdom's default, made explicit.
    vi.stubGlobal("PerformanceObserver", undefined);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    const report = monitor.report();

    expect(report.longTasks.support).toBe("unavailable");
    expect(report.longTasks.count).toBeNull();
    expect(report.longTasks.totalBlockingMs).toBeNull();
    expect(report.longTasks.worst).toBeNull();
    expect(report.longTasks.note).toContain("no PerformanceObserver");
    expect(report.longTasks.note).toContain("not zero");
    expect(report.interactions.count).toBeNull();
    expect(report.layoutShifts.count).toBeNull();
  });

  it("says unsupported when the engine lists other entry types but not this one", () => {
    // Firefox's shape today: `event` yes, `longtask` and `layout-shift` no.
    installObserver(["event", "paint", "navigation"]);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    const report = monitor.report();

    expect(report.longTasks.support).toBe("unsupported");
    expect(report.longTasks.count).toBeNull();
    expect(report.longTasks.note).toContain('does not report "longtask"');
    expect(report.interactions.support).toBe("supported");
    expect(report.interactions.count).toBe(0);
    expect(report.layoutShifts.support).toBe("unsupported");
  });

  it("says failed, with the reason, when observe() throws for one type only", () => {
    // No `supportedEntryTypes`, so the only way to ask is to try, and one of the three refuses.
    const control = installObserver(null, ["layout-shift"]);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    const report = monitor.report();

    expect(control.observed).toEqual(["longtask", "event"]);
    expect(report.layoutShifts.support).toBe("failed");
    expect(report.layoutShifts.note).toContain("no layout-shift here");
    expect(report.layoutShifts.count).toBeNull();
    expect(report.longTasks.support).toBe("supported");
    expect(report.longTasks.count).toBe(0);
  });

  it("reports zero only when it is genuinely observing", () => {
    installObserver(["longtask", "event", "layout-shift"]);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    const report = monitor.report();
    expect(report.longTasks.support).toBe("supported");
    expect(report.longTasks.count).toBe(0);
    expect(report.longTasks.totalBlockingMs).toBe(0);
    expect(report.longTasks.note).toContain("Observed via PerformanceObserver");
  });
});

describe("createResponsivenessMonitor — measurement", () => {
  it("sums blocking time as the excess over the 50 ms threshold", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("longtask", [longTask(10, 60), longTask(100, 250)]);

    const tasks = monitor.report().longTasks;
    expect(tasks.count).toBe(2);
    expect(tasks.totalDurationMs).toBe(310);
    expect(tasks.totalBlockingMs).toBe(
      60 - LONG_TASK_THRESHOLD_MS + (250 - LONG_TASK_THRESHOLD_MS),
    );
    expect(tasks.worst).toEqual({
      startTime: 100,
      durationMs: 250,
      attribution: null,
    });
    expect(tasks.recent.map((sample) => sample.durationMs)).toEqual([250, 60]);
  });

  it("drops samples that have fallen out of the rolling window", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1 });
    monitor.start();
    // startTime 0 is far outside a 1 ms window ending at performance.now().
    control.emit("longtask", [longTask(0, 900)]);
    expect(monitor.report().longTasks.count).toBe(0);
  });

  it("reduces task attribution to one line and redacts the container URL", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("longtask", [
      longTask(5, 80, [
        {
          name: "unknown",
          containerType: "iframe",
          containerId: "widget",
          containerName: "billing",
          containerSrc: "https://cdn.test/w.js?access_token=super-secret",
        },
      ]),
    ]);
    const attribution = monitor.report().longTasks.worst?.attribution ?? "";
    expect(attribution).toContain("iframe");
    expect(attribution).toContain("#widget");
    expect(attribution).toContain("[name=billing]");
    expect(attribution).not.toContain("super-secret");
    expect(attribution).toContain("access_token=[redacted]");
  });

  it("counts slow interactions and names the worst event type", () => {
    const control = installObserver(["event"]);
    const monitor = createResponsivenessMonitor({
      windowMs: 1_000_000,
      slowInteractionMs: 200,
    });
    monitor.start();
    control.emit("event", [
      { startTime: 1, duration: 120, name: "pointerdown", interactionId: 1 },
      { startTime: 2, duration: 400, name: "click", interactionId: 2 },
    ]);
    const events = monitor.report().interactions;
    expect(events.count).toBe(2);
    expect(events.slowCount).toBe(1);
    expect(events.worstDurationMs).toBe(400);
    expect(events.worstType).toBe("click");
  });

  it("counts one click as one interaction, not one per event entry", () => {
    // Regression: one click emits five entries and was reported as five interactions. Only
    // pointerdown, pointerup and click carry its id; mousedown and mouseup get 0.
    installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000, slowInteractionMs: 200 });
    // Without `start()` the report is all nulls by design. Entries go in through the `ingest` seam.
    monitor.start();
    monitor.ingest("event", [
      { startTime: 1, duration: 210, name: "pointerdown", interactionId: 7 },
      { startTime: 2, duration: 240, name: "mousedown", interactionId: 0 },
      { startTime: 3, duration: 260, name: "pointerup", interactionId: 7 },
      { startTime: 4, duration: 250, name: "mouseup", interactionId: 0 },
      { startTime: 5, duration: 300, name: "click", interactionId: 7 },
    ]);
    const events = monitor.report().interactions;

    expect(events.count).toBe(1);
    expect(events.slowCount).toBe(1);
    expect(events.eventCount).toBe(5);
    // INP's definition: an interaction's duration is its longest entry.
    expect(events.worstDurationMs).toBe(300);
    expect(events.worstType).toBe("click");
    expect(events.note).toContain("interactionId");
  });

  it("excludes entries the spec gives interactionId 0, and says they are in eventCount", () => {
    // The spec gives interactionId 0 to hover, move, keypress, composition and mousedown/mouseup:
    // none is a user interaction.
    const control = installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000, slowInteractionMs: 200 });
    monitor.start();
    control.emit("event", [
      { startTime: 1, duration: 300, name: "mouseover", interactionId: 0 },
      { startTime: 2, duration: 120, name: "pointerover", interactionId: 0 },
      { startTime: 3, duration: 400, name: "click", interactionId: 4 },
    ]);
    const events = monitor.report().interactions;

    expect(events.count).toBe(1);
    expect(events.slowCount).toBe(1);
    expect(events.eventCount).toBe(3);
    expect(events.worstDurationMs).toBe(400);
    expect(events.worstType).toBe("click");
    expect(events.note).toContain("interactionId 0");
  });

  it("counts a zero-interaction window as zero interactions, not null", () => {
    // Nothing to count, but the browser is observing, so this is a real 0.
    const control = installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("event", [{ startTime: 1, duration: 300, name: "mouseover", interactionId: 0 }]);
    const events = monitor.report().interactions;

    expect(events.count).toBe(0);
    expect(events.slowCount).toBe(0);
    expect(events.eventCount).toBe(1);
    expect(events.worstDurationMs).toBeNull();
    expect(events.worstType).toBeNull();
  });

  it("falls back to one interaction per entry when the engine has no interactionId, and says so", () => {
    const control = installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000, slowInteractionMs: 200 });
    monitor.start();
    control.emit("event", [
      { startTime: 1, duration: 210, name: "pointerdown" },
      { startTime: 2, duration: 300, name: "click" },
    ]);
    const events = monitor.report().interactions;

    expect(events.count).toBe(2);
    expect(events.eventCount).toBe(2);
    expect(events.slowCount).toBe(2);
    expect(events.note).toContain("no interactionId");
    expect(events.note).toContain("counted separately");
  });

  it("does not claim the engine lacks interactionId just because the window is empty", () => {
    // Regression: the fallback note was derived from the window's samples, so every snapshot before
    // the first click claimed the engine has no interactionId.
    installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    const events = monitor.report().interactions;

    expect(events.count).toBe(0);
    expect(events.eventCount).toBe(0);
    expect(events.note).not.toContain("no interactionId");
    expect(events.note).toContain("Counted by interactionId");
    expect(events.note).toContain("0 raw event entries were reported");
  });

  it("keeps the no-interactionId verdict across reset, and re-asks it after stop", () => {
    // `reset()` only empties the rings, so it must not un-learn this. A `stop()`/`start()` cycle
    // may.
    const control = installObserver(["event"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("event", [{ startTime: 1, duration: 210, name: "click" }]);
    expect(monitor.report().interactions.note).toContain("no interactionId");

    monitor.reset();
    expect(monitor.report().interactions.note).toContain("no interactionId");

    monitor.stop();
    monitor.start();
    expect(monitor.report().interactions.note).not.toContain("no interactionId");
  });

  it("keeps the worst interaction when a burst of clicks exceeds the ring", () => {
    // Regression: grouping at report time let ~24 clicks evict the worst interaction. Grouping at
    // ingest costs one slot per click.
    installObserver(["event"]);
    const monitor = createResponsivenessMonitor({
      windowMs: 1_000_000,
      historySize: 120,
      slowInteractionMs: 200,
    });
    monitor.start();
    for (let click = 0; click < 30; click += 1) {
      const worstOfClick = click === 0 ? 900 : 120;
      const at = click * 10;
      monitor.ingest("event", [
        { startTime: at, duration: 40, name: "pointerdown", interactionId: click + 1 },
        { startTime: at + 1, duration: 30, name: "mousedown", interactionId: 0 },
        { startTime: at + 2, duration: 40, name: "pointerup", interactionId: click + 1 },
        { startTime: at + 3, duration: 30, name: "mouseup", interactionId: 0 },
        { startTime: at + 4, duration: worstOfClick, name: "click", interactionId: click + 1 },
      ]);
    }
    const events = monitor.report().interactions;

    expect(events.count).toBe(30);
    expect(events.eventCount).toBe(150);
    expect(events.slowCount).toBe(1);
    expect(events.worstDurationMs).toBe(900);
    expect(events.worstType).toBe("click");
  });

  it("says the figures are partial when the ring evicted a sample still inside the window", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000, historySize: 2 });
    monitor.start();
    control.emit("longtask", [longTask(1, 60), longTask(2, 60)]);
    expect(monitor.report().longTasks.note).not.toContain("Only the newest");

    control.emit("longtask", [longTask(3, 900)]);
    const tasks = monitor.report().longTasks;
    expect(tasks.count).toBe(2);
    expect(tasks.note).toContain("Only the newest 2 samples are counted");

    monitor.reset();
    expect(monitor.report().longTasks.note).not.toContain("Only the newest");
  });

  it("still says unknown, never zero, when event timing cannot be observed", () => {
    installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    const events = monitor.report().interactions;

    expect(events.count).toBeNull();
    expect(events.slowCount).toBeNull();
    expect(events.eventCount).toBeNull();
  });

  it("excludes layout shifts the browser attributed to recent input", () => {
    const control = installObserver(["layout-shift"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("layout-shift", [
      { startTime: 1, value: 0.25, hadRecentInput: false },
      { startTime: 2, value: 0.9, hadRecentInput: true },
    ]);
    const shifts = monitor.report().layoutShifts;
    expect(shifts.count).toBe(1);
    expect(shifts.total).toBe(0.25);
    expect(shifts.worst).toBe(0.25);
    expect(shifts.note).toContain("500 ms of user input are excluded");
  });

  it("redacts the reason an observe() failure gives, before it reaches a note", () => {
    // Browser-generated, but the note travels into a ticket. Masked on its own, not behind the
    // note's prose.
    const control = installObserver(null, []);
    void control;
    class Hostile {
      observe(): never {
        throw new Error("https://vendor.test/probe?api_key=OBSERVE-LEAK");
      }
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", Hostile);

    const monitor = createResponsivenessMonitor();
    monitor.start();
    const report = monitor.report();

    expect(report.longTasks.support).toBe("failed");
    expect(report.longTasks.note).not.toContain("OBSERVE-LEAK");
    expect(report.longTasks.note).toContain("api_key=[redacted]");
  });

  it("applies redactOptions to an observe() failure's reason", () => {
    class Hostile {
      observe(): never {
        throw new Error("https://app.test/?tenant=OBSERVE-LEAK");
      }
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", Hostile);

    const monitor = createResponsivenessMonitor({
      redactOptions: { extraKeys: ["tenant"], mask: "***" },
    });
    monitor.start();
    const note = monitor.report().longTasks.note;

    expect(note).not.toContain("OBSERVE-LEAK");
    expect(note).toContain("tenant=***");
  });

  it("applies redactOptions to long-task attribution", () => {
    installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({
      windowMs: 1_000_000,
      redactOptions: { extraKeys: ["tenant"], mask: "***" },
    });
    monitor.start();
    monitor.ingest("longtask", [
      {
        startTime: 1,
        duration: 90,
        attribution: [{ containerType: "iframe", containerSrc: "https://cdn.test/?tenant=LEAK" }],
      },
    ]);

    expect(monitor.report().longTasks.worst?.attribution).toBe(
      "iframe https://cdn.test/?tenant=***",
    );
  });

  it("survives an entry list that throws when it is read", () => {
    // Nothing upstream catches a throw from an observer callback. `ingest` screens entries, so the
    // reachable failure is `getEntries()`.
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();

    expect(() =>
      control.emitRaw("longtask", {
        getEntries: () => {
          throw new Error("entry list exploded");
        },
      }),
    ).not.toThrow();

    control.emit("longtask", [longTask(1, 100)]);
    expect(monitor.report().longTasks.count).toBe(1);
  });

  it("survives malformed entries without letting the callback throw", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    expect(() =>
      control.emit("longtask", [null, undefined, 42, "nope", { duration: "x" }]),
    ).not.toThrow();
    // A zero duration, not a NaN that would poison every sum.
    const tasks = monitor.report().longTasks;
    expect(tasks.count).toBe(1);
    expect(tasks.totalDurationMs).toBe(0);
  });
});

describe("createResponsivenessMonitor — lifecycle", () => {
  it("is idempotent and disconnects everything it observed", () => {
    const control = installObserver(["longtask", "event", "layout-shift"]);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    monitor.start();
    expect(control.observed).toEqual(["longtask", "event", "layout-shift"]);
    monitor.stop();
    expect(control.disconnects).toBe(3);
  });

  it("keeps tearing down when one disconnect throws", () => {
    class Broken {
      static supportedEntryTypes = ["longtask", "event", "layout-shift"];
      observe() {}
      disconnect() {
        throw new Error("nope");
      }
    }
    vi.stubGlobal("PerformanceObserver", Broken);
    const monitor = createResponsivenessMonitor();
    monitor.start();
    expect(() => monitor.stop()).not.toThrow();
  });

  it("stops claiming observation once it has been torn down", () => {
    const control = installObserver(["longtask", "event", "layout-shift"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("longtask", [longTask(1, 100)]);
    expect(monitor.report().longTasks.support).toBe("supported");

    monitor.stop();
    const report = monitor.report();
    // "supported" after teardown would describe a count that has stopped moving.
    expect(report.longTasks.support).toBe("stopped");
    expect(report.longTasks.count).toBeNull();
    expect(report.longTasks.note).toContain("has stopped");
    expect(report.interactions.support).toBe("stopped");
    expect(report.layoutShifts.support).toBe("stopped");

    // A type that was never available doesn't become "stopped".
    const never = createResponsivenessMonitor();
    never.stop();
    expect(never.report().longTasks.support).toBe("unavailable");
  });

  it("reports observedForMs as zero before start and after stop", () => {
    installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor();
    expect(monitor.report().observedForMs).toBe(0);
    monitor.start();
    monitor.stop();
    expect(monitor.report().observedForMs).toBe(0);
  });

  it("starts a new observation cycle without retained buffered samples", () => {
    /**
     * A restart builds new buffered observers. Regression: replayed entries accumulated over the
     * prior cycle's samples.
     */
    const control = installObserver(["longtask", "event", "layout-shift"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000, now: () => 100 });
    monitor.start();
    control.emit("longtask", [longTask(1, 100)]);
    expect(monitor.report().longTasks.count).toBe(1);

    monitor.stop();
    monitor.start();

    expect(monitor.report().longTasks.count).toBe(0);
    expect(monitor.report().interactions.count).toBe(0);
    expect(monitor.report().layoutShifts.count).toBe(0);
  });

  it("reset() clears the samples but not the support states", () => {
    const control = installObserver(["longtask"]);
    const monitor = createResponsivenessMonitor({ windowMs: 1_000_000 });
    monitor.start();
    control.emit("longtask", [longTask(1, 100)]);
    expect(monitor.report().longTasks.count).toBe(1);
    monitor.reset();
    expect(monitor.report().longTasks.count).toBe(0);
    expect(monitor.report().longTasks.support).toBe("supported");
  });
});
