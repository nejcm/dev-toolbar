import { matchesQuery as matchesKitQuery } from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput, Input, SeverityWithOverride } from "@nejcm/dev-toolbar/kit";

/** `null` is a real value ("unset variant"), not "no value". */
export type FlagValue = boolean | string | number | null;

export type FlagType = "boolean" | "string" | "number" | "variant";

/** `"local-override"` is this extension's own doing. */
export type FlagSource =
  | "default"
  | "server-rule"
  | "cohort"
  | "workspace"
  | "local-override"
  | "unknown";

/** What a change to this flag needs: nothing, a remount of the route, or a page reload. */
export type ReloadBehavior = "live" | "route-refresh" | "full-reload";

export interface FeatureFlagDefinition {
  key: string;
  /** Human name. Defaults to `key`. */
  label?: string;
  description?: string;
  owner?: string;
  /** Defaults to the shape of `value`/`defaultValue`, or `"string"`. */
  type?: FlagType;
  defaultValue?: FlagValue;
  /** Allowed values for `type: "variant"`. Rendered as a `<select>`. */
  variants?: readonly FlagValue[];
  /** Default `"live"`. */
  reloadBehavior?: ReloadBehavior;
  /** ISO date. A past date is called out in the panel. */
  expiresAt?: string;
  /** Link to the project/issue tracking this flag's removal. */
  projectUrl?: string;
  /**
   * Never render or copy this flag's value. `redact()` already masks credential-shaped keys and
   * values.
   */
  sensitive?: boolean;
}

/** One flag as your application resolves it, with `value` taken before any toolbar override. */
export interface FlagReading extends FeatureFlagDefinition {
  value?: FlagValue;
  /** Where `value` came from. Default `"unknown"`, or `"default"` when it equals `defaultValue`. */
  source?: FlagSource;
  /** Bubbles to the top of the list. */
  recentlyUsed?: boolean;
}

/**
 * The catalogue as an array, a getter (re-read every `pollMs`), or a store (re-read when it
 * notifies).
 */
export type FlagsInput = Input<readonly FlagReading[]>;

/**
 * One flag pinned into the bar as its own control. An expired promotion falls back into the panel.
 */
export interface PromotedFlag {
  flagKey: string;
  /** Bar label. Defaults to the flag's `label`, then its `key`. */
  label?: string;
  /**
   * A short text glyph rendered before the label. For a rich icon use {@link
   * PromotedFlag.presentation}.
   *
   * Not a `ReactNode`: this is copied into the snapshot, and the comparator would walk an element
   * into a cyclic fiber (ADR-004).
   */
  icon?: string;
  /** ISO date. Before it, the flag is not promoted. */
  startAt?: string;
  /** ISO date. After it, the flag is not promoted. */
  expiresAt?: string;
  /** Promoted only for an actor in one of these. Empty/omitted means everybody. */
  audience?: readonly string[];
  /**
   * How this promoted control presents itself: a preset, your own icon, a render callback and an
   * accessible-name override. `presentation.icon` takes the place of {@link PromotedFlag.icon}.
   */
  presentation?: CompactPresentationInput<FlagView>;
}

export type FlagSeverity = SeverityWithOverride;

/** One row, derived and already redacted. */
export interface FlagView {
  key: string;
  label: string;
  description?: string;
  owner?: string;
  type: FlagType;
  /**
   * The raw variant values, for committing an override by index. Render {@link
   * FlagView.variantTexts} instead.
   */
  variants?: readonly FlagValue[];
  /**
   * Redacted display strings for {@link FlagView.variants}, in the same order. A masked variant
   * reads `variant N (masked)`.
   */
  variantTexts?: readonly string[];
  reloadBehavior: ReloadBehavior;
  projectUrl?: string;
  expiresAt?: string;
  /** True when `expiresAt` is in the past. */
  expired: boolean;
  recentlyUsed: boolean;

  /** `override ?? base`, i.e. what this extension believes the app sees. */
  effective: FlagValue;
  /** The application's own value, ignoring the override. */
  base: FlagValue;
  defaultValue: FlagValue;
  /** The local override, or `undefined` when there is none. */
  override?: FlagValue;
  overridden: boolean;
  /** `"local-override"` when overridden, otherwise the reading's own source. */
  source: FlagSource;

  /** Display strings, already redacted. */
  effectiveText: string;
  baseText: string;
  defaultText: string;
  /** True when `redact()` or `sensitive: true` changed what this row shows. */
  masked: boolean;
  /**
   * True when a stored override names a flag the catalogue no longer has. The override still
   * applies on every mount, so the row stays clearable.
   */
  orphaned: boolean;
  /** Set when this key's own `onOverride` call threw. Cleared by its own success. */
  applyError?: string;
  /** Set when the active override no longer matches the catalogue's type for this flag. Still applied. */
  typeMismatch?: string;
  /** True when the flag is promoted into the bar right now. */
  promoted: boolean;
  /**
   * Index of the entry in force in the `promoted` option, set when {@link FlagView.promoted} is
   * true. Two entries can name the same key.
   */
  promotedIndex?: number;
  promotedLabel?: string;
  promotedIcon?: string;
}

export interface FlagsSnapshot {
  revision: number;
  at: number;
  flags: readonly FlagView[];
  /** Bar order. Empty when nothing is promoted right now. */
  promoted: readonly FlagView[];
  overriddenCount: number;
  maskedCount: number;
  /** True when the consumer supplied no flags at all. */
  supplied: boolean;
  /** False when neither `onOverride` nor `onOverridesChange` was supplied — the panel is read-only. */
  writable: boolean;
  /** Keys whose override is waiting on a reload or route refresh. */
  reloadPending: readonly string[];
  /** Per key, the last failure from the consumer's adapter, cleared by that key's own success. */
  adapterErrors: Readonly<Record<string, string>>;
  /** Set when the last `onOverridesChange` call threw, so the app may hold a stale map. */
  bulkError: string | null;
  /** Set when the flag list itself could not be read. Distinct from an adapter failure. */
  readError: string | null;
  /** Set when a reset cleared the override map, naming how many. */
  notice: string | null;
  /** The reset could not be confirmed in storage. */
  noticeError: boolean;
}

export function inferType(reading: FeatureFlagDefinition & { value?: FlagValue }): FlagType {
  if (reading.type) return reading.type;
  if (reading.variants && reading.variants.length > 0) return "variant";
  const probe = reading.value !== undefined ? reading.value : reading.defaultValue;
  if (typeof probe === "boolean") return "boolean";
  if (typeof probe === "number") return "number";
  return "string";
}

/** One value as one line. `null` is spelled out — it is a value, not an absence. */
export function formatValue(value: FlagValue | undefined): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/**
 * Parses an editor's text into the flag's type, or `undefined` when invalid. Coercing `"abc"` to
 * `0` would apply a value nobody typed.
 */
export function parseValue(type: FlagType, raw: string): FlagValue | undefined {
  const trimmed = raw.trim();
  if (type === "boolean") {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    return undefined;
  }
  if (type === "number") {
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  // Literal, `"null"` included: a `null` override would be dropped on reload.
  return raw;
}

/** Matches key, label, description and owner. */
export function matchesQuery(view: FlagView, query: string): boolean {
  return matchesKitQuery([view.key, view.label, view.description, view.owner], query);
}

/** Severity for a row: an active override outranks everything else. */
export function severityFor(view: FlagView): FlagSeverity {
  // An override the app never received, or one of the wrong type, is loudest.
  if (view.applyError !== undefined || view.typeMismatch !== undefined) return "bad";
  // Before `overridden`, which orphans always are: a stale override is cleanup, not a deliberate
  // one.
  if (view.orphaned || view.expired) return "warn";
  if (view.overridden) return "override";
  return "unknown";
}
