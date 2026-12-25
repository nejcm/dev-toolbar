import { createThrottledStore, describeError } from "../../runtime";
import { parseList, readPreferenceIfReadable, writePreference } from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { ThrottledStore } from "../../runtime";
import type { AnyToolbarCommand, ExtensionRuntimeApi } from "../../core/contract";
import { filterCommands } from "./types";
import type { CommandMatch } from "./types";

/** Storage key holding the recently-run ids, most recent first. */
export const RECENT_KEY = "recent";

/** Byte for byte as stored before; an emptied list removes the key. */
const RECENT_PREFERENCE: Preference<string> = {
  key: RECENT_KEY,
  encoding: "string",
  fallback: "[]",
  isValue: (value): value is string => typeof value === "string",
};
export const RECENT_LIMIT = 6;

export const DEFAULT_SHORTCUT = "Mod+K";

export interface CommandMenuSnapshot {
  open: boolean;
  query: string;
  /** Index into `results`. `-1` when there is nothing to run. */
  activeIndex: number;
  /** Every command the palette could run, at the last enumeration. */
  commands: readonly AnyToolbarCommand[];
  /** `commands` filtered and ordered for display. */
  results: readonly CommandMatch[];
  /** Id of the latest command whose `run()` has not settled yet. */
  running: string | null;
  /** Every id whose `run()` has not settled yet, oldest first. */
  pending: readonly string[];
  /** A failed run, or a command that disappeared. */
  error: string | null;
  /** False until `start(api)` has run — before that there is no aggregation to read. */
  ready: boolean;
  recent: readonly string[];
}

export interface CommandMenuRuntimeOptions {
  /** `"Mod+K"` by default; `null` binds no key. */
  shortcut?: string | null;
  /** Override platform detection for `Mod`. Default: Meta on Apple platforms, Ctrl elsewhere. */
  apple?: boolean;
  /** Remember recently-run commands. Default `true`. */
  rememberRecent?: boolean;
}

export interface CommandMenuRuntime {
  readonly store: ThrottledStore<CommandMenuSnapshot>;
  readonly shortcut: ParsedHotkey | null;
  start(api: ExtensionRuntimeApi): () => void;
  /** Re-enumerates and opens. */
  open(): void;
  close(): void;
  toggle(): void;
  setQuery(query: string): void;
  /** Moves the active row, wrapping at both ends. */
  move(delta: number): void;
  setActiveIndex(index: number): void;
  /** Re-enumerates without changing anything else. */
  refresh(): void;
  /** Runs the active row, or a specific id. Resolves once it has settled. */
  run(id?: string): Promise<void>;
  diagnostics(): unknown;
}

export interface ParsedHotkey {
  key: string;
  code: string | null;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  mod: boolean;
}

const CODES: Record<string, string> = {
  " ": "Space",
  ".": "Period",
  ",": "Comma",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  "-": "Minus",
  "=": "Equal",
  "`": "Backquote",
};

const KEY_ALIASES: Record<string, string> = {
  space: " ",
  spacebar: " ",
};

function codeFor(key: string): string | null {
  if (key.length === 1) {
    if (key >= "a" && key <= "z") return `Key${key.toUpperCase()}`;
    if (key >= "0" && key <= "9") return `Digit${key}`;
    return CODES[key] ?? null;
  }
  return null;
}

/**
 * A copy of core's parser: extensions import only types from core. parity.test.ts keeps them in
 * step.
 */
export function parseHotkey(input: string): ParsedHotkey | null {
  const parsed: ParsedHotkey = {
    key: "",
    code: null,
    ctrl: false,
    meta: false,
    alt: false,
    shift: false,
    mod: false,
  };
  for (const raw of input.split("+")) {
    const part = raw.trim();
    if (part === "") continue;
    switch (part.toLowerCase()) {
      case "mod":
      case "cmdorctrl":
        parsed.mod = true;
        break;
      case "ctrl":
      case "control":
        parsed.ctrl = true;
        break;
      case "meta":
      case "cmd":
      case "command":
        parsed.meta = true;
        break;
      case "alt":
      case "option":
        parsed.alt = true;
        break;
      case "shift":
        parsed.shift = true;
        break;
      default: {
        const lower = part.toLowerCase();
        parsed.key = KEY_ALIASES[lower] ?? lower;
        break;
      }
    }
  }
  if (parsed.key === "") return null;
  parsed.code = codeFor(parsed.key);
  return parsed;
}

export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  const value = String(data ?? navigator.platform ?? navigator.userAgent ?? "");
  return /mac|iphone|ipad|ipod|darwin/i.test(value);
}

/** Exact in both directions: `Mod+K` must not fire for Ctrl+Shift+K. */
export function matchesHotkey(
  event: KeyboardEvent,
  hotkey: ParsedHotkey,
  apple: boolean = isApplePlatform(),
): boolean {
  let needCtrl = hotkey.ctrl;
  let needMeta = hotkey.meta;
  if (hotkey.mod) {
    if (apple) needMeta = true;
    else needCtrl = true;
  }
  if (event.ctrlKey !== needCtrl) return false;
  if (event.metaKey !== needMeta) return false;
  if (event.altKey !== hotkey.alt) return false;
  if (event.shiftKey !== hotkey.shift) return false;
  const key = typeof event.key === "string" ? event.key.toLowerCase() : "";
  if (key === hotkey.key) return true;
  return hotkey.code !== null && event.code === hotkey.code;
}

/** What the trigger prints, e.g. `⌘K` or `Ctrl K`. */
export function describeHotkey(
  hotkey: ParsedHotkey | null,
  apple: boolean = isApplePlatform(),
): string {
  if (!hotkey) return "";
  const parts: string[] = [];
  if (hotkey.mod) parts.push(apple ? "⌘" : "Ctrl");
  if (hotkey.ctrl) parts.push(apple ? "⌃" : "Ctrl");
  if (hotkey.alt) parts.push(apple ? "⌥" : "Alt");
  if (hotkey.shift) parts.push(apple ? "⇧" : "Shift");
  if (hotkey.meta && !hotkey.mod) parts.push(apple ? "⌘" : "Meta");
  parts.push(hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key);
  return apple ? parts.join("") : parts.join("+");
}

/** The `aria-keyshortcuts` spelling, which is not the printed one. */
export function ariaKeyshortcuts(
  hotkey: ParsedHotkey | null,
  apple: boolean = isApplePlatform(),
): string | undefined {
  if (!hotkey) return undefined;
  const parts: string[] = [];
  if (hotkey.mod) parts.push(apple ? "Meta" : "Control");
  if (hotkey.ctrl) parts.push("Control");
  if (hotkey.meta && !hotkey.mod) parts.push("Meta");
  if (hotkey.alt) parts.push("Alt");
  if (hotkey.shift) parts.push("Shift");
  parts.push(hotkey.key.toUpperCase());
  return parts.join("+");
}

const EMPTY: readonly AnyToolbarCommand[] = [];

function readRecent(raw: string | null): string[] {
  return parseList(raw, (value): value is string => typeof value === "string", RECENT_LIMIT);
}

export function createCommandMenuRuntime(
  options: CommandMenuRuntimeOptions = {},
): CommandMenuRuntime {
  const { shortcut = DEFAULT_SHORTCUT, apple = isApplePlatform(), rememberRecent = true } = options;

  const hotkey = shortcut === null ? null : parseHotkey(shortcut);

  const store = createThrottledStore<CommandMenuSnapshot>(
    {
      open: false,
      query: "",
      activeIndex: -1,
      commands: EMPTY,
      results: [],
      running: null,
      pending: [],
      error: null,
      ready: false,
      recent: [],
    },
    // Coalescing keystrokes would drop the frame the typist is steering by.
    { intervalMs: 0 },
  );

  let api: ExtensionRuntimeApi | null = null;
  /** Bumped on every run, open and teardown: only a run nothing has superseded may close the palette or set its error. */
  let generation = 0;
  /** Ids whose `run()` has not settled. Per id, so one hung command blocks only itself. */
  const inFlight = new Set<string>();
  const busy = (): Pick<CommandMenuSnapshot, "running" | "pending"> => {
    const pending = [...inFlight];
    return { running: pending[pending.length - 1] ?? null, pending };
  };

  /** This palette has no form to collect input, so it skips commands that need it. */
  const enumerate = (): readonly AnyToolbarCommand[] => {
    if (!api) return EMPTY;
    try {
      return api.getCommands().filter((command) => command.input === undefined);
    } catch (error) {
      // Core already guards a throwing `commands()`; if one still escaped, it would take the
      // toolbar down.
      console.error(
        "[dev-toolbar/ext/command-menu] the command aggregation threw. " +
          "Showing an empty palette.",
        error,
      );
      return EMPTY;
    }
  };

  const derive = (snapshot: CommandMenuSnapshot, keepActiveId?: string): CommandMenuSnapshot => {
    const results = filterCommands(snapshot.commands, snapshot.query, snapshot.recent);
    let activeIndex = results.length === 0 ? -1 : 0;
    if (keepActiveId !== undefined) {
      const found = results.findIndex((match) => match.command.id === keepActiveId);
      if (found >= 0) activeIndex = found;
    }
    return { ...snapshot, results, activeIndex };
  };

  const activeId = (snapshot: CommandMenuSnapshot): string | undefined =>
    snapshot.results[snapshot.activeIndex]?.command.id;

  const persistRecent = (ids: readonly string[]) => {
    if (!rememberRecent || !api) return;
    writePreference(api.storage, RECENT_PREFERENCE, JSON.stringify(ids));
  };

  const open = () => {
    generation += 1;
    store.update((snapshot) => {
      const commands = enumerate();
      // From storage too, or a renamed command takes one of the six slots forever.
      const live = new Set(commands.map((command) => command.id));
      const recent = snapshot.recent.filter((id) => live.has(id));
      if (recent.length !== snapshot.recent.length) persistRecent(recent);
      return derive({
        ...snapshot,
        open: true,
        query: "",
        error: null,
        commands,
        recent,
      });
    });
  };

  const close = () => {
    store.update((snapshot) =>
      snapshot.open
        ? { ...snapshot, open: false, query: "", results: [], activeIndex: -1, error: null }
        : snapshot,
    );
  };

  const toggle = () => {
    if (store.peek().open) close();
    else open();
  };

  const run = async (id?: string): Promise<void> => {
    const snapshot = store.peek();
    const target = id ?? activeId(snapshot);
    // Repeated Enter can land on a busy row and run a slow command twice.
    if (target === undefined || inFlight.has(target)) return;

    inFlight.add(target);
    store.set({ ...snapshot, ...busy(), error: null });
    const attempt = ++generation;
    let ok = false;
    let message: string | null = null;
    try {
      ok = api === null ? false : await api.runCommand(target);
      if (!ok) message = "That command is no longer available.";
    } catch (error) {
      // Masked before it is stored, because `diagnostics()` sends it out.
      const described = describeError(error);
      message = described.message !== "" ? described.message : (described.name ?? "");
    }
    inFlight.delete(target);
    const superseded = attempt !== generation;

    if (!ok) {
      // Stay open, so the failure is visible.
      store.update((current) =>
        superseded ? { ...current, ...busy() } : { ...current, ...busy(), error: message },
      );
      return;
    }

    const recent = rememberRecent
      ? [target, ...store.peek().recent.filter((entry) => entry !== target)].slice(0, RECENT_LIMIT)
      : store.peek().recent;
    persistRecent(recent);
    if (superseded) {
      store.update((current) => ({ ...current, ...busy(), recent }));
      return;
    }
    store.update((current) => ({
      ...current,
      open: false,
      query: "",
      results: [],
      activeIndex: -1,
      ...busy(),
      error: null,
      recent,
    }));
  };

  return {
    store,
    shortcut: hotkey,

    start(runtimeApi) {
      api = runtimeApi;
      let recent = rememberRecent ? store.peek().recent : [];
      if (rememberRecent) {
        const stored = readPreferenceIfReadable(runtimeApi.storage, RECENT_PREFERENCE);
        if (stored.readable) recent = readRecent(stored.value);
      }
      store.set({ ...store.peek(), ready: true, recent });

      const onKeyDown = (event: KeyboardEvent) => {
        // On `window`, so `document` handlers ran first: `defaultPrevented` is how a host claims
        // the chord.
        if (event.defaultPrevented || event.isComposing || event.repeat) return;
        if (!hotkey) return;
        // The overlay renders only while the bar is visible, so it would appear uninvited once the
        // bar returns.
        if (!runtimeApi.isVisible()) return;
        if (!matchesHotkey(event, hotkey, apple)) return;
        event.preventDefault();
        toggle();
      };

      // Dismissed, not suspended.
      const stopWatchingVisibility = runtimeApi.subscribeVisibility((visible) => {
        if (!visible) close();
      });

      if (typeof window !== "undefined") {
        window.addEventListener("keydown", onKeyDown);
      }

      return () => {
        if (typeof window !== "undefined") {
          window.removeEventListener("keydown", onKeyDown);
        }
        stopWatchingVisibility();
        api = null;
        generation += 1;
        store.set({ ...store.peek(), open: false, ready: false });
      };
    },

    open,
    close,
    toggle,

    setQuery(query) {
      store.update((snapshot) => derive({ ...snapshot, query, error: null }));
    },

    move(delta) {
      store.update((snapshot) => {
        const count = snapshot.results.length;
        if (count === 0) return snapshot;
        const next = (((snapshot.activeIndex + delta) % count) + count) % count;
        return next === snapshot.activeIndex ? snapshot : { ...snapshot, activeIndex: next };
      });
    },

    setActiveIndex(index) {
      store.update((snapshot) =>
        index < 0 || index >= snapshot.results.length || index === snapshot.activeIndex
          ? snapshot
          : { ...snapshot, activeIndex: index },
      );
    },

    refresh() {
      store.update((snapshot) => {
        const keep = activeId(snapshot);
        return derive(
          { ...snapshot, commands: enumerate() },
          ...(keep === undefined ? [] : ([keep] as [string])),
        );
      });
    },

    run,

    /** Counts only; the command roster already comes from `getCommands()`. */
    diagnostics() {
      const latest = store.peek();
      return {
        open: latest.open,
        query: latest.query,
        ready: latest.ready,
        activeIndex: latest.activeIndex,
        activeId: latest.results[latest.activeIndex]?.command.id ?? null,
        commandCount: latest.commands.length,
        resultCount: latest.results.length,
        running: latest.running,
        error: latest.error,
        recent: latest.recent,
        shortcut: hotkey === null ? null : describeHotkey(hotkey, apple),
      };
    },
  };
}
