/**
 * Guarded, validated access to `api.storage`. No adapter failure escapes: reads fall back and write
 * failures are swallowed.
 */
import type { ToolbarStorage } from "../core/contract";

const emptyRecord = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

/** Null-prototype output keeps persisted `__proto__` as data and makes `in`/lookup consistent on every path. */
export function parseRecord<T>(
  raw: string | null,
  isValue: (value: unknown, name: string) => value is T,
): Record<string, T> {
  if (raw === null) return emptyRecord();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyRecord();
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return emptyRecord();
  }

  const output = emptyRecord<T>();
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (isValue(value, key)) output[key] = value;
  }
  return output;
}

/** Parse a persisted array, keep guarded values, and optionally cap its length. */
export function parseList<T>(
  raw: string | null,
  isValue: (value: unknown) => value is T,
  limit?: number,
): T[] {
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];
  const values = parsed.filter(isValue);
  return limit === undefined ? values : values.slice(0, Math.max(0, Math.trunc(limit)));
}

/** How a preference's value is laid down in storage. */
export type PreferenceEncoding = "string" | "json";

/**
 * A named, validated, persisted preference. A read returns `fallback` when nothing stored passes
 * `isValue`; writing `fallback` removes the key.
 *
 * `"string"` stores the value as-is and needs `T` to be a string or `null`; writing `null` always
 * removes the key. `"json"` compares `JSON.stringify` output, which is key-order sensitive.
 */
export interface Preference<T> {
  readonly key: string;
  readonly encoding: [T] extends [string | null] ? PreferenceEncoding : "json";
  readonly fallback: T;
  readonly isValue: (value: unknown) => value is T;
}

/** A preference read that distinguishes an unreadable adapter from a readable fallback. */
export type PreferenceRead<T> =
  | { readonly readable: true; readonly value: T }
  | { readonly readable: false };

type Reader = Pick<ToolbarStorage, "getItem"> | null | undefined;
type Writer = Pick<ToolbarStorage, "setItem" | "removeItem"> | null | undefined;
type Remover = Pick<ToolbarStorage, "removeItem"> | null | undefined;

function readGuarded<T>(
  storage: Reader,
  key: string,
  fallback: T,
  isValue: (value: unknown) => value is T,
  decode: (raw: string) => unknown,
): PreferenceRead<T> {
  let raw: string | null;
  try {
    raw = storage?.getItem(key) ?? null;
  } catch {
    return { readable: false };
  }

  if (raw === null) return { readable: true, value: fallback };
  // Decoder and validator throws stay readable; only an adapter read failure is unreadable.
  try {
    const decoded = decode(raw);
    return { readable: true, value: isValue(decoded) ? decoded : fallback };
  } catch {
    return { readable: true, value: fallback };
  }
}

const identity = (raw: string): unknown => raw;
const parseJson = (raw: string): unknown => JSON.parse(raw);

/** Like `readPreference`, but reports when the adapter could not answer. Never throws. */
export function readPreferenceIfReadable<T>(
  storage: Reader,
  preference: Preference<T>,
): PreferenceRead<T> {
  return readGuarded(
    storage,
    preference.key,
    preference.fallback,
    preference.isValue,
    preference.encoding === "string" ? identity : parseJson,
  );
}

/** The stored value when it passes `isValue`, otherwise `fallback`. Never throws. */
export function readPreference<T>(storage: Reader, preference: Preference<T>): T {
  const result = readPreferenceIfReadable(storage, preference);
  return result.readable ? result.value : preference.fallback;
}

/** Stores `value`, or removes the key when `value` equals the fallback. Never throws. */
export function writePreference<T>(
  storage: Writer,
  preference: Preference<T>,
  value: NoInfer<T>,
): void {
  if (storage === null || storage === undefined) return;
  try {
    if (preference.encoding === "string") {
      // `null` has no string to store, so it removes the key even when `fallback` is a real string.
      if (value === null || value === preference.fallback) storage.removeItem(preference.key);
      // A string here: `null` was handled above. TS cannot narrow a type parameter through a
      // sibling discriminant.
      else storage.setItem(preference.key, value as string);
      return;
    }
    const encoded = JSON.stringify(value);
    if (encoded === undefined || encoded === JSON.stringify(preference.fallback)) {
      storage.removeItem(preference.key);
    } else {
      storage.setItem(preference.key, encoded);
    }
  } catch {
    // Losing persistence is survivable; throwing out of a click handler is not.
  }
}

/** Drops the key. Never throws. */
export function removePreference(storage: Remover, preference: { readonly key: string }): void {
  try {
    storage?.removeItem(preference.key);
  } catch {}
}

/** Read guarded JSON from storage, returning the fallback on any failure. */
export function readJson<T>(
  storage: Pick<ToolbarStorage, "getItem">,
  key: string,
  fallback: T,
  guard: (value: unknown) => value is T,
): T {
  const result = readGuarded(storage, key, fallback, guard, parseJson);
  return result.readable ? result.value : fallback;
}

export function writeJson(
  storage: Pick<ToolbarStorage, "setItem">,
  key: string,
  value: unknown,
): void {
  try {
    const serialized = JSON.stringify(value);
    if (serialized !== undefined) storage.setItem(key, serialized);
  } catch {
    return;
  }
}

/**
 * A copy, because the kit may not value-import core; preference.test.ts asserts the two stay equal.
 */
export const STORAGE_PREFIX = "dtb:v1";

/**
 * The full key core uses for an extension's `key`, for code that reads a preference before the
 * toolbar mounts.
 */
export function extensionStorageKey(instanceId: string, extensionId: string, key: string): string {
  return `${STORAGE_PREFIX}:${instanceId}:ext:${extensionId}:${key}`;
}

/** A shared recipe on the same param is anything else. */
function isResetValue(value: string | null): boolean {
  return value === "reset" || value === "clear" || value === "off";
}

/**
 * True when the URL asks to drop a persisted map: `?<param>=reset`, `=clear` or `=off`. `null`
 * disables it. An escape hatch for an override that breaks the page, and the toolbar with it.
 */
export function resetRequested(param: string | null | undefined): boolean {
  if (param === null || param === undefined) return false;
  try {
    if (typeof location === "undefined" || typeof location.search !== "string") {
      return false;
    }
    return isResetValue(new URLSearchParams(location.search).get(param));
  } catch {
    return false;
  }
}

/**
 * Removes `?<param>=reset` (also `=clear` and `=off`) in a microtask, keeping the rest of the URL
 * and `history.state`. Never throws.
 */
export function stripResetParam(param: string | null | undefined): void {
  if (param === null || param === undefined || param === "") return;
  const strip = () => {
    try {
      if (typeof location === "undefined" || typeof location.href !== "string") return;
      if (typeof history === "undefined" || typeof history.replaceState !== "function") return;
      const url = new URL(location.href);
      if (!isResetValue(url.searchParams.get(param))) return;
      url.searchParams.delete(param);
      history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // SSR, or a sandboxed iframe whose replaceState throws.
    }
  };
  if (typeof queueMicrotask === "function") queueMicrotask(strip);
  else void Promise.resolve().then(strip);
}

/**
 * The current origin and path with only `?<param>=reset`. The rest of the query is dropped so a
 * pasted link carries no `?token=`. `null` when disabled or without a URL.
 */
export function resetUrl(param: string | null | undefined): string | null {
  if (param === null || param === undefined || param === "") return null;
  try {
    if (typeof location === "undefined" || typeof location.href !== "string") return null;
    const url = new URL(location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set(param, "reset");
    return url.href;
  } catch {
    return null;
  }
}

export interface StoredRecordOptions {
  /** The `instanceId` the toolbar mounts with. Default `"default"`. */
  instanceId?: string;
  extensionId: string;
  /** The preference's own key inside the extension's scope. */
  key: string;
  /** Where to read. Default: `localStorage` when there is one, else nothing. */
  storage?: Pick<ToolbarStorage, "getItem"> | null;
  /** Query parameter of the kill switch; see `resetRequested`. Default `null` (off). */
  resetParam?: string | null;
}

/**
 * Reads a persisted map without mounting anything, for an app that must agree with the panel on
 * first paint. Entries that fail `isEntry` are dropped, so pass the validator the mounted runtime
 * uses.
 */
export function readStoredRecord<T>(
  options: StoredRecordOptions,
  isEntry: (value: unknown, name: string) => value is T,
): Record<string, T> {
  const { instanceId = "default", extensionId, key, resetParam = null } = options;
  if (resetRequested(resetParam)) return {};
  let raw: string | null = null;
  try {
    const source =
      options.storage === undefined
        ? typeof localStorage === "undefined"
          ? null
          : localStorage
        : options.storage;
    raw = source?.getItem(extensionStorageKey(instanceId, extensionId, key)) ?? null;
  } catch {
    return {};
  }
  return { ...parseRecord(raw, isEntry) };
}
