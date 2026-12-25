/**
 * Everything here goes into a ticket, so most tests try to get a credential out of the snapshot.
 * The rest prove that a snapshot which couldn't read something says so in its output.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { REDACTED } from "../../../runtime";
import { collectDiagnostics } from "../../../core/diagnostics";
import { fakeExtensionApi, installClipboard } from "@nejcm/dev-toolbar/testing";
import {
  countOccurrences,
  createDiagnosticsRuntime,
  renderJson,
  renderMarkdown,
  startDownload,
} from "../runtime";
import type {
  DevToolbarExtension,
  ExtensionDiagnostics,
  ExtensionRuntimeApi,
} from "../../../core/contract";
import type { DiagnosticSnapshot } from "../types";

const storage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
};

type Roster = readonly ExtensionDiagnostics[] | (() => readonly ExtensionDiagnostics[]);

const api = (roster: Roster = []): ExtensionRuntimeApi =>
  fakeExtensionApi({
    storage: storage(),
    getDiagnostics: typeof roster === "function" ? roster : () => roster,
  }).api;

const started = (
  options: Parameters<typeof createDiagnosticsRuntime>[0] = {},
  roster: Roster = [],
) => {
  const runtime = createDiagnosticsRuntime(options);
  const stop = runtime.start(api(roster));
  return { runtime, stop };
};

const find = (snapshot: DiagnosticSnapshot, id: string) =>
  snapshot.contributions.find((entry) => entry.id === id);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("redaction on the way in", () => {
  it("masks a credential nested under innocent keys, at depth", () => {
    const { runtime, stop } = started({}, [
      {
        id: "app-state",
        label: "App state",
        status: "ok",
        data: {
          settings: {
            profile: {
              identity: { refreshToken: "rt-nested-secret", name: "Ada" },
            },
          },
        },
      },
    ]);
    const snapshot = runtime.capture();
    const json = renderJson(snapshot);

    expect(json).not.toContain("rt-nested-secret");
    expect(json).toContain(REDACTED);
    // Not over-masked: the sibling is still readable.
    expect(json).toContain("Ada");
    stop();
  });

  it("masks credential-shaped values under keys that look innocent", () => {
    const { runtime, stop } = started({}, [
      {
        id: "notes",
        label: "Notes",
        status: "ok",
        data: {
          note: "Bearer abcdefghijklmnop",
          jot: "aaaaaaaa.bbbbbbbb.cccccccc",
          docs: "https://api.test/v1?access_token=super-secret&page=2",
        },
      },
    ]);
    const json = renderJson(runtime.capture());

    expect(json).not.toContain("abcdefghijklmnop");
    expect(json).toContain("Bearer [redacted]");
    expect(json).not.toContain("aaaaaaaa.bbbbbbbb.cccccccc");
    expect(json).not.toContain("super-secret");
    expect(json).toContain("page=2");
    stop();
  });

  it("does NOT catch a bare secret under an innocent key — the documented limit", () => {
    // Known limit, pinned: `redact()` matches keys and value shapes and is not a scanner. The panel
    // exists so a human is the last check.
    const { runtime, stop } = started({}, [
      { id: "x", label: "X", status: "ok", data: { memo: "tok-live-abcdef" } },
    ]);
    expect(renderJson(runtime.capture())).toContain("tok-live-abcdef");
    stop();
  });

  it("redacts before serialising, which is what the Markdown proves", () => {
    // Stringify-then-redact would leak this: every nested key would be characters in a value. The
    // Markdown fences JSON inside text.
    const { runtime, stop } = started({}, [
      {
        id: "env",
        label: "Environment",
        status: "ok",
        data: { extra: { identity: { authToken: "abcdef123456" } } },
      },
    ]);
    const markdown = renderMarkdown(runtime.capture());
    expect(markdown).not.toContain("abcdef123456");
    expect(markdown).toContain(REDACTED);
    stop();
  });

  it("masks the page URL and the referrer by name, not by luck", () => {
    // The URL after an OAuth implicit callback is the likeliest credential carrier.
    // `history.replaceState` lets a test put a real query on `location`.
    const original = `${location.pathname}${location.search}${location.hash}`;
    history.replaceState({}, "", "/cb?access_token=leaky&page=2");
    const referrer = Object.getOwnPropertyDescriptor(Document.prototype, "referrer");
    Object.defineProperty(document, "referrer", {
      configurable: true,
      get: () => "https://idp.test/authorize?client_secret=also-leaky",
    });

    const { runtime, stop } = started();
    const snapshot = runtime.capture();
    const json = renderJson(snapshot);

    history.replaceState({}, "", original);
    if (referrer) Object.defineProperty(document, "referrer", referrer);
    else Reflect.deleteProperty(document, "referrer");

    expect(json).not.toContain("leaky");
    expect(json).not.toContain("also-leaky");
    expect(snapshot.page.url).toContain("access_token=[redacted]");
    expect(snapshot.page.url).toContain("page=2");
    expect(snapshot.page.referrer).toContain("client_secret=[redacted]");
    stop();
  });

  it("redacts a long task's container attribution", () => {
    // The reader's own pass, for a credential-shaped container name; the monitor already masks
    // `containerSrc`.
    let emit: ((entries: unknown[]) => void) | null = null;
    class Fake {
      static supportedEntryTypes = ["longtask", "event", "layout-shift"];
      #callback: (list: { getEntries(): unknown[] }) => void;
      constructor(callback: (list: { getEntries(): unknown[] }) => void) {
        this.#callback = callback;
      }
      observe({ type }: { type: string }) {
        if (type !== "longtask") return;
        emit = (entries) => this.#callback({ getEntries: () => entries });
      }
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", Fake);

    const { runtime, stop } = started({ windowMs: 1_000_000 });
    (emit as unknown as (entries: unknown[]) => void)([
      {
        entryType: "longtask",
        startTime: 1,
        duration: 90,
        attribution: [
          {
            containerType: "iframe",
            containerName: "Bearer abcdefghijklmnop",
            containerSrc: "https://cdn.test/w.js?api_key=super-secret",
          },
        ],
      },
    ]);

    const snapshot = runtime.capture();
    const json = renderJson(snapshot);
    expect(snapshot.responsiveness.longTasks.count).toBe(1);
    expect(json).not.toContain("abcdefghijklmnop");
    expect(json).not.toContain("super-secret");
    expect(snapshot.responsiveness.longTasks.worst?.attribution).toContain("Bearer [redacted]");
    stop();
  });

  it("redacts a contributor's thrown message, through the real pipeline", () => {
    // Through `collectDiagnostics` with an extension that really throws. A hand-built roster entry
    // once hid a leak: core never emits a bare URL as `error`.
    const failing: DevToolbarExtension = {
      id: "net",
      label: "Net",
      diagnostics: () => {
        // What fetch, undici and axios throw: the request URL in the message.
        throw new Error("https://api.test/refresh?refresh_token=super-secret");
      },
    };
    const { runtime, stop } = started({}, () => collectDiagnostics([failing]));
    const snapshot = runtime.capture();

    expect(renderJson(snapshot)).not.toContain("super-secret");
    expect(renderMarkdown(snapshot)).not.toContain("super-secret");
    expect(find(snapshot, "net")?.error).toBe(
      "Error: https://api.test/refresh?refresh_token=[redacted]",
    );
    expect(snapshot.omissions[0]?.reason).toContain("refresh_token=[redacted]");
    stop();
  });

  it("redacts the error's name as well as its message", () => {
    // `error.name` is a writable own property, so it is foreign data too.
    const named = (name: string, message: string) => {
      const error = new Error(message);
      error.name = name;
      return error;
    };
    const failing: DevToolbarExtension = {
      id: "net",
      label: "Net",
      diagnostics: () => {
        throw named("Bearer roster-name-LEAK", "boom");
      },
    };
    const { runtime, stop } = started(
      {
        // `describeSafely`'s path, with a JWT-shaped name.
        app: () => {
          throw named("aaaaaaaa.bbbbbbbb.cccccccc", "nope");
        },
      },
      () => collectDiagnostics([failing]),
    );
    const snapshot = runtime.capture();
    const corpus = `${renderJson(snapshot)}\n${renderMarkdown(snapshot)}`;

    expect(corpus).not.toContain("roster-name-LEAK");
    expect(corpus).not.toContain("aaaaaaaa.bbbbbbbb.cccccccc");
    expect(find(snapshot, "net")?.error).toBe("Bearer [redacted]: boom");
    expect(snapshot.omissions.find((o) => o.id === "app")?.reason).toContain("[redacted]: nope");
    stop();
  });

  it("leaves an ordinary error name readable", () => {
    const failing: DevToolbarExtension = {
      id: "net",
      label: "Net",
      diagnostics: () => {
        throw new TypeError("no");
      },
    };
    const { runtime, stop } = started({}, () => collectDiagnostics([failing]));
    expect(find(runtime.capture(), "net")?.error).toBe("TypeError: no");
    stop();
  });

  it("redacts a source's and an app getter's thrown message", () => {
    // The two sibling paths through `describeParts`.
    const { runtime, stop } = started({
      app: () => {
        throw new Error("https://idp.test/token?access_token=APP-LEAK");
      },
      sources: [
        {
          id: "router",
          read: () => {
            throw new TypeError("https://api.test/x?access_token=SRC-LEAK");
          },
        },
      ],
    });
    const snapshot = runtime.capture();
    const json = renderJson(snapshot);

    expect(json).not.toContain("APP-LEAK");
    expect(json).not.toContain("SRC-LEAK");
    expect(find(snapshot, "router")?.error).toBe(
      "TypeError: https://api.test/x?access_token=[redacted]",
    );
    expect(snapshot.omissions.map((entry) => entry.id).sort()).toEqual(["app", "router"]);
    for (const omission of snapshot.omissions) {
      expect(omission.reason).toContain("access_token=[redacted]");
    }
    stop();
  });

  it("tags a getter that throws while redact() walks it, instead of surfacing its message", () => {
    // `redact()` absorbs the throw and tags the property, so the contribution comes back "ok".
    const hostile = {
      get detail(): string {
        throw new Error("https://api.test/x?client_secret=WALK-LEAK");
      },
    };
    const { runtime, stop } = started({}, [{ id: "g", label: "G", status: "ok", data: hostile }]);
    const snapshot = runtime.capture();

    expect(renderJson(snapshot)).not.toContain("WALK-LEAK");
    expect(find(snapshot, "g")?.status).toBe("ok");
    expect(find(snapshot, "g")?.data).toEqual({ detail: "[getter threw]" });
    stop();
  });

  it("redacts the failed-snapshot omission reason", () => {
    // Regression: the omissions banner had no redaction at all.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const runtime = createDiagnosticsRuntime({
      sources: {
        // Not an array, so the `for…of` in the build throws, here with a credential in the message.
        [Symbol.iterator]: () => {
          throw new Error("https://api.test/boot?password=BUILD-LEAK");
        },
      } as never,
    });
    const snapshot = runtime.capture();

    expect(snapshot.omissions[0]?.label).toBe("The whole snapshot");
    expect(renderJson(snapshot)).not.toContain("BUILD-LEAK");
    expect(renderMarkdown(snapshot)).not.toContain("BUILD-LEAK");
    expect(snapshot.omissions[0]?.reason).toContain("password=[redacted]");
  });

  it("does not pretend to find a credential embedded in a sentence", () => {
    // Known limit, pinned: `redactProse()` masks a whole-value credential and every `scheme://…`
    // run, not a bare `Bearer …` in a sentence.
    const { runtime, stop } = started({}, [
      {
        id: "net",
        label: "Net",
        status: "failed",
        error: "refresh failed for Bearer abcdefghijklmnop",
      },
    ]);
    expect(renderJson(runtime.capture())).toContain("abcdefghijklmnop");
    stop();
  });

  it("keeps a key literally called __proto__ as data", () => {
    const raw: Record<string, unknown> = {};
    Object.defineProperty(raw, "__proto__", {
      value: { nested: "kept" },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const { runtime, stop } = started({}, [{ id: "p", label: "P", status: "ok", data: raw }]);
    expect(renderJson(runtime.capture())).toContain("kept");
    stop();
  });

  it("counts the masks it applied, so masking is visible", () => {
    const { runtime, stop } = started({}, [
      {
        id: "s",
        label: "S",
        status: "ok",
        data: { apiKey: "one", nested: { password: "two" } },
      },
    ]);
    runtime.capture();
    expect(runtime.maskedCount()).toBe(2);
    // Regression: the first version counted the footer's own mention of the mask.
    expect(runtime.render("markdown")).toContain("2 values masked");
    expect(runtime.render("json")).toContain("apiKey");
    stop();
  });

  it("counts a mask that went into a URL query", () => {
    // Regression: the mask was percent-encoded in URLs, so a literal count reported zero.
    // `countMasked` still searches the encoded form for a mask like `██`.
    const { runtime, stop } = started({}, [
      {
        id: "env",
        label: "Env",
        status: "ok",
        data: { apiEndpoint: "https://api.test/v2?access_token=super-secret" },
      },
    ]);
    runtime.capture();
    const json = runtime.render("json");

    expect(json).not.toContain("super-secret");
    // Literal and greppable, not `%5Bredacted%5D`.
    expect(json).toContain(`access_token=${REDACTED}`);
    expect(json).not.toContain("%5Bredacted%5D");

    expect(runtime.maskedCount()).toBe(1);
    const markdown = runtime.render("markdown");
    expect(markdown).toContain("1 value masked");
    expect(markdown).not.toContain("No values were masked");
    stop();
  });

  it("counts a mask that a URL still percent-encodes", () => {
    // `██` is not URL-safe, so `redactUrl` percent-encodes it in a query.
    const { runtime, stop } = started({ redactOptions: { mask: "██" } }, [
      {
        id: "env",
        label: "Env",
        status: "ok",
        data: { apiEndpoint: "https://api.test/v2?access_token=super-secret" },
      },
    ]);
    runtime.capture();
    const json = runtime.render("json");

    expect(json).not.toContain("super-secret");
    expect(json).toContain("%E2%96%88");
    expect(json).not.toContain("██");
    expect(runtime.maskedCount()).toBe(1);
    stop();
  });

  it("counts both encodings together without double-counting either", () => {
    const { runtime, stop } = started({}, [
      {
        id: "env",
        label: "Env",
        status: "ok",
        data: {
          apiEndpoint: "https://api.test/v2?access_token=super-secret",
          apiKey: "plain-secret",
        },
      },
    ]);
    runtime.capture();
    expect(runtime.maskedCount()).toBe(2);
    stop();
  });

  it("does not double-count a mask that percent-encodes to itself", () => {
    // A plain-ASCII mask encodes to itself, so counting both forms would report it twice.
    const { runtime, stop } = started({ redactOptions: { mask: "MASKED" } }, [
      { id: "s", label: "S", status: "ok", data: { apiKey: "one" } },
    ]);
    runtime.capture();
    expect(runtime.render("json")).toContain("MASKED");
    expect(runtime.maskedCount()).toBe(1);
    stop();
  });

  it("honours a custom mask and extraKeys", () => {
    const { runtime, stop } = started(
      { redactOptions: { mask: "██", extraKeys: ["favouritecolour"] } },
      [
        {
          id: "s",
          label: "S",
          status: "ok",
          data: { favouriteColour: "green" },
        },
      ],
    );
    runtime.capture();
    const json = runtime.render("json");
    expect(json).not.toContain("green");
    expect(json).toContain("██");
    expect(runtime.maskedCount()).toBe(1);
    expect(runtime.render("markdown")).toContain("1 value masked as `██`");
    stop();
  });
});

describe("omissions are visible", () => {
  it("records a contributor that threw, in the roster and in the banner", () => {
    const { runtime, stop } = started({}, [
      { id: "ok", label: "Fine", status: "ok", data: { a: 1 } },
      { id: "boom", label: "Boom", status: "failed", error: "Error: exploded" },
    ]);
    const snapshot = runtime.capture();

    expect(find(snapshot, "boom")).toEqual({
      id: "boom",
      label: "Boom",
      status: "failed",
      error: "Error: exploded",
    });
    expect(snapshot.omissions.map((entry) => entry.id)).toEqual(["boom"]);
    const markdown = renderMarkdown(snapshot);
    expect(markdown).toContain("Incomplete — 1 thing could not be included");
    expect(markdown.indexOf("Incomplete")).toBeLessThan(markdown.indexOf("## Page"));
    expect(renderJson(snapshot)).toContain('"omissions"');
    stop();
  });

  it("lists an extension that contributed nothing rather than dropping it", () => {
    const { runtime, stop } = started({}, [{ id: "quiet", label: "Quiet", status: "absent" }]);
    const snapshot = runtime.capture();
    expect(find(snapshot, "quiet")?.status).toBe("absent");
    expect(snapshot.omissions[0]?.reason).toContain("declares no diagnostics()");
    expect(renderMarkdown(snapshot)).toContain("Quiet — `quiet`");
    stop();
  });

  it("survives an unserialisable contribution and names the culprit", () => {
    const { runtime, stop } = started({}, [
      { id: "big", label: "Big", status: "ok", data: { size: 10n } },
      { id: "next", label: "Next", status: "ok", data: { fine: true } },
    ]);
    const snapshot = runtime.capture();

    expect(find(snapshot, "big")?.status).toBe("unserialisable");
    expect(find(snapshot, "big")?.error).toContain("BigInt");
    expect(find(snapshot, "next")?.status).toBe("ok");
    expect(() => renderJson(snapshot)).not.toThrow();
    expect(renderJson(snapshot)).toContain('"fine": true');
    expect(snapshot.omissions.map((entry) => entry.id)).toEqual(["big"]);
    stop();
  });

  it("turns a contribution whose getter throws into a tagged property, not an omission", () => {
    // `redact()` tags a throwing getter, so this costs no omission line.
    const hostile = {
      get detail(): string {
        throw new Error("getter exploded");
      },
    };
    const { runtime, stop } = started({}, [{ id: "g", label: "G", status: "ok", data: hostile }]);
    const snapshot = runtime.capture();
    expect(find(snapshot, "g")?.status).toBe("ok");
    expect(find(snapshot, "g")?.data).toEqual({ detail: "[getter threw]" });
    expect(snapshot.omissions).toHaveLength(0);
    stop();
  });

  it("turns a cycle into a tag rather than a serialisation failure", () => {
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic["self"] = cyclic;
    const { runtime, stop } = started({}, [{ id: "c", label: "C", status: "ok", data: cyclic }]);
    const snapshot = runtime.capture();
    expect(find(snapshot, "c")?.status).toBe("ok");
    expect(renderJson(snapshot)).toContain("[circular]");
    stop();
  });

  it("treats a contributor that returned undefined as absent, not as ok", () => {
    const { runtime, stop } = started({}, [{ id: "u", label: "U", status: "ok", data: undefined }]);
    const snapshot = runtime.capture();
    expect(find(snapshot, "u")?.status).toBe("absent");
    expect(snapshot.omissions).toHaveLength(1);
    stop();
  });

  it("says the roster could not be read at all before start(api)", () => {
    const runtime = createDiagnosticsRuntime();
    const snapshot = runtime.capture();
    expect(snapshot.toolbar.gathered).toBe(false);
    expect(snapshot.contributions).toEqual([]);
    expect(snapshot.omissions[0]?.id).toBe("*");
    expect(snapshot.omissions[0]?.reason).toContain("had not started");
    expect(renderMarkdown(snapshot)).toContain("Incomplete");
  });

  it("contains core's own aggregation failure rather than letting it escape", () => {
    const { runtime, stop } = started({}, () => {
      throw new Error("core exploded");
    });
    const snapshot = runtime.capture();
    expect(snapshot.toolbar.gathered).toBe(false);
    expect(snapshot.omissions.some((entry) => entry.id === "*")).toBe(true);
    expect(snapshot.contributions.find((entry) => entry.id === "*")?.error).toContain(
      "core's getDiagnostics() threw",
    );
    stop();
  });

  it("does not list itself", () => {
    const { runtime, stop } = started({ id: "diagnostics" }, [
      { id: "diagnostics", label: "Diagnostics", status: "absent" },
      { id: "other", label: "Other", status: "ok", data: 1 },
    ]);
    const snapshot = runtime.capture();
    expect(snapshot.contributions.map((entry) => entry.id)).toEqual(["other"]);
    expect(snapshot.toolbar.capturedBy).toBe("diagnostics");
    stop();
  });
});

describe("app context and sources", () => {
  it("reads a function app context and redacts it", () => {
    const { runtime, stop } = started({
      app: () => ({ release: "2026.9.1", session: "sess-abc" }),
    });
    const snapshot = runtime.capture();
    expect(snapshot.app).toEqual({ release: "2026.9.1", session: REDACTED });
    expect(snapshot.omissions).toEqual([]);
    expect(renderMarkdown(snapshot)).toContain("## App context");
    stop();
  });

  it("masks a credential-shaped Error name held in the app context, in both formats", () => {
    const lastError = Object.assign(new Error("ordinary"), { name: "Bearer abcdefghijklmnop" });
    const { runtime, stop } = started({ app: { lastError } });
    const snapshot = runtime.capture();
    expect(snapshot.app).toEqual({
      lastError: { name: `Bearer ${REDACTED}`, message: "ordinary" },
    });
    expect(renderJson(snapshot)).not.toContain("abcdefghijklmnop");
    expect(renderMarkdown(snapshot)).not.toContain("abcdefghijklmnop");
    stop();
  });

  it("degrades to a visible omission when the app getter throws", () => {
    const { runtime, stop } = started(
      {
        app: () => {
          throw new Error("no session yet");
        },
      },
      [{ id: "quiet", label: "Quiet", status: "absent" }],
    );
    const snapshot = runtime.capture();
    expect(snapshot.app).toBeNull();
    // The missing app context leads the list, which needs another omission to mean anything.
    expect(snapshot.omissions.map((entry) => entry.id)).toEqual(["app", "quiet"]);
    expect(snapshot.omissions[0]?.reason).toContain("no session yet");
    expect(renderMarkdown(snapshot)).not.toContain("## App context");
    stop();
  });

  it("treats a source exactly like an extension contribution", () => {
    const { runtime, stop } = started({
      sources: [
        { id: "router", label: "Router", read: () => ({ path: "/x" }) },
        {
          id: "store",
          read: () => {
            throw new Error("store is mid-migration");
          },
        },
      ],
    });
    const snapshot = runtime.capture();
    expect(find(snapshot, "router")?.data).toEqual({ path: "/x" });
    expect(find(snapshot, "store")?.status).toBe("failed");
    expect(find(snapshot, "store")?.label).toBe("store");
    expect(snapshot.omissions.map((entry) => entry.id)).toEqual(["store"]);
    stop();
  });

  it("never throws out of capture() when the whole build fails", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // `sources` given as an object reaches a `for…of` that no inner `try` covers, so this tests the
    // outer guard.
    const runtime = createDiagnosticsRuntime({
      sources: { router: () => 1 } as never,
    });
    const snapshot = runtime.capture();

    expect(snapshot.omissions[0]?.label).toBe("The whole snapshot");
    expect(snapshot.omissions[0]?.reason).toContain("building it threw");
    expect(renderMarkdown(snapshot)).toContain("Incomplete");
    expect(() => renderJson(snapshot)).not.toThrow();
    expect(error).toHaveBeenCalled();
  });

  it("produces a failed snapshot even when Date is broken as well", () => {
    // Both conditions are needed: a build that fails, and a clock that fails while that is being
    // reported.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const realDate = Date;
    vi.stubGlobal(
      "Date",
      class extends realDate {
        override toISOString(): string {
          throw new Error("clock exploded");
        }
      },
    );
    const runtime = createDiagnosticsRuntime({
      sources: { router: () => 1 } as never,
    });
    const captured: DiagnosticSnapshot[] = [];
    expect(() => {
      captured.push(runtime.capture());
    }).not.toThrow();
    vi.stubGlobal("Date", realDate);

    const snapshot = captured[0] as DiagnosticSnapshot;
    // Stamped only by `failedSnapshot`.
    expect(snapshot.omissions[0]?.label).toBe("The whole snapshot");
    expect(snapshot.generatedAt).toBe("unknown");
    expect(() => renderJson(snapshot)).not.toThrow();
    expect(renderMarkdown(snapshot)).toContain("Incomplete");
    expect(error).toHaveBeenCalled();
  });

  it("produces a failed snapshot when the responsiveness monitor throws too", () => {
    // The failure path reads the monitor, so an unreadable monitor must not turn "the capture
    // failed" into a throw.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const runtime = createDiagnosticsRuntime({
      now: () => {
        throw new Error("clock exploded");
      },
    });
    const captured: DiagnosticSnapshot[] = [];
    expect(() => {
      captured.push(runtime.capture());
    }).not.toThrow();

    const snapshot = captured[0] as DiagnosticSnapshot;
    expect(snapshot.omissions[0]?.label).toBe("The whole snapshot");
    expect(snapshot.responsiveness.longTasks.support).toBe("failed");
    expect(snapshot.responsiveness.longTasks.note).toContain("could not be read");
    expect(snapshot.responsiveness.longTasks.count).toBeNull();
    expect(renderMarkdown(snapshot)).toContain("Incomplete");
    expect(error).toHaveBeenCalled();
  });

  it("survives a host whose performance.now throws, end to end", () => {
    // Three clocks are read during one capture: this module's, the monitor's, and the throttled
    // store's, which is read after the build.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("performance", {
      now: () => {
        throw new Error("perf exploded");
      },
    });
    const runtime = createDiagnosticsRuntime();
    expect(() => runtime.capture()).not.toThrow();
    expect(runtime.latest()).not.toBeNull();
  });

  it("degrades rather than throwing when the host has broken Date", () => {
    // Regression: `failedSnapshot` called `new Date().toISOString()` itself, so a patched clock
    // threw out of a click handler.
    const realDate = Date;
    vi.stubGlobal(
      "Date",
      class extends realDate {
        override toISOString(): string {
          throw new Error("clock exploded");
        }
      },
    );
    const runtime = createDiagnosticsRuntime();
    const captured: DiagnosticSnapshot[] = [];
    expect(() => {
      captured.push(runtime.capture());
    }).not.toThrow();
    vi.stubGlobal("Date", realDate);
    expect(captured[0]?.generatedAt).toBe("unknown");
  });
});

describe("output", () => {
  it("says it is complete, with a count, when nothing was omitted", () => {
    const { runtime, stop } = started({}, [{ id: "a", label: "A", status: "ok", data: 1 }]);
    const markdown = renderMarkdown(runtime.capture());
    expect(markdown).toContain("Complete: 1 of 1 contributions included.");
    expect(markdown).not.toContain("Incomplete");
    stop();
  });

  it("never prints a bare null where a window was simply empty", () => {
    // jsdom supports no entry type, so an observing engine over a quiet window is faked. The naive
    // rendering printed "worst null ms (null)".
    class Idle {
      static supportedEntryTypes = ["longtask", "event", "layout-shift"];
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", Idle);
    const { runtime, stop } = started();
    const markdown = renderMarkdown(runtime.capture());

    expect(markdown).toContain("- **Interactions:** 0 (0 event entries)");
    expect(markdown).toContain("- **Long tasks:** 0");
    expect(markdown).toContain("- **Layout shifts:** 0");
    expect(markdown).not.toMatch(/\bnull\b/);
    stop();
  });

  it("prints the raw entry count beside grouped interactions, singular when one", () => {
    // interactionId 0: an event entry but not an interaction.
    let emit: ((entries: unknown[]) => void) | null = null;
    class Fake {
      static supportedEntryTypes = ["longtask", "event", "layout-shift"];
      #callback: (list: { getEntries(): unknown[] }) => void;
      constructor(callback: (list: { getEntries(): unknown[] }) => void) {
        this.#callback = callback;
      }
      observe({ type }: { type: string }) {
        if (type !== "event") return;
        emit = (entries) => this.#callback({ getEntries: () => entries });
      }
      disconnect() {}
    }
    vi.stubGlobal("PerformanceObserver", Fake);

    const { runtime, stop } = started({ windowMs: 1_000_000 });
    (emit as unknown as (entries: unknown[]) => void)([
      { entryType: "event", name: "mouseover", startTime: 1, duration: 120, interactionId: 0 },
    ]);
    const markdown = renderMarkdown(runtime.capture());

    expect(markdown).toContain("- **Interactions:** 0 (1 event entry)");
    expect(markdown).not.toContain("event entries)");
    stop();
  });

  it("keeps the panel's mask count and the footer's in agreement", () => {
    // Regression: `maskedCount` counted the rendered text, whose footer names the mask.
    const { runtime, stop } = started({}, [
      { id: "s", label: "S", status: "ok", data: { apiKey: "one" } },
    ]);
    runtime.capture();
    expect(runtime.maskedCount()).toBe(1);
    expect(runtime.render("markdown")).toContain("1 value masked as `[redacted]`");
    // Once in the data, once in the footer's own sentence.
    expect(countOccurrences(runtime.render("markdown"), REDACTED)).toBe(2);
    stop();
  });

  it("fences a contribution with a longer run of backticks than it contains", () => {
    const { runtime, stop } = started({}, [
      { id: "md", label: "MD", status: "ok", data: { readme: "```js\nx\n```" } },
    ]);
    expect(renderMarkdown(runtime.capture())).toContain("````json");
    stop();
  });

  it("measures the longest run rather than assuming four is enough", () => {
    // This README holds a four-backtick fence, which a hard-coded one would end early.
    const { runtime, stop } = started({}, [
      { id: "md", label: "MD", status: "ok", data: { readme: "````\nx\n````" } },
    ]);
    const markdown = renderMarkdown(runtime.capture());
    expect(markdown).toContain("`````json");
    // The sections that follow are still headings, not fenced text.
    expect(markdown).toContain("\n---\n");
    stop();
  });

  it("escapes pipes and newlines in the Page table", () => {
    // Every value in the table is foreign: a raw `|` splits the row and a newline ends the table.
    vi.stubGlobal("navigator", {
      userAgent: "Fake/1.0 | evil\n| --- |\n| injected | row |",
      language: "en",
    });
    const { runtime, stop } = started();
    const markdown = renderMarkdown(runtime.capture());
    const table = markdown.slice(
      markdown.indexOf("## Page"),
      markdown.indexOf("## Responsiveness"),
    );
    expect(table).toContain("Fake/1.0 \\| evil");
    expect(table).not.toContain("| injected | row |");
    expect(table.split("| --- | --- |")).toHaveLength(2);
    stop();
  });

  it("keeps a filename free of characters a filesystem will not take", () => {
    const { runtime, stop } = started();
    const name = runtime.filename("json");
    expect(name).not.toContain(":");
    // A `.` inside the stamp would read as a second extension.
    expect(name.split(".")).toHaveLength(2);
    expect(name.endsWith(".json")).toBe(true);
    stop();
  });

  it("derives a predictable filename from generatedAt", () => {
    const { runtime, stop } = started();
    const snapshot = runtime.capture();
    const stamp = snapshot.generatedAt.replace(/[:.]/g, "-");
    expect(runtime.filename("json")).toBe(`dev-toolbar-diagnostics-${stamp}.json`);
    expect(runtime.filename("markdown")).toBe(`dev-toolbar-diagnostics-${stamp}.md`);
    // Reads the captured snapshot, not the clock.
    expect(runtime.filename("json")).toBe(runtime.filename("json"));
    stop();
  });

  it("renders the same text copy and download send", async () => {
    const clipboard = installClipboard();
    const { runtime, stop } = started({}, [{ id: "a", label: "A", status: "ok", data: { n: 1 } }]);
    try {
      runtime.capture();
      await expect(runtime.copy("markdown")).resolves.toBe(true);
      expect(clipboard.writes[0]).toBe(runtime.render("markdown"));
    } finally {
      clipboard.restore();
      stop();
    }
  });

  it("reports a failed copy rather than claiming success", async () => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: async () => {
          throw new Error("not focused");
        },
      },
    });
    const { runtime, stop } = started();
    runtime.capture();
    await expect(runtime.copy("json")).resolves.toBe(false);
    stop();
  });

  it("reports a failed copy when there is no clipboard API at all", async () => {
    vi.stubGlobal("navigator", {});
    const { runtime, stop } = started();
    await expect(runtime.copy("json")).resolves.toBe(false);
    stop();
  });

  it("persists the chosen format through the extension's storage", () => {
    const { runtime, stop } = started();
    expect(runtime.readFormat()).toBe("markdown");
    runtime.writeFormat("json");
    expect(runtime.readFormat()).toBe("json");
    stop();
  });

  it("removes the key rather than storing the default format", () => {
    const store = storage();
    const runtime = createDiagnosticsRuntime();
    runtime.start({ ...api(), storage: store });
    runtime.writeFormat("json");
    expect(store.getItem("format")).toBe("json");
    runtime.writeFormat("markdown");
    // Storage holds only what differs from the default.
    expect(store.getItem("format")).toBeNull();
    expect(runtime.readFormat()).toBe("markdown");
  });

  it("falls back to markdown when the stored format is nonsense", () => {
    const runtime = createDiagnosticsRuntime();
    const store = storage();
    store.setItem("format", "yaml");
    runtime.start({ ...api(), storage: store });
    expect(runtime.readFormat()).toBe("markdown");
  });

  it("ensure() captures once and latest() does not capture at all", () => {
    const { runtime, stop } = started();
    expect(runtime.latest()).toBeNull();
    const first = runtime.ensure();
    expect(runtime.ensure()).toBe(first);
    expect(runtime.latest()).toBe(first);
    expect(runtime.capture()).not.toBe(first);
    stop();
  });
});

describe("startDownload", () => {
  it("returns null rather than throwing where object URLs do not exist", () => {
    // jsdom implements `URL.createObjectURL` as of 30, so its absence is staged.
    vi.stubGlobal("URL", { ...URL, createObjectURL: undefined, revokeObjectURL: undefined });
    const { runtime, stop } = started();
    expect(runtime.download("json")).toBe(false);
    stop();
  });

  it("clicks an anchor it appends and removes, and defers revocation", () => {
    const created: string[] = [];
    const revoked: string[] = [];
    let clicked: { href: string; download: string; inDocument: boolean } | null = null;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: (blob: Blob) => {
        created.push(blob.type);
        return "blob:fake";
      },
      revokeObjectURL: (url: string) => void revoked.push(url),
    });
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      clicked = {
        href: this.href,
        download: this.download,
        inDocument: document.body.contains(this),
      };
    };

    const revoke = startDownload("hello", "a.md", "text/markdown");
    HTMLAnchorElement.prototype.click = realClick;

    expect(revoke).not.toBeNull();
    expect(created).toEqual(["text/markdown"]);
    expect(clicked).toEqual({
      href: "blob:fake",
      download: "a.md",
      // Firefox has historically ignored click() on a detached anchor.
      inDocument: true,
    });
    expect(document.querySelectorAll("a[download]")).toHaveLength(0);
    // Several browsers cancel the download if it is revoked synchronously.
    expect(revoked).toEqual([]);
    revoke?.();
    expect(revoked).toEqual(["blob:fake"]);
    revoke?.();
    expect(revoked).toEqual(["blob:fake"]);
  });

  it("bounds the revoker list without cancelling a download still in flight", () => {
    const revoked: string[] = [];
    let n = 0;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: () => `blob:${(n += 1)}`,
      revokeObjectURL: (url: string) => void revoked.push(url),
    });
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};

    const { runtime, stop } = started();
    runtime.capture();
    // More than the old cap of 8, which would have cancelled downloads still in flight.
    for (let index = 0; index < 12; index += 1) {
      expect(runtime.download("json")).toBe(true);
    }
    expect(revoked).toEqual([]);

    stop();
    HTMLAnchorElement.prototype.click = realClick;
    expect(revoked).toHaveLength(12);
  });

  it("revokes on a timer, and revokes only what is still live on teardown", () => {
    // Pruning spent revokers is memory-only and has no observable effect, so it is not pinned. What
    // is: nothing is revoked early, and everything is in the end.
    const revoked: string[] = [];
    let n = 0;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: () => `blob:${(n += 1)}`,
      revokeObjectURL: (url: string) => void revoked.push(url),
    });
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    vi.useFakeTimers();

    const { runtime, stop } = started();
    runtime.capture();
    for (let index = 0; index < 5; index += 1) runtime.download("json");
    vi.advanceTimersByTime(61_000);
    expect(revoked).toHaveLength(5);

    // Teardown revokes only what is still live.
    runtime.download("json");
    stop();
    vi.useRealTimers();
    HTMLAnchorElement.prototype.click = realClick;
    expect(revoked).toHaveLength(6);
  });

  it("starts a download even when setTimeout refuses", () => {
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: () => "blob:x",
      revokeObjectURL: () => {},
    });
    const realTimeout = globalThis.setTimeout;
    const realClick = HTMLAnchorElement.prototype.click;
    let clicked = false;
    HTMLAnchorElement.prototype.click = () => {
      clicked = true;
    };
    vi.stubGlobal("setTimeout", () => {
      throw new Error("no timers for you");
    });

    const revoke = startDownload("x", "a.md", "text/markdown");

    vi.stubGlobal("setTimeout", realTimeout);
    HTMLAnchorElement.prototype.click = realClick;
    // A missing revocation timer is no reason to refuse the download: the URL is revoked on
    // teardown.
    expect(clicked).toBe(true);
    expect(revoke).not.toBeNull();
    expect(revoke?.spent()).toBe(false);
  });

  it("revokes every outstanding object URL on teardown", () => {
    const revoked: string[] = [];
    let n = 0;
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: () => `blob:${(n += 1)}`,
      revokeObjectURL: (url: string) => void revoked.push(url),
    });
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};

    const { runtime, stop } = started();
    runtime.capture();
    expect(runtime.download("json")).toBe(true);
    expect(runtime.download("markdown")).toBe(true);
    stop();
    HTMLAnchorElement.prototype.click = realClick;

    expect(revoked).toEqual(["blob:1", "blob:2"]);
  });
});

describe("countOccurrences", () => {
  it("counts non-overlapping occurrences and tolerates an empty needle", () => {
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("abc", "z")).toBe(0);
    expect(countOccurrences("abc", "")).toBe(0);
  });
});

describe("publication guarantees", () => {
  it.each([
    ["id", "renamed"],
    ["label", "Renamed"],
    ["data", { count: 2 }],
  ] as const)("captures an isolated contribution.%s change exactly once", (field, value) => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockReturnValue(10);
    let entry: ExtensionDiagnostics = { id: "app", label: "App", status: "ok", data: { count: 1 } };
    const { runtime, stop } = started({}, () => [entry]);
    try {
      const before = runtime.capture();
      const listener = vi.fn();
      runtime.store.subscribe(listener);
      entry = { ...entry, [field]: value };
      const next = runtime.capture();
      expect(next).toEqual({
        ...before,
        contributions: [{ ...before.contributions[0], [field]: value }],
      });
      expect(runtime.store.getSnapshot().snapshot).toBe(next);
      expect(runtime.store.getSnapshot()).toBe(runtime.store.peek());
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      runtime.store.destroy();
      vi.useRealTimers();
    }
  });

  it.each(["id", "label", "reason"] as const)(
    "captures omission.%s and its contribution source exactly once",
    (field) => {
      vi.useFakeTimers();
      vi.spyOn(performance, "now").mockReturnValue(10);
      let entry: ExtensionDiagnostics = {
        id: "app",
        label: "App",
        status: "failed",
        error: "first",
      };
      const { runtime, stop } = started({}, () => [entry]);
      try {
        const before = runtime.capture();
        const listener = vi.fn();
        runtime.store.subscribe(listener);
        entry =
          field === "reason" ? { ...entry, error: "second" } : { ...entry, [field]: "Changed" };
        const next = runtime.capture();
        const omission = next.omissions.find(
          (item) => item.id === (field === "id" ? "Changed" : "app"),
        );
        const previous = before.omissions.find((item) => item.id === "app");
        expect(omission).toEqual({
          ...previous,
          [field]: field === "reason" ? expect.stringContaining("second") : "Changed",
        });
        expect(listener).toHaveBeenCalledTimes(1);
        expect(runtime.store.getSnapshot()).toBe(runtime.store.peek());
      } finally {
        stop();
        runtime.store.destroy();
        vi.useRealTimers();
      }
    },
  );

  it("publishes contribution status and the dependent omissions list", () => {
    let entry: ExtensionDiagnostics = { id: "app", label: "App", status: "absent" };
    const { runtime, stop } = started({}, () => [entry]);
    try {
      runtime.capture();
      const listener = vi.fn();
      runtime.store.subscribe(listener);
      entry = { id: "app", label: "App", status: "ok", data: { count: 1 } };
      runtime.capture();
      expect(runtime.store.getSnapshot().snapshot?.contributions).toEqual([entry]);
      expect(
        runtime.store.getSnapshot().snapshot?.omissions.some((item) => item.id === "app"),
      ).toBe(false);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      runtime.store.destroy();
    }
  });

  it("captures app changes only on demand; flush, microtasks and time never rebuild", async () => {
    vi.useFakeTimers();
    let app = { screen: "first" };
    const { runtime, stop } = started({ app: () => app });
    try {
      const listener = vi.fn();
      runtime.store.subscribe(listener);
      expect(runtime.latest()).toBeNull();
      expect(runtime.store.getSnapshot()).toBe(runtime.store.peek());
      const first = runtime.ensure();
      expect(listener).toHaveBeenCalledTimes(1);
      const state = runtime.store.getSnapshot();
      app = { screen: "second" };
      runtime.store.flush();
      await Promise.resolve();
      vi.advanceTimersByTime(1000);
      expect(runtime.latest()).toBe(first);
      expect(runtime.ensure()).toBe(first);
      expect(runtime.render("json")).toContain('"first"');
      runtime.summary();
      runtime.maskedCount();
      runtime.filename("json");
      expect(runtime.store.peek()).toBe(state);
      expect(listener).toHaveBeenCalledTimes(1);
      const second = runtime.capture();
      expect(second.app).toEqual(app);
      expect(runtime.store.getSnapshot()).toBe(runtime.store.peek());
      expect(runtime.store.getSnapshot()).toMatchObject({
        revision: state.revision + 1,
        capturedAt: expect.any(Number),
        snapshot: second,
      });
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      stop();
      runtime.store.destroy();
      vi.useRealTimers();
    }
  });

  it("an unchanged explicit capture still publishes; cached reads stay idle", () => {
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockReturnValue(10);
    const { runtime, stop } = started({ app: { screen: "same" } });
    try {
      const first = runtime.capture();
      const before = runtime.store.getSnapshot();
      const listener = vi.fn();
      runtime.store.subscribe(listener);
      expect(runtime.capture()).toEqual(first);
      expect(runtime.store.getSnapshot()).toEqual({ ...before, revision: before.revision + 1 });
      expect(runtime.store.getSnapshot()).not.toBe(before);
      expect(listener).toHaveBeenCalledTimes(1);
      const current = runtime.store.getSnapshot();
      runtime.ensure();
      runtime.render("json");
      runtime.render("markdown");
      runtime.summary();
      runtime.store.flush();
      expect(runtime.store.getSnapshot()).toBe(current);
      expect(runtime.store.peek()).toBe(current);
      expect(listener).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      runtime.store.destroy();
      vi.useRealTimers();
    }
  });
});
