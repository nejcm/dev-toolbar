/**
 * Masks values that must not be screenshotted or copied. A hygiene helper, not a security boundary:
 * it matches key names, so a secret stored under `data` stays visible.
 */

/** The default mask, written literally even inside a URL. */
export const REDACTED = "[redacted]";

/** What `redactProse()` returns in place of the whole text when it could not run. */
export const UNREADABLE = "[unreadable]";

/**
 * Matched case-insensitively against the key's word segments, so `token` covers `accessToken` and
 * `X-Access-Token` without `auth` matching `author`.
 *
 * A run-together key (`bearertoken`) matches only when that exact concatenation is listed. Fill
 * gaps with `extraKeys`.
 */
export const DEFAULT_SENSITIVE_KEYS: readonly string[] = [
  "authorization",
  "authorisation",
  "authentication",
  "auth",
  "bearer",
  "cookie",
  "setcookie",
  "token",
  "apikey",
  "secret",
  "password",
  "passwd",
  "pwd",
  "credential",
  "session",
  "sessionid",
  "jsessionid",
  "phpsessid",
  "sess",
  "sessid",
  "sid",
  "csrf",
  "csrfmiddlewaretoken",
  "xsrf",
  "xauth",
  "signature",
  // Azure SAS and other signed links put the signature here.
  "sig",
  "privatekey",
  "accesskey",
  "clientsecret",
  "refreshtoken",
  "idtoken",
  "accesstoken",
  "authtoken",
  "apitoken",
  "apisecret",
  "secretkey",
  "otp",
  "totp",
  "hotp",
  "pin",
  "ssn",
  "creditcard",
  "cardnumber",
  "cvv",
  "cvc",
  "jwt",
  "passphrase",
  "passcode",
];

export interface RedactOptions {
  /**
   * Replaces the default list. An entry matches one or more adjacent whole segments of the key, so
   * `"token"` matches `refreshToken`.
   */
  keys?: readonly string[];
  /** Added to whichever list is in force. Matched the same way as `keys`. */
  extraKeys?: readonly string[];
  /**
   * Keys that survive even when they match. Wins over the lists above.
   *
   * An entry must match the whole key, unlike `keys`: `"sessionName"` exempts `session-name`, but
   * not `sessionNameV2`, and `"session"` exempts neither.
   */
  allowKeys?: readonly string[];
  /**
   * Replacement value. Default `"[redacted]"`.
   *
   * Percent-encoded inside a URL when it holds a delimiter, a space or a non-ASCII character.
   */
  mask?: string;
  /**
   * Objects deeper than this become `"[truncated]"`. Default `8`. A non-finite, negative or
   * fractional value falls back to the default.
   */
  maxDepth?: number;
  /**
   * Arrays longer than this are cut short. Default `200`. Sanitised the
   * same way as `maxDepth`.
   */
  maxArrayLength?: number;
  /**
   * Caps the objects and arrays walked across one `redact()` call. Default `50_000`; the rest
   * become `"[truncated]"`.
   *
   * `maxDepth` alone does not bound shared references: `k` keys aliasing one child cost `k^d`
   * walks.
   */
  maxNodes?: number;
  /**
   * Also mask string values that look like credentials whatever their key:
   * `Bearer`/`Basic`/`Digest` headers, bare JWTs, and absolute URLs with a sensitive parameter name
   * or value. Default `true`.
   *
   * Call `redactUrl()` on relative references: they are out of scope here.
   */
  values?: boolean;
}

// `ACRONYM` runs first, so `APIKey` breaks as `API`/`Key`. Unicode properties, so `contraseña` and
// `пароль` segment too.
const ACRONYM = /(\p{Lu})(?=\p{Lu}\p{Ll})/gu;
const CAMEL = /([\p{Ll}\p{N}])(\p{Lu})/gu;
const LETTER_DIGIT = /(\p{L})(\p{N})/gu;
const DIGIT_LETTER = /(\p{N})(\p{L})/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/u;

/** `X-Api-Key` and `apiKey` both become `["api", "key"]`. */
function segments(key: string): string[] {
  return key
    .normalize("NFC")
    .replace(ACRONYM, "$1 ")
    .replace(CAMEL, "$1 $2")
    .replace(LETTER_DIGIT, "$1 $2")
    .replace(DIGIT_LETTER, "$1 $2")
    .toLowerCase()
    .split(NOT_WORD)
    .filter((segment) => segment.length > 0);
}

/** Entries go through the same segmenter as keys, or they could never match a run of segments. */
const canonical = (key: string): string => segments(key).join("");

/**
 * Runs are looked up in the entry set, so a long hostile key stays cheap. A trailing `s` is
 * tolerated as an equality, not a prefix: `auths` still isn't `author`.
 */
function matchesAny(
  parts: readonly string[],
  entries: ReadonlySet<string>,
  longest: number,
): boolean {
  if (entries.size === 0) return false;
  for (let start = 0; start < parts.length; start += 1) {
    let run = "";
    for (let end = start; end < parts.length; end += 1) {
      run += parts[end] as string;
      if (run.length > longest + 1) break;
      if (entries.has(run)) return true;
      if (run.length > 1 && run.endsWith("s") && entries.has(run.slice(0, -1))) return true;
    }
  }
  return false;
}

interface ResolvedOptions {
  keys: Set<string>;
  /** How far a run of segments is worth growing. */
  longestKey: number;
  allow: string[];
  mask: string;
  urlSafeMask: boolean;
  maxDepth: number;
  maxArrayLength: number;
  maxNodes: number;
  values: boolean;
}

/**
 * `new Array(NaN)` throws, and an unbounded node budget is what `maxNodes` exists to close, so bad
 * values fall back to the default.
 */
function sanitizeCount(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value as number)) : fallback;
}

function resolve(options: RedactOptions | undefined): ResolvedOptions {
  const mask = options?.mask ?? REDACTED;
  const base = options?.keys ?? DEFAULT_SENSITIVE_KEYS;
  const keys = new Set(
    [...base, ...(options?.extraKeys ?? [])].map(canonical).filter((entry) => entry.length > 0),
  );
  let longestKey = 0;
  for (const entry of keys) {
    if (entry.length > longestKey) longestKey = entry.length;
  }
  return {
    keys,
    longestKey,
    allow: (options?.allowKeys ?? []).map(canonical),
    mask,
    urlSafeMask: URL_SAFE_MASK.test(mask),
    maxDepth: sanitizeCount(options?.maxDepth, 8),
    maxArrayLength: sanitizeCount(options?.maxArrayLength, 200),
    maxNodes: sanitizeCount(options?.maxNodes, 50_000),
    values: options?.values ?? true,
  };
}

const resolvedCache = new WeakMap<RedactOptions, ResolvedOptions>();
let defaultResolved: ResolvedOptions | undefined;

/**
 * Cached by options identity, because `isSensitiveKey` may be called per header. Mutating a cached
 * options object has no effect.
 */
function resolveCached(options: RedactOptions | undefined): ResolvedOptions {
  if (options === undefined) {
    defaultResolved ??= resolve(undefined);
    return defaultResolved;
  }
  const cached = resolvedCache.get(options);
  if (cached !== undefined) return cached;
  const resolved = resolve(options);
  resolvedCache.set(options, resolved);
  return resolved;
}

/**
 * True when a key name should have its value masked: an entry equals one or more adjacent whole
 * segments of the key, give or take a trailing `s`. `allowKeys` wins, and matches the whole key
 * only.
 */
export function isSensitiveKey(key: string, options?: RedactOptions): boolean {
  const resolved = resolveCached(options);
  return matches(key, resolved);
}

function matches(key: string, resolved: ResolvedOptions): boolean {
  const parts = segments(key);
  if (resolved.allow.length > 0) {
    const joined = parts.join("");
    if (resolved.allow.some((entry) => joined === entry)) return false;
  }
  return matchesAny(parts, resolved.keys, resolved.longestKey);
}

// `xxxxx.yyyyy.zzzzz` with base64url segments.
const JWT = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const SCHEME_CREDENTIAL = /^(bearer|basic|token)\s+\S+$/i;
const SCHEME_DIGEST = /^digest\s+[a-z-]+=/i;

const TEXT_SCHEME = /\b(?=(bearer|basic|token)(\s+)(\S+))/gi;
const TEXT_DIGEST = /\bdigest\s+(?=[a-z-]+=)/gi;
const TEXT_JWT =
  /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g;
// An absolute URL inside free text. The lookbehind keeps it linear on a long alphanumeric run.
// Byte-identical to `URL_IN_TEXT` in `ext/metrics/collectors/network.ts`: keep the two in step.
// `)`, `]` and punctuation are excluded only as the last character, or `?ids[]=1&token=…` would be
// cut at the first `]`.
const TEXT_URL = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'`<>]*[^\s"'`<>)\].,;:!?]/g;

const TEXT_URL_TAIL = /[^\s"'`<>]*[^\s"'`<>)\].,;:!?]/y;

// A quote right after `=` opens a value (`?token="…"`), unless the same quote also precedes the
// URL.
function urlEnd(text: string, start: number, end: number): number {
  const surrounding = text[start - 1];
  let quote = text[end];
  while (
    text[end - 1] === "=" &&
    (quote === '"' || quote === "'" || quote === "`") &&
    quote !== surrounding
  ) {
    const close = text.indexOf(quote, end + 1);
    if (close === -1) return text.length;
    end = close + 1;
    TEXT_URL_TAIL.lastIndex = end;
    if (TEXT_URL_TAIL.test(text)) end = TEXT_URL_TAIL.lastIndex;
    quote = text[end];
  }
  return end;
}

export interface RedactTextOptions extends RedactOptions {
  /** Also treat the entire input as a URL, including relative references. */
  url?: boolean;
}

interface TextMaskSpan {
  start: number;
  end: number;
  replacement: string;
}

/** Masks credential shapes and URLs inside text. */
export function redactText(text: string, options?: RedactTextOptions): string {
  const resolved = resolveCached(options);
  const spans: TextMaskSpan[] = [];
  if (resolved.values) {
    const schemes = new RegExp(TEXT_SCHEME);
    let match: RegExpExecArray | null;
    while ((match = schemes.exec(text)) !== null) {
      const start = match.index + match[1]!.length + match[2]!.length;
      spans.push({ start, end: start + match[3]!.length, replacement: resolved.mask });
      // A zero-width match leaves overlapping schemes available for the next scan.
      schemes.lastIndex = match.index + 1;
    }
    // Digest has no reliable end delimiter in prose, so discard its entire suffix.
    const digest = new RegExp(TEXT_DIGEST).exec(text);
    if (digest !== null) {
      spans.push({
        start: digest.index + digest[0].length,
        end: text.length,
        replacement: resolved.mask,
      });
    }
    for (const jwt of text.matchAll(TEXT_JWT)) {
      spans.push({ start: jwt.index, end: jwt.index + jwt[0].length, replacement: resolved.mask });
    }
  }
  // The embedded-URL scan below still runs: text with whitespace can parse as one URL and hide a
  // second URL's credentials from `maskUrl`.
  let whole = false;
  if (options?.url === true) {
    const pass = maskUrl(text, resolved);
    if (pass.masked) {
      spans.push({ start: 0, end: text.length, replacement: pass.output });
      whole = true;
    }
  }
  for (const url of text.matchAll(TEXT_URL)) {
    const start = url.index;
    const end = urlEnd(text, start, start + url[0].length);
    if (whole && start === 0 && end === text.length) continue;
    const pass = maskUrl(text.slice(start, end), resolved);
    if (pass.masked) spans.push({ start, end, replacement: pass.output });
  }
  if (spans.length === 0) return text;
  spans.sort((a, b) => a.start - b.start);
  const merged: TextMaskSpan[] = [];
  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && span.start < previous.end) {
      previous.end = Math.max(previous.end, span.end);
      // Overlapping URL rewrites and token masks cannot safely retain either partial rewrite.
      previous.replacement = resolved.mask;
    } else {
      merged.push(span);
    }
  }
  let out = "";
  let cursor = 0;
  for (const span of merged) {
    out += text.slice(cursor, span.start) + span.replacement;
    cursor = span.end;
  }
  return out + text.slice(cursor);
}

/** A key not on the list can still carry `?assertion=<JWT>` or `?h=Bearer%20…`. */
function looksLikeCredential(value: string, resolved: ResolvedOptions): boolean {
  if (!resolved.values) return false;
  return SCHEME_CREDENTIAL.test(value) || SCHEME_DIGEST.test(value) || JWT.test(value);
}

const ABSOLUTE_URL = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/\S+$/;

function redactString(value: string, resolved: ResolvedOptions): string {
  if (!resolved.values) return value;
  if (SCHEME_CREDENTIAL.test(value) || SCHEME_DIGEST.test(value)) {
    const scheme = value.split(/\s+/, 1)[0] as string;
    return `${scheme} ${resolved.mask}`;
  }
  if (JWT.test(value)) return resolved.mask;
  // Rewritten only when something was masked: this is a redactor, not a canonicaliser.
  if (ABSOLUTE_URL.test(value)) {
    const pass = maskUrl(value, resolved);
    return pass.masked ? pass.output : value;
  }
  return value;
}

/** Defined, not assigned: `output["__proto__"] = value` would drop the key. */
function define(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Returns a masked deep copy. The input is never mutated. Cycles become
 * `"[circular]"`; class instances, `Map`, `Set`, functions and symbols become
 * a short tag rather than being walked.
 *
 * Three overloads, matching what `walk` actually guarantees: string in/out,
 * primitives returned by identity, and anything else typed `unknown` (a
 * plain object usually comes back as `Record<string, unknown>`, but a
 * cycle/`maxDepth: 0`/hostile Proxy makes it a tag string instead).
 *
 * The unused type parameter on the catch-all overload exists only so
 * `redact<Payload>(x)` still compiles — without it TS falls through to the
 * primitive-constrained overload and errors (TS2344).
 */
export function redact(value: string, options?: RedactOptions): string;
export function redact<T extends number | boolean | bigint | null | undefined>(
  value: T,
  options?: RedactOptions,
): T;
export function redact<T>(value: T, options?: RedactOptions): unknown;
export function redact(value: unknown, options?: RedactOptions): unknown {
  return walk(value, resolveCached(options), 0, new WeakSet<object>(), { count: 0 });
}

/** Shared across one top-level `redact()` call. */
interface Budget {
  count: number;
}

function walk(
  value: unknown,
  resolved: ResolvedOptions,
  depth: number,
  seen: WeakSet<object>,
  budget: Budget,
): unknown {
  if (value === null || value === undefined) return value;

  const type = typeof value;
  if (type === "string") return redactString(value as string, resolved);
  if (type === "number" || type === "boolean" || type === "bigint") {
    return value;
  }
  if (type === "function") return "[function]";
  if (type === "symbol") return "[symbol]";

  if (depth >= resolved.maxDepth) return "[truncated]";

  const object = value as object;
  // `Array.isArray` throws on a revoked Proxy; share one try with `seen.has`.
  let alreadySeen: boolean;
  let isArray: boolean;
  try {
    alreadySeen = seen.has(object);
    isArray = Array.isArray(value);
  } catch {
    return "[unwalkable]";
  }
  if (alreadySeen) return "[circular]";

  // After the cycle check, so a cycle spends no budget.
  if (budget.count >= resolved.maxNodes) return "[truncated]";
  budget.count += 1;

  if (isArray) {
    const array = value as unknown[];
    seen.add(object);
    // A Proxy's "length" trap can throw, or return what `new Array` rejects.
    let length: unknown;
    try {
      length = array.length;
    } catch {
      length = undefined;
    }
    if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) {
      seen.delete(object);
      return "[unwalkable]";
    }
    const limit = Math.min(length, resolved.maxArrayLength);
    // oxlint-disable-next-line unicorn/no-new-array -- preallocated to `limit`, filled below
    const output: unknown[] = new Array(limit);
    for (let index = 0; index < limit; index += 1) {
      // A throwing index accessor tags just that slot, not the whole array.
      let entry: unknown;
      let threw = false;
      try {
        entry = array[index];
      } catch {
        threw = true;
      }
      output[index] = threw ? "[getter threw]" : walk(entry, resolved, depth + 1, seen, budget);
    }
    seen.delete(object);
    if (length > limit) {
      output.push(`[+${length - limit} more]`);
    }
    return output;
  }

  // `instanceof` runs a Proxy's `getPrototypeOf` trap, which can throw.
  try {
    if (value instanceof Date) {
      // `toISOString()` throws on an invalid Date.
      return Number.isNaN(value.getTime()) ? "[invalid date]" : value.toISOString();
    }
    if (value instanceof Error) {
      // Either getter can throw. The instance stays in `seen`, so `error.message = error` becomes
      // `[circular]`.
      seen.add(object);
      const output = {
        name: errorField(value, "name", resolved, depth, seen, budget),
        message: errorField(value, "message", resolved, depth, seen, budget),
      };
      seen.delete(object);
      return output;
    }
    if (value instanceof URL) return redactUrlResolved(value.href, resolved);
    if (typeof Headers !== "undefined" && value instanceof Headers) {
      return redactHeadersResolved(value, resolved);
    }
    if (value instanceof Map) return "[Map]";
    if (value instanceof Set) return "[Set]";
  } catch {
    return "[unwalkable]";
  }

  let proto: object | null;
  try {
    proto = Object.getPrototypeOf(value) as object | null;
  } catch {
    return "[unwalkable]";
  }
  if (proto !== null && proto !== Object.prototype) {
    let ctorName: string | undefined;
    try {
      ctorName = (value as { constructor?: { name?: string } }).constructor?.name;
    } catch {
      ctorName = undefined;
    }
    return `[${ctorName ?? "object"}]`;
  }

  seen.add(object);
  const output: Record<string, unknown> = {};
  // `Object.keys` can throw through a Proxy's `ownKeys` trap.
  let keys: string[];
  try {
    keys = Object.keys(value as Record<string, unknown>);
  } catch {
    seen.delete(object);
    return "[unwalkable]";
  }
  for (const key of keys) {
    // Checked before the property is read: a sensitive-named getter is
    // never invoked at all.
    if (matches(key, resolved)) {
      define(output, key, resolved.mask);
      continue;
    }
    // Its own try/catch so one hostile accessor tags just its own key.
    let entry: unknown;
    let threw = false;
    try {
      entry = (value as Record<string, unknown>)[key];
    } catch {
      threw = true;
    }
    define(output, key, threw ? "[getter threw]" : walk(entry, resolved, depth + 1, seen, budget));
  }
  seen.delete(object);
  return output;
}

// Matched before the read, so a sensitive getter never runs.
function errorField(
  error: Error,
  key: "name" | "message",
  resolved: ResolvedOptions,
  depth: number,
  seen: WeakSet<object>,
  budget: Budget,
): unknown {
  if (matches(key, resolved)) return resolved.mask;
  let field: unknown;
  try {
    field = error[key];
  } catch {
    return "[getter threw]";
  }
  return typeof field === "string"
    ? redactString(field, resolved)
    : walk(field, resolved, depth + 1, seen, budget);
}

interface UrlPass {
  output: string;
  masked: boolean;
}

/** Relative references are resolved against this, and un-resolved from it. */
const BASE = "http://dtb.invalid";

// Leading `/` or `\` — WHATWG treats a backslash as a slash for special
// schemes, so `\\host\x` is protocol-relative too.
const SLASHES = /^[/\\]{1,2}/;

// What the URL parser strips before the slashes.
// oxlint-disable-next-line eslint/no-control-regex -- see above
const LEADING_JUNK = /^[\u0000-\u0020]+/;
const STRIPPED = /[\t\n\r]/g;

/**
 * How many leading characters `BASE` contributed to a resolved relative reference. Not a flat
 * `BASE.length`: `//host` takes only the scheme from it, and `cb?token=1` gains a `/`.
 *
 * `..` segments are not restored: `new URL` collapses them.
 */
function baseContribution(url: string): number {
  const normalised = url.replace(LEADING_JUNK, "").replace(STRIPPED, "");
  const slashes = SLASHES.exec(normalised)?.[0].length ?? 0;
  if (slashes === 2) return BASE.indexOf("//");
  return slashes === 1 ? BASE.length : BASE.length + 1;
}

/**
 * Characters legal unescaped in userinfo, query and fragment at once that cannot change how the URL
 * parses. Any other mask is percent-encoded.
 */
const URL_SAFE_MASK = /^[A-Za-z0-9\-._~!()*[\]{}]+$/;

/**
 * Stands in for a URL-safe mask while the URL is serialised, since `searchParams.set` would
 * percent-encode `[` and `]`.
 *
 * It ends in more `*` than any run in the URL, so the swap back touches only the slots written
 * here.
 */
const PLACEHOLDER_PREFIX = "dtb*mask";

// A single percent-escape, for the one-level decode `looseDecode` performs.
const PERCENT_ESCAPE = /%[0-9a-f]{2}/gi;

/**
 * Byte-wise: `decodeURIComponent` throws on a malformed escape, and this runs inside a patched
 * `fetch`.
 */
function looseDecode(url: string): string {
  return url.replace(PERCENT_ESCAPE, (escape) =>
    String.fromCharCode(Number.parseInt(escape.slice(1), 16)),
  );
}

function longestStarRun(source: string): number {
  let longest = 0;
  let run = 0;
  for (let index = 0; index < source.length; index += 1) {
    // 42 is `*`.
    if (source.charCodeAt(index) === 42) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }
  return longest;
}

/**
 * One pass. Appending `*` and re-scanning was quadratic, and a long `*` run in a URL reached it.
 */
function placeholderFor(href: string): string {
  const longest = Math.max(longestStarRun(href), longestStarRun(looseDecode(href)));
  return PLACEHOLDER_PREFIX + "*".repeat(longest + 1);
}

function maskUrl(url: string, resolved: ResolvedOptions): UrlPass {
  let parsed: URL;
  let contributed = 0;
  try {
    parsed = new URL(url);
  } catch {
    try {
      parsed = new URL(url, BASE);
      contributed = baseContribution(url);
    } catch {
      return maskQueryString(url, resolved);
    }
  }

  let masked = false;
  // Computed on the first match, so an untouched URL pays nothing.
  let placeholder: string | undefined;
  // Measured on `parsed.href`, not `url`: the parser normalises on the way in.
  const slot = (): string =>
    (placeholder ??= resolved.urlSafeMask ? placeholderFor(parsed.href) : resolved.mask);

  if (parsed.username || parsed.password) {
    if (parsed.username) parsed.username = slot();
    if (parsed.password) parsed.password = slot();
    masked = true;
  }

  for (const key of Array.from(parsed.searchParams.keys())) {
    if (
      matches(key, resolved) ||
      parsed.searchParams.getAll(key).some((value) => looksLikeCredential(value, resolved))
    ) {
      parsed.searchParams.set(key, slot());
      masked = true;
    }
  }

  if (parsed.hash.includes("=")) {
    const raw = parsed.hash.slice(1);
    const question = raw.indexOf("?");
    const prefix = question === -1 ? "" : raw.slice(0, question + 1);
    const query = question === -1 ? raw : raw.slice(question + 1);
    const params = new URLSearchParams(query);
    let touched = false;
    // Copied: `set` below mutates the params being iterated.
    for (const key of Array.from(params.keys())) {
      if (
        matches(key, resolved) ||
        params.getAll(key).some((value) => looksLikeCredential(value, resolved))
      ) {
        params.set(key, slot());
        touched = true;
      }
    }
    if (touched) {
      parsed.hash = `#${prefix}${params.toString()}`;
      masked = true;
    }
  }

  const serialised = parsed.toString().slice(contributed);
  const output =
    placeholder === undefined || placeholder === resolved.mask
      ? serialised
      : serialised.split(placeholder).join(resolved.mask);
  return { output, masked };
}

/**
 * Masks credentials in a URL: `user:pass@` userinfo, and query or `#`-fragment parameters that are
 * sensitive by name or, while `values` is on, by value.
 *
 * The mask goes in literally, and a URL with nothing to mask comes back byte for byte.
 */
export function redactUrl(url: string, redactOptions?: RedactOptions): string {
  return redactUrlResolved(url, resolveCached(redactOptions));
}

function redactUrlResolved(url: string, resolved: ResolvedOptions): string {
  const pass = maskUrl(url, resolved);
  return pass.masked ? pass.output : url;
}

function maskQueryString(url: string, resolved: ResolvedOptions): UrlPass {
  const hash = url.indexOf("#");
  const beforeHash = hash === -1 ? url : url.slice(0, hash);
  const question = beforeHash.indexOf("?");
  const query =
    question === -1
      ? { output: beforeHash, masked: false }
      : maskPairs(beforeHash, question + 1, resolved);
  if (hash === -1) return query;
  const fragment = url.slice(hash + 1);
  const fragmentQuery = maskPairs(fragment, fragment.indexOf("?") + 1, resolved);
  return {
    output: `${query.output}#${fragmentQuery.output}`,
    masked: query.masked || fragmentQuery.masked,
  };
}

// `decodeURIComponent` throws on `%zz`, and an odd URL must never become an exception in the host
// app's `fetch`.
function decodeLoosely(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function maskPairs(source: string, from: number, resolved: ResolvedOptions): UrlPass {
  const head = source.slice(0, from);
  const query = source.slice(from);
  let masked = false;
  const rewritten = query
    .split("&")
    .map((pair) => {
      const equals = pair.indexOf("=");
      if (equals === -1) return pair;
      const key = pair.slice(0, equals);
      if (!matches(decodeLoosely(key), resolved)) {
        // Form encoding spells a space `+`, so `Bearer+abc` is `Bearer abc`.
        const value = decodeLoosely(pair.slice(equals + 1).replaceAll("+", " "));
        if (!looksLikeCredential(value, resolved)) return pair;
      }
      masked = true;
      return `${key}=${resolved.urlSafeMask ? resolved.mask : encodeURIComponent(resolved.mask)}`;
    })
    .join("&");
  return { output: head + rewritten, masked };
}

export type HeaderLike =
  | Headers
  | Record<string, string | string[] | undefined>
  | readonly (readonly [string, string])[];

export function redactHeaders(
  headers: HeaderLike,
  redactOptions?: RedactOptions,
): Record<string, string> {
  return redactHeadersResolved(headers, resolveCached(redactOptions));
}

// A repeated header arrives joined with ", ", which hides a `Bearer …` member from the anchored
// match.
function redactHeaderValue(value: string, resolved: ResolvedOptions): string {
  const whole = redactString(value, resolved);
  if (whole !== value || !value.includes(", ")) return whole;
  return value
    .split(", ")
    .map((member) => redactString(member, resolved))
    .join(", ");
}

function redactHeadersResolved(
  headers: HeaderLike,
  resolved: ResolvedOptions,
): Record<string, string> {
  const output: Record<string, string> = {};

  const put = (key: string, value: string) => {
    // Same reason as `walk`: a header named `__proto__` must survive as data.
    define(
      output,
      key,
      matches(key, resolved) ? resolved.mask : redactHeaderValue(value, resolved),
    );
  };

  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    headers.forEach((value, key) => put(key, value));
    return output;
  }
  if (Array.isArray(headers)) {
    const joined = new Map<string, string[]>();
    for (const pair of headers as readonly (readonly [string, string])[]) {
      const values = joined.get(pair[0]);
      if (values === undefined) joined.set(pair[0], [pair[1]]);
      else values.push(pair[1]);
    }
    for (const [key, values] of joined) {
      put(key, values.join(", "));
    }
    return output;
  }
  for (const [key, value] of Object.entries(
    headers as Record<string, string | string[] | undefined>,
  )) {
    if (value === undefined) continue;
    put(key, Array.isArray(value) ? value.join(", ") : value);
  }
  return output;
}

/* Unlike `TEXT_URL`, keeps a quote inside the URL, so `?token="abc"` cannot leak. Group 1 is the
   run's leading non-letters, kept outside it. The lookbehind keeps it linear. */
const PROSE_URL = /(?<![a-z0-9+.-])([0-9+.-]*)([a-z][a-z0-9+.-]*:\/\/\S+)/gi;

/**
 * Masks credentials in free text about to leave the page, such as an error message: the whole text
 * when it is a credential, and every `scheme://…` URL inside it. Never throws.
 *
 * Defence in depth, not a guarantee: `auth failed: Bearer secret` and `password: hunter2` are not
 * masked mid-sentence. `redactText()` does the substring scan.
 */
export function redactProse(text: string, options?: RedactOptions): string {
  if (typeof text !== "string") return UNREADABLE;
  try {
    return redact(text, options).replace(PROSE_URL, (match, prefix: string, url: string) => {
      try {
        return prefix + redactUrl(url, options);
      } catch {
        return match;
      }
    });
  } catch {
    return UNREADABLE;
  }
}
