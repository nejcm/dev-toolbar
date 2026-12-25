/** Every flag value is redacted once, on the way in; nothing rendered reads a raw one. */
import { createDerivedStore, describeError, redact } from "../../runtime";
import {
  createPoller,
  isReadable,
  parseRecord,
  readInput,
  readPreferenceIfReadable,
  resetRequested,
  stripResetParam,
  writePreference,
} from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { RedactOptions, ThrottledStore } from "../../runtime";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import { formatValue, inferType } from "./types";
import type {
  FlagReading,
  FlagType,
  FlagValue,
  FlagView,
  FlagsInput,
  FlagsSnapshot,
  PromotedFlag,
} from "./types";

export const OVERRIDES_KEY = "overrides";

/** The empty map is the fallback, so clearing the last override removes the key. */
const OVERRIDES_PREFERENCE: Preference<string> = {
  key: OVERRIDES_KEY,
  encoding: "string",
  fallback: "{}",
  isValue: (value): value is string => typeof value === "string",
};

/** Query parameter that clears every override before it is applied. */
export const DEFAULT_RESET_PARAM = "dtb-flags";

export interface FlagsRuntimeOptions {
  /**
   * What your application resolved, before local overrides.
   *
   * A function is re-read every `pollMs`; a store is re-read when it notifies.
   */
  flags?: FlagsInput;
  /**
   * Apply an override to your own flag state. `undefined` means the flag has no local override any
   * more.
   *
   * Omit this and `onOverridesChange`, and the panel is read-only.
   */
  onOverride?(key: string, value: FlagValue | undefined): void;
  /**
   * The complete override map after any change, as a fresh copy. Called after the per-key
   * `onOverride` calls of the same change, and with an empty map on a reset.
   */
  onOverridesChange?(overrides: Readonly<Record<string, FlagValue>>): void;
  /** Re-read a function `flags` this often, in ms. Default `1000`. */
  pollMs?: number;
  /** Flags pinned into the bar as their own controls. */
  promoted?: PromotedFlag | readonly PromotedFlag[];
  /**
   * Audiences the current user belongs to. A `PromotedFlag` with an `audience` is promoted only
   * when the two intersect.
   */
  audience?: readonly string[];
  /** Merged into every `redact()` call. `extraKeys` is the usual reason. */
  redactOptions?: RedactOptions;
  /**
   * Query parameter that clears every stored override on start. Default `"dtb-flags"`, as in
   * `?dtb-flags=reset`. `null` disables it.
   */
  resetParam?: string | null;
  /** Clock, injectable for tests. Default `Date.now`. */
  now?: () => number;
}

export interface FlagsRuntime {
  readonly store: ThrottledStore<FlagsSnapshot>;
  /**
   * `null` until `start(api)` runs.
   *
   * @deprecated Use `readPreference`/`writePreference` from `@nejcm/dev-toolbar/kit` with
   * `api.storage`. Removed in the next major.
   */
  storage(): ToolbarStorage | null;
  start(api: ExtensionRuntimeApi): () => void;
  /** Re-read the flags and publish. */
  refresh(): void;
  /** The current override map. A copy; mutating it does nothing. */
  overrides(): Record<string, FlagValue>;
  /** Sets a local override and calls the consumer's adapter. */
  setOverride(key: string, value: FlagValue): void;
  /** Removes one override and tells the adapter to fall back. */
  clearOverride(key: string): void;
  /** Removes every override. */
  clearAll(): void;
  /** Flips a boolean flag's effective value. Used by the per-flag commands. */
  toggle(key: string): void;
  /**
   * The checked path `flags.set` uses. Throws the reason rather than coercing, so the palette or
   * `/ext/agent` can report it.
   *
   * `undefined` clears the override; `null` is a value.
   */
  applyOverride(key: string, value?: FlagValue): void;
  /** Forgets the "reload required" markers without reloading. */
  acknowledgeReload(): void;
  /** The shareable override recipe, redacted. */
  recipeText(): string;
  diagnostics(): unknown;
}

const monotonic = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

export function promotionsOf(
  promoted: PromotedFlag | readonly PromotedFlag[] | undefined,
): readonly PromotedFlag[] {
  if (promoted === undefined) return [];
  return Array.isArray(promoted)
    ? (promoted as readonly PromotedFlag[])
    : [promoted as PromotedFlag];
}

/** ISO date → epoch ms, or `null` for anything unparseable. Never throws. */
function parseDate(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * `url` when it navigates to an `http:`/`https:` page, otherwise `null`. React only warns on a
 * `javascript:` `href`.
 */
function webLink(url: string): string | null {
  try {
    const { protocol } = new URL(url, "http://localhost/");
    return protocol === "http:" || protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function isFlagValue(value: unknown): value is FlagValue {
  return (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  );
}

const emptyOverrides = (): Record<string, FlagValue> =>
  Object.create(null) as Record<string, FlagValue>;

const warnedDuplicateCatalogueKeys = new Set<string>();

function warnDuplicateCatalogueKey(key: string): void {
  if (warnedDuplicateCatalogueKeys.has(key)) return;
  warnedDuplicateCatalogueKeys.add(key);
  console.warn(`[dev-toolbar/ext/flags] duplicate catalogue key "${key}" — first wins.`);
}

export function resetDuplicateCatalogueKeyWarnings(): void {
  warnedDuplicateCatalogueKeys.clear();
}

function valueMatchesFlagType(
  value: FlagValue,
  type: FlagType,
  variants: readonly FlagValue[] | undefined,
): boolean {
  if (type === "boolean") return typeof value === "boolean";
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "string") return typeof value === "string";
  if (type === "variant") {
    if (variants === undefined || variants.length === 0) return false;
    return variants.some((candidate) => Object.is(candidate, value));
  }
  return false;
}

/** Drops overrides whose value does not match the catalogue entry's declared type. */
export function vetOverrides(
  parsed: Record<string, FlagValue>,
  catalogue: readonly FlagReading[],
): Record<string, FlagValue> {
  const byKey = new Map<string, FlagReading>();
  for (const reading of catalogue) {
    if (typeof reading?.key !== "string" || reading.key === "") continue;
    if (!byKey.has(reading.key)) byKey.set(reading.key, reading);
  }
  const output = emptyOverrides();
  for (const [key, value] of Object.entries(parsed)) {
    const reading = byKey.get(key);
    if (reading === undefined) {
      output[key] = value;
      continue;
    }
    const type = inferType(reading);
    if (!valueMatchesFlagType(value, type, reading.variants)) continue;
    output[key] = value;
  }
  return output;
}

/** Parses a persisted override map, dropping anything that is not a flag value. */
export function parseOverrides(raw: string | null): Record<string, FlagValue> {
  return parseRecord(raw, isFlagValue);
}

/** A null-prototype copy. Every write to the override map goes through this. */
function cloneOverrides(source: Record<string, FlagValue>): Record<string, FlagValue> {
  return Object.assign(Object.create(null) as Record<string, FlagValue>, source);
}

export { resetRequested };

function tagsFor(view: FlagView, reloadPending: ReadonlySet<string>): string[] {
  const tags: string[] = [];
  if (view.overridden) tags.push("override");
  if (view.applyError !== undefined) tags.push("not-applied");
  if (view.typeMismatch !== undefined) tags.push("type-mismatch");
  if (view.orphaned) tags.push("orphaned");
  if (view.promoted) tags.push("promoted");
  if (view.masked) tags.push("masked");
  if (view.expired) tags.push("expired");
  if (reloadPending.has(view.key)) tags.push("reload");
  return tags;
}

export function createFlagsRuntime(options: FlagsRuntimeOptions = {}): FlagsRuntime {
  const {
    flags,
    onOverride,
    onOverridesChange,
    pollMs = 1000,
    promoted,
    audience,
    redactOptions,
    resetParam = DEFAULT_RESET_PARAM,
    now = Date.now,
  } = options;

  const promotions = promotionsOf(promoted);
  const writable = typeof onOverride === "function" || typeof onOverridesChange === "function";

  let storage: ToolbarStorage | null = null;
  let overrides: Record<string, FlagValue> = emptyOverrides();
  let reloadPending = new Set<string>();
  // Per key: a single slot would be cleared by the next success on another key.
  const adapterErrors = new Map<string, string>();
  // The whole-map adapter fails or recovers as a whole.
  let bulkError: string | null = null;
  let readError: string | null = null;
  // Kept across a throwing read, so `sensitive` and types still apply to active overrides.
  let lastReadings: readonly FlagReading[] = [];
  let boundaryTimer: ReturnType<typeof setTimeout> | undefined;
  let boundaryAt: number | null = null;
  // Only a publish's own build captures, so an export read never moves the timer.
  let capturing = false;
  let builtBoundary = Number.POSITIVE_INFINITY;
  let builtAt = 0;
  let running = false;
  /** Reset result, cleared by the next override change. */
  let notice: string | null = null;
  let noticeError = false;
  let resetHonoured = false;
  const setNotice = (text: string | null, error = false) => {
    notice = text;
    noticeError = error;
  };

  const readFlags = (): readonly FlagReading[] => {
    try {
      const value = readInput(flags);
      readError = null;
      lastReadings = Array.isArray(value) ? (value as readonly FlagReading[]) : [];
      return lastReadings;
    } catch (error) {
      // The slot has an error boundary; the factory and start()'s interval do not.
      console.error(
        "[dev-toolbar/ext/flags] the supplied flags getter threw. " +
          "Showing the last list that could be read.",
        error,
      );
      readError = "The flag list could not be read — the getter threw. See the console.";
      return lastReadings;
    }
  };

  /** Handed to `redact()` under its own key, because `redact()` matches key names. */
  const render = (
    key: string,
    value: FlagValue | undefined,
    sensitive: boolean | undefined,
  ): { text: string; masked: boolean } => {
    if (value === undefined) return { text: "—", masked: false };
    if (sensitive) return { text: "[redacted]", masked: true };
    if (typeof value !== "string") {
      // Neither can carry a credential.
      return { text: formatValue(value), masked: false };
    }
    const before = formatValue(value);
    const bag = redact({ [key]: value }, redactOptions) as Record<string, unknown>;
    const after = formatValue(bag[key] as FlagValue);
    return { text: after, masked: after !== before };
  };

  /**
   * The promotion in force for a key, and its index in `promoted`: two entries can name one key, so
   * the key alone doesn't say which won.
   */
  const promotionFor = (key: string): { entry: PromotedFlag; index: number } | null => {
    const at = now();
    for (let index = 0; index < promotions.length; index += 1) {
      const entry = promotions[index] as PromotedFlag;
      if (entry.flagKey !== key) continue;
      const startAt = parseDate(entry.startAt);
      if (startAt !== null && at < startAt) continue;
      const expiresAt = parseDate(entry.expiresAt);
      if (expiresAt !== null && at > expiresAt) continue;
      if (entry.audience && entry.audience.length > 0) {
        const actor = audience ?? [];
        if (!entry.audience.some((name) => actor.includes(name))) continue;
      }
      return { entry, index };
    }
    return null;
  };

  // One timeout to the next start or expiry, so a quiet catalogue still re-renders.
  const armBoundary = (): void => {
    const boundary = builtBoundary;
    if (!running || boundary === boundaryAt) return;
    clearTimeout(boundaryTimer);
    boundaryTimer = undefined;
    boundaryAt = null;
    if (!Number.isFinite(boundary)) return;
    boundaryAt = boundary;
    // setTimeout overflows past 2^31-1 ms; the rebuild re-arms it.
    boundaryTimer = setTimeout(
      () => {
        boundaryTimer = undefined;
        boundaryAt = null;
        publish();
      },
      Math.min(boundary - builtAt, 2_147_483_647),
    );
  };

  const buildSnapshot = (revision: number): FlagsSnapshot => {
    const readings = readFlags();
    const at = now();
    const views: FlagView[] = [];
    const seen = new Set<string>();
    let maskedCount = 0;
    let nextBoundary = Number.POSITIVE_INFINITY;
    const noteBoundary = (boundary: number | null) => {
      if (boundary !== null && boundary > at && boundary < nextBoundary) nextBoundary = boundary;
    };
    for (const entry of promotions) {
      noteBoundary(parseDate(entry.startAt));
      const expiresAt = parseDate(entry.expiresAt);
      // Expiry checks are strict (`at > expiresAt`), hence the extra 1 ms.
      noteBoundary(expiresAt === null ? null : expiresAt + 1);
    }

    for (const reading of readings) {
      if (typeof reading?.key !== "string" || reading.key === "") continue;
      const key = reading.key;
      if (seen.has(key)) {
        warnDuplicateCatalogueKey(key);
        continue;
      }
      seen.add(key);
      const type = inferType(reading);
      const base = reading.value !== undefined ? reading.value : (reading.defaultValue ?? null);
      const defaultValue = reading.defaultValue ?? null;
      const hasOverride = Object.prototype.hasOwnProperty.call(overrides, key);
      const override = hasOverride ? overrides[key] : undefined;
      const effective = hasOverride ? (override as FlagValue) : base;

      const effectiveRender = render(key, effective, reading.sensitive);
      const baseRender = render(key, base, reading.sensitive);
      const defaultRender = render(key, defaultValue, reading.sensitive);
      const masked = effectiveRender.masked || baseRender.masked || defaultRender.masked;
      if (masked) maskedCount += 1;

      const expiresAtMs = parseDate(reading.expiresAt);
      const projectUrl = reading.projectUrl === undefined ? null : webLink(reading.projectUrl);
      noteBoundary(expiresAtMs === null ? null : expiresAtMs + 1);
      const promotion = promotionFor(key);
      const typeMismatch =
        hasOverride && !valueMatchesFlagType(override as FlagValue, type, reading.variants)
          ? `The override ${effectiveRender.text} is not a valid ${type} value, and your application still has it — clear it or set a new one.`
          : undefined;

      views.push({
        key,
        label: reading.label ?? key,
        ...(reading.description === undefined ? {} : { description: reading.description }),
        ...(reading.owner === undefined ? {} : { owner: reading.owner }),
        type,
        ...(reading.variants === undefined
          ? {}
          : {
              variants: [...reading.variants],
              // `masked` above doesn't cover the variants, so each is redacted too. Masked ones are
              // numbered to stay distinguishable.
              variantTexts: reading.variants.map((variant, index) => {
                const rendered = render(key, variant, reading.sensitive);
                return rendered.masked ? `variant ${index + 1} (masked)` : rendered.text;
              }),
            }),
        reloadBehavior: reading.reloadBehavior ?? "live",
        ...(projectUrl === null ? {} : { projectUrl }),
        ...(reading.expiresAt === undefined ? {} : { expiresAt: reading.expiresAt }),
        expired: expiresAtMs !== null && expiresAtMs < at,
        recentlyUsed: reading.recentlyUsed === true,

        effective,
        base,
        defaultValue,
        ...(hasOverride ? { override: override as FlagValue } : {}),
        overridden: hasOverride,
        source: hasOverride
          ? "local-override"
          : (reading.source ?? (base === defaultValue ? "default" : "unknown")),

        effectiveText: effectiveRender.text,
        baseText: baseRender.text,
        defaultText: defaultRender.text,
        masked,
        orphaned: false,
        ...(adapterErrors.has(key) ? { applyError: adapterErrors.get(key) as string } : {}),
        ...(typeMismatch === undefined ? {} : { typeMismatch }),
        promoted: promotion !== null,
        ...(promotion === null
          ? {}
          : {
              promotedIndex: promotion.index,
              promotedLabel: promotion.entry.label ?? reading.label ?? key,
              ...(promotion.entry.icon === undefined ? {} : { promotedIcon: promotion.entry.icon }),
            }),
      });
    }

    // The catalogue no longer lists these, but they are still applied on every mount, so keep them
    // visible and clearable.
    for (const key of Object.keys(overrides)) {
      if (seen.has(key)) continue;
      const value = overrides[key] as FlagValue;
      const rendered = render(key, value, undefined);
      if (rendered.masked) maskedCount += 1;
      views.push({
        key,
        label: key,
        type:
          typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "string",
        reloadBehavior: "live",
        expired: false,
        recentlyUsed: false,
        effective: value,
        base: null,
        defaultValue: null,
        override: value,
        overridden: true,
        source: "local-override",
        effectiveText: rendered.text,
        baseText: "—",
        defaultText: "—",
        masked: rendered.masked,
        orphaned: true,
        ...(adapterErrors.has(key) ? { applyError: adapterErrors.get(key) as string } : {}),
        promoted: false,
      });
    }

    // Recently used first, then overridden, then alphabetical.
    const sorted = [...views].sort((a, b) => {
      if (a.recentlyUsed !== b.recentlyUsed) return a.recentlyUsed ? -1 : 1;
      if (a.overridden !== b.overridden) return a.overridden ? -1 : 1;
      return a.key.localeCompare(b.key);
    });

    // In declared order, so a promoted flag doesn't move on override. Matched on promotedIndex: two
    // entries can name the same key.
    const promotedViews: FlagView[] = [];
    for (let index = 0; index < promotions.length; index += 1) {
      const view = sorted.find((candidate) => candidate.promotedIndex === index);
      if (view) promotedViews.push(view);
    }
    if (capturing) {
      capturing = false;
      builtBoundary = nextBoundary;
      builtAt = at;
    }

    return {
      revision,
      at: monotonic(),
      flags: sorted,
      promoted: promotedViews,
      overriddenCount: sorted.filter((view) => view.overridden).length,
      maskedCount,
      supplied: readings.length > 0,
      writable,
      reloadPending: [...reloadPending],
      adapterErrors: Object.fromEntries(adapterErrors),
      bulkError,
      readError,
      notice,
      noticeError,
    };
  };

  // Nothing may propagate: this runs at factory time, before core has mounted, and later inside a
  // setInterval.
  const build = (revision: number): FlagsSnapshot => {
    try {
      return buildSnapshot(revision);
    } catch (error) {
      console.error(
        "[dev-toolbar/ext/flags] building the flag snapshot threw. " +
          "Showing an empty list; a getter on a flag reading is the usual cause.",
        error,
      );
      return {
        revision,
        at: monotonic(),
        flags: [],
        promoted: [],
        overriddenCount: 0,
        maskedCount: 0,
        supplied: true,
        writable,
        reloadPending: [],
        adapterErrors: Object.fromEntries(adapterErrors),
        bulkError,
        readError: "The flag list could not be read — it threw. See the console.",
        notice,
        noticeError,
      };
    }
  };

  const store = createDerivedStore<FlagsSnapshot>(build, {
    intervalMs: 250,
    // `revision` and `at` change on every build. Promotion config alone never publishes.
    ignorePaths: [
      ["revision"],
      ["at"],
      ["flags", "promotedLabel"],
      ["flags", "promotedIcon"],
      ["promoted", "promotedLabel"],
      ["promoted", "promotedIcon"],
    ],
  });

  const publish = (): void => {
    capturing = true;
    try {
      store.rebuild();
    } finally {
      capturing = false;
    }
    armBoundary();
  };

  const persist = () => {
    writePreference(storage, OVERRIDES_PREFERENCE, JSON.stringify(overrides));
  };

  // A failure is recorded: a panel that shows "overridden" while the app never heard about it is a
  // lie.
  const apply = (key: string, value: FlagValue | undefined): void => {
    if (!writable) return;
    try {
      onOverride?.(key, value);
      adapterErrors.delete(key);
    } catch (error) {
      // Rendered as a `title`, so the message is masked first.
      adapterErrors.set(
        key,
        `${describeError(error, redactOptions).message} — your application may not have picked this override up.`,
      );
      console.error(`[dev-toolbar/ext/flags] the onOverride adapter threw for "${key}".`, error);
    }
  };

  const notifyOverrides = (): void => {
    if (typeof onOverridesChange !== "function") return;
    try {
      onOverridesChange({ ...overrides });
      bulkError = null;
    } catch (error) {
      bulkError = `${describeError(error, redactOptions).message} — your application may not have picked the override map up.`;
      console.error("[dev-toolbar/ext/flags] the onOverridesChange adapter threw.", error);
    }
  };

  const markReload = (key: string) => {
    const view = store.peek().flags.find((candidate) => candidate.key === key);
    const behavior = view?.reloadBehavior ?? "live";
    if (behavior !== "live") reloadPending.add(key);
  };

  const write = (key: string, value: FlagValue): void => {
    if (!writable) return;
    setNotice(null);
    overrides = cloneOverrides(overrides);
    overrides[key] = value;
    persist();
    apply(key, value);
    notifyOverrides();
    markReload(key);
    publish();
    store.flush();
  };

  const drop = (key: string): void => {
    if (!writable) return;
    const present = Object.prototype.hasOwnProperty.call(overrides, key);
    // A failed clear leaves only its error behind; clearing again is the retry.
    if (!present && !adapterErrors.has(key)) return;
    setNotice(null);
    if (present) {
      const next = cloneOverrides(overrides);
      delete next[key];
      overrides = next;
    }
    // Also on a retry: the first write may have failed too.
    persist();
    apply(key, undefined);
    notifyOverrides();
    markReload(key);
    publish();
    store.flush();
  };

  return {
    store,
    storage: () => storage,
    refresh: publish,
    overrides: () => ({ ...overrides }),
    setOverride: write,
    clearOverride: drop,

    clearAll() {
      if (!writable) return;
      const keys = [...new Set([...Object.keys(overrides), ...adapterErrors.keys()])];
      if (keys.length === 0 && bulkError === null) return;
      setNotice(null);
      overrides = emptyOverrides();
      persist();
      for (const key of keys) {
        // `adapterErrors` is not cleared here: after a failed clear the app still runs the
        // override.
        apply(key, undefined);
        markReload(key);
      }
      notifyOverrides();
      publish();
      store.flush();
    },

    applyOverride(key: string, value?: FlagValue) {
      if (typeof key !== "string" || key === "") {
        throw new Error("`key` is required and must be a non-empty string.");
      }
      if (!writable) {
        throw new Error(
          `This toolbar's flags are read-only — no \`onOverride\` or \`onOverridesChange\` ` +
            `adapter was supplied, so "${key}" cannot be overridden.`,
        );
      }
      if (value === undefined) {
        drop(key);
        return;
      }
      if (!isFlagValue(value)) {
        throw new Error(
          `"${key}" was given a ${typeof value}. A flag value is a boolean, string, number or null.`,
        );
      }
      const reading = readFlags().find(
        (candidate) => typeof candidate?.key === "string" && candidate.key === key,
      );
      // Usually a typo, and an orphan made by a command is invisible until the panel opens.
      if (reading === undefined && !Object.prototype.hasOwnProperty.call(overrides, key)) {
        throw new Error(
          `No flag named "${key}". The catalogue lists: ` +
            `${readFlags()
              .map((candidate) => candidate?.key)
              .filter((candidate): candidate is string => typeof candidate === "string")
              .join(", ")}.`,
        );
      }
      // Same rule as `vetOverrides`: a reload would discard this value.
      if (reading !== undefined) {
        const type = inferType(reading);
        if (!valueMatchesFlagType(value, type, reading.variants)) {
          throw new Error(
            `"${key}" is a ${type} flag; ${JSON.stringify(value)} is not a valid ${type} value` +
              `${
                reading.variants === undefined
                  ? ""
                  : // Rendered, not raw: the agent bridge's anchored redaction would miss a credential mid-sentence.
                    ` (variants: ${JSON.stringify(
                      reading.variants.map(
                        (variant) => render(key, variant, reading.sensitive).text,
                      ),
                    )})`
              }.`,
          );
        }
      }
      write(key, value);
    },

    toggle(key: string) {
      const view = store.peek().flags.find((candidate) => candidate.key === key);
      if (!view) return;
      const next = !(view.effective === true);
      // Dropped, not pinned, so toggling twice leaves nothing behind.
      if (view.overridden && next === view.base) drop(key);
      else write(key, next);
    },

    acknowledgeReload() {
      if (reloadPending.size === 0) return;
      reloadPending = new Set();
      publish();
      store.flush();
    },

    start(api: ExtensionRuntimeApi) {
      storage = api.storage;

      // Before anything is applied, so a breaking override never reaches the app.
      if (resetParam !== null && resetRequested(resetParam)) {
        if (!resetHonoured) {
          resetHonoured = true;
          const stored = readPreferenceIfReadable(storage, OVERRIDES_PREFERENCE);
          const previous = stored.readable ? parseOverrides(stored.value) : emptyOverrides();
          const resetKeys = new Set([...Object.keys(previous), ...Object.keys(overrides)]);
          overrides = emptyOverrides();
          for (const key of resetKeys) apply(key, undefined);
          persist();
          notifyOverrides();
          const cleared = resetKeys.size;
          const confirmed = readPreferenceIfReadable(storage, OVERRIDES_PREFERENCE);
          const resetFailed =
            !confirmed.readable || Object.keys(parseOverrides(confirmed.value)).length > 0;
          setNotice(
            resetFailed
              ? `Stored overrides could not be confirmed cleared in storage — reload with ?${resetParam}=reset to try again.`
              : cleared === 0
                ? `Nothing was stored; ?${resetParam}=reset had no overrides to clear.`
                : `${cleared} ${cleared === 1 ? "override was" : "overrides were"} cleared by ?${resetParam}=reset.`,
            resetFailed,
          );
          if (!resetFailed) stripResetParam(resetParam);
        }
      } else if (writable) {
        const stored = readPreferenceIfReadable(storage, OVERRIDES_PREFERENCE);
        // Keep unreadable session entries: they are already applied, and this map is the only way
        // to clear them.
        if (stored.readable) {
          const previous = overrides;
          overrides = vetOverrides(parseOverrides(stored.value), readFlags());
          // Removed from storage since the last start, by another tab or devtools; the app still
          // holds it.
          for (const key of Object.keys(previous)) {
            if (Object.prototype.hasOwnProperty.call(overrides, key)) continue;
            apply(key, undefined);
            markReload(key);
          }
        }
        // On every mount: this is what makes an override outlive the tab.
        for (const [key, value] of Object.entries(overrides)) {
          apply(key, value);
        }
        notifyOverrides();
      }

      // Only a bare getter needs the timer.
      const live = isReadable(flags);
      const stopListening = live ? flags.subscribe(() => publish()) : () => {};
      const stopPolling =
        typeof flags === "function" && !live
          ? createPoller(publish, {
              intervalMs: pollMs,
              fallbackMs: 1000,
              signal: api.signal,
            })
          : () => {};
      const stopWatching = api.subscribeVisibility(() => publish());
      running = true;
      publish();
      store.flush();

      // The store must outlive one start/stop cycle: StrictMode's first cleanup would otherwise
      // freeze the panel.
      let disposed = false;
      const dispose = () => {
        // Core aborts the signal and then calls the returned cleanup.
        if (disposed) return;
        disposed = true;
        running = false;
        clearTimeout(boundaryTimer);
        boundaryTimer = undefined;
        boundaryAt = null;
        stopPolling();
        stopWatching();
        try {
          stopListening();
        } catch (error) {
          console.error("[dev-toolbar/ext/flags] the supplied flags' unsubscribe threw.", error);
        }
      };
      api.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },

    recipeText() {
      const snapshot = store.read();
      const active = snapshot.flags.filter((view) => view.overridden);
      if (active.length === 0) return "No local flag overrides are active.";
      const lines = active.map(
        (view) => `${view.key} = ${view.effectiveText} (was ${view.baseText})`,
      );
      if (snapshot.maskedCount > 0) {
        lines.push(
          `(${snapshot.maskedCount} value${snapshot.maskedCount === 1 ? "" : "s"} masked before copying)`,
        );
      }
      return lines.join("\n");
    },

    diagnostics() {
      const snapshot = store.read();
      const pending = new Set(snapshot.reloadPending);
      const payload = {
        generatedAt: new Date(now()).toISOString(),
        writable: snapshot.writable,
        supplied: snapshot.supplied,
        overriddenCount: snapshot.overriddenCount,
        maskedCount: snapshot.maskedCount,
        reloadPending: snapshot.reloadPending,
        readError: snapshot.readError,
        bulkError: snapshot.bulkError,
        /** Every catalogued row, not only the overridden ones. */
        flags: snapshot.flags.map((view) => ({
          key: view.key,
          type: view.type,
          source: view.source,
          overridden: view.overridden,
          masked: view.masked,
          reloadBehavior: view.reloadBehavior,
          // Typed while unmasked; a masked row uses the panel's display string.
          effective: view.masked ? view.effectiveText : view.effective,
          base: view.masked ? view.baseText : view.base,
          default: view.masked ? view.defaultText : view.defaultValue,
          tags: tagsFor(view, pending),
        })),
        overrides: snapshot.flags
          .filter((view) => view.overridden)
          .map((view) => ({
            key: view.key,
            value: view.effectiveText,
            was: view.baseText,
            masked: view.masked,
            reloadBehavior: view.reloadBehavior,
          })),
      };
      // A second pass, for a field added above without its own redaction.
      return redact(payload, redactOptions);
    },
  };
}
