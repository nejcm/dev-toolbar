/** Every value is redacted once, on the way in. The raw bag is never stored. */
import { createDerivedStore, redact, redactUrl } from "../../runtime";
import { createPoller, isReadable, readInput } from "@nejcm/dev-toolbar/kit";
import type { Input } from "@nejcm/dev-toolbar/kit";
import type { RedactOptions, ThrottledStore } from "../../runtime";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import { FIELD_SPECS, normaliseKind, severityForKind } from "./types";
import type {
  EnvironmentContext,
  EnvironmentFieldId,
  EnvironmentFieldView,
  EnvironmentSnapshot,
  ImpersonationContext,
} from "./types";

/**
 * The context as an object, a getter (re-read every `pollMs`), or a store (re-read when it
 * notifies).
 */
export type EnvironmentContextInput = Input<EnvironmentContext>;

export interface EnvironmentRuntimeOptions {
  context?: EnvironmentContextInput;
  /**
   * Re-read a function `context` this often, in ms. Default `4000`. The timer also runs for a store
   * while `detect` is on, for the route.
   */
  pollMs?: number;
  /**
   * Restrict the panel to these fields; everything else is dropped, never rendered or copied. An
   * `extra` entry is named `extra:<key>`.
   *
   * `kind`, `severity` and `impersonating` derive only from kept fields: drop `impersonation` and
   * its marker goes too.
   */
  fields?: readonly (EnvironmentFieldId | `extra:${string}`)[];
  /** Read route/viewport/connection from the browser. Default `true`. */
  detect?: boolean;
  /** Mask email-shaped values everywhere. Default `true`. */
  maskPii?: boolean;
  /** Merged into every `redact()` call — `extraKeys` is the usual reason. */
  redactOptions?: RedactOptions;
}

export interface EnvironmentRuntime {
  readonly store: ThrottledStore<EnvironmentSnapshot>;
  /**
   * `null` until `start(api)` runs.
   *
   * @deprecated Use `readPreference`/`writePreference` from `@nejcm/dev-toolbar/kit` with
   * `api.storage`. Removed in the next major.
   */
  storage(): ToolbarStorage | null;
  start(api: ExtensionRuntimeApi): () => void;
  /** Re-read the context and publish. */
  refresh(): void;
  /** The copyable text block, built from the redacted snapshot. */
  snapshotText(): string;
  diagnostics(): unknown;
}

const now = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();

// The browser's own answers, never the deployment's.

interface ConnectionLike {
  effectiveType?: string;
  downlink?: number;
  saveData?: boolean;
}

/**
 * Raw, query included: `masked` is found by comparing raw with redacted, so redacting here would
 * hide it. `redactValues` does the `redactUrl()` pass.
 */
function detectRoute(): string | undefined {
  if (typeof location === "undefined") return undefined;
  const { pathname, search, hash } = location;
  return `${pathname}${search}${hash}`;
}

function detectViewport(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const { innerWidth, innerHeight, devicePixelRatio } = window;
  if (!Number.isFinite(innerWidth) || !Number.isFinite(innerHeight)) {
    return undefined;
  }
  const dpr = Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1;
  return `${Math.round(innerWidth)}×${Math.round(innerHeight)} @${dpr}x`;
}

function detectConnection(): string | undefined {
  if (typeof navigator === "undefined" || typeof navigator.onLine !== "boolean") return undefined;
  const online = navigator.onLine === false ? "offline" : "online";
  const connection = (navigator as unknown as { connection?: ConnectionLike }).connection;
  if (!connection?.effectiveType) return online;
  const parts = [online, connection.effectiveType];
  if (typeof connection.downlink === "number") {
    parts.push(`${connection.downlink} Mb/s`);
  }
  if (connection.saveData) parts.push("save-data");
  return parts.join(" · ");
}

/**
 * Loose on the local part, because over-masking is recoverable. `%40` too: `redactUrl()`
 * form-encodes `@`.
 *
 * Every quantifier is bounded: the unbounded form was quadratic, and `detectRoute()` feeds this a
 * URL a shared link controls.
 */
const EMAIL =
  /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{0,127}(@|%40)((?:[A-Za-z0-9-]{0,63}\.){1,63}[A-Za-z]{2,24})/g;

export function maskEmails(value: string): string {
  return value.replace(
    EMAIL,
    (_match, first: string, at: string, domain: string) => `${first}***${at}${domain}`,
  );
}

/** Structured values become JSON only after `redact()` has walked them. */
function stringify(value: unknown): string {
  if (value === null || value === undefined) return "";
  // Matches `redact()`'s Date rendering, for the `masked` comparison. `toISOString()` throws on an
  // invalid Date.
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "[invalid date]" : value.toISOString();
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return "[unserialisable]";
    }
  }
  return String(value);
}

const URL_FIELDS: ReadonlySet<string> = new Set(
  FIELD_SPECS.filter((spec) => spec.url).map((spec) => spec.id),
);

/** Kept structured in `raw`, so `redact()` sees each part before it is joined. */
const DISPLAY: Readonly<Record<string, (value: unknown) => string | undefined>> = {
  // A string here is `redact()`'s replacement for the whole value.
  impersonation: (value) =>
    typeof value === "string"
      ? value
      : formatImpersonation(value as boolean | ImpersonationContext | undefined).display,
  roles: (value) => (Array.isArray(value) ? value.join(", ") : stringify(value)),
};

/**
 * The order matters. `redact()` first, on the raw object, or stringifying `extra` would hide its
 * keys. `redactUrl()` before `maskEmails()`, or masking an address inside a key
 * (`?token@x.co=secret`) would hide the key from matching. `raw` stays untouched, because `masked`
 * compares against it.
 *
 * Known gaps: a credential in a path segment, and a URL nested in an object-valued `extra`.
 */
function redactValues(
  raw: Record<string, unknown>,
  options: EnvironmentRuntimeOptions,
  /** `"extras"` URL-redacts every string, because it can't know which consumer keys hold a URL. */
  scope: "fields" | "extras",
): { values: Record<string, string>; masked: Set<string> } {
  const redacted = redact(raw, options.redactOptions) as Record<string, unknown>;
  const values: Record<string, string> = {};
  const masked = new Set<string>();

  for (const [key, original] of Object.entries(raw)) {
    if (original === undefined || original === null) continue;
    const display = (scope === "fields" ? DISPLAY[key] : undefined) ?? stringify;
    const before = display(original) ?? "";
    let after = display(redacted[key]) ?? "";
    const urlShaped = scope === "extras" ? typeof original === "string" : URL_FIELDS.has(key);
    if (urlShaped) after = redactUrl(after, options.redactOptions);
    if (options.maskPii !== false) after = maskEmails(after);
    values[key] = after;
    if (after !== before) masked.add(key);
  }
  return { values, masked };
}

function formatBuiltAt(value: string | number | Date | undefined): string | undefined {
  if (value === undefined) return undefined;
  const date =
    value instanceof Date ? value : new Date(typeof value === "number" ? value : String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString();
}

function formatImpersonation(value: boolean | ImpersonationContext | undefined): {
  display: string | undefined;
  active: boolean;
} {
  if (value === undefined) return { display: undefined, active: false };
  if (typeof value === "boolean") {
    return { display: value ? "ACTIVE" : "no", active: value };
  }
  const { actor, subject } = value;
  const who = [actor, subject].filter(Boolean).join(" → ");
  return { display: who === "" ? "ACTIVE" : `ACTIVE — ${who}`, active: true };
}

const DEFAULT_POLL_MS = 4000;

export function createEnvironmentRuntime(
  options: EnvironmentRuntimeOptions = {},
): EnvironmentRuntime {
  const { context, pollMs = DEFAULT_POLL_MS, fields, detect = true } = options;
  const allowed = fields === undefined ? null : new Set<string>(fields);

  let storage: ToolbarStorage | null = null;

  const readContext = (): EnvironmentContext => {
    try {
      return readInput(context) ?? {};
    } catch (error) {
      // The slot has an error boundary; the interval and a store's notification do not.
      console.error("[dev-toolbar/ext/environment] the supplied context getter threw.", error);
      return {};
    }
  };

  const buildSnapshot = (revision: number): EnvironmentSnapshot => {
    const ctx = readContext();

    const raw: Record<string, unknown> = {
      environment: ctx.environment,
      release: ctx.release,
      commit: ctx.commit,
      branch: ctx.branch,
      deployment: ctx.deployment,
      region: ctx.region,
      apiEndpoint: ctx.apiEndpoint,
      builtAt: formatBuiltAt(ctx.builtAt),
      userId: ctx.userId,
      workspaceId: ctx.workspaceId,
      internal: ctx.internal === undefined ? undefined : ctx.internal ? "yes" : "no",
      impersonation: ctx.impersonating,
      roles: ctx.roles,
      sync: ctx.syncStatus,
      // Checked here too, so an excluded route is never collected.
      route: detect && (!allowed || allowed.has("route")) ? detectRoute() : undefined,
      viewport: detect ? detectViewport() : undefined,
      connection: detect ? detectConnection() : undefined,
    };
    // Before anything derives from `raw`, so the metadata honours the allowlist.
    if (allowed) {
      for (const id of Object.keys(raw)) if (!allowed.has(id)) delete raw[id];
    }
    const impersonating = formatImpersonation(
      raw["impersonation"] as boolean | ImpersonationContext | undefined,
    ).active;

    // Kept out of `raw`, so an extra called `region` can't shadow the real field.
    const rawExtra: Record<string, unknown> = {};
    const suppliedExtra = ctx.extra ?? {};
    // Not `entries`: a getter on a dropped key must never run.
    for (const key of Object.keys(suppliedExtra)) {
      if (allowed && !allowed.has(`extra:${key}`)) continue;
      const value = suppliedExtra[key];
      if (value === undefined) continue;
      rawExtra[key] = value;
    }

    const { values, masked } = redactValues(raw, options, "fields");
    const extra = redactValues(rawExtra, options, "extras");
    const detected = new Set(["route", "viewport", "connection"]);

    // The redacted string, not `ctx.environment`.
    const kind = values["environment"] ?? "unknown";
    const isProduction = normaliseKind(String(kind)) === "production";

    const fieldViews: EnvironmentFieldView[] = [];
    for (const spec of FIELD_SPECS) {
      if (allowed && !allowed.has(spec.id)) continue;
      const value = values[spec.id];
      const present = value !== undefined && value !== "";
      fieldViews.push({
        id: spec.id,
        label: spec.label,
        group: spec.group,
        value: present ? value : "",
        source: present ? (detected.has(spec.id) ? "detected" : "supplied") : "missing",
        masked: masked.has(spec.id),
        alarming:
          (spec.id === "impersonation" && impersonating) ||
          (spec.id === "environment" && isProduction),
      });
    }

    const extraIds = new Set<string>();
    const nextSuffix = new Map<string, number>();
    for (const key of Object.keys(rawExtra)) {
      const label = options.maskPii === false ? key : maskEmails(key);
      // Masking can map two keys to one label.
      const base = `extra:${label}`;
      let id = base;
      if (extraIds.has(id)) {
        let n = nextSuffix.get(base) ?? 2;
        while (extraIds.has(`${base}#${n}`)) n++;
        id = `${base}#${n}`;
        nextSuffix.set(base, n + 1);
      }
      extraIds.add(id);
      fieldViews.push({
        id,
        label,
        group: "session",
        value: extra.values[key] ?? "",
        source: "supplied",
        masked: extra.masked.has(key) || label !== key,
      });
    }

    return {
      revision,
      at: now(),
      kind,
      severity: severityForKind(String(kind), impersonating),
      impersonating,
      supplied: fieldViews.some((field) => field.source === "supplied"),
      maskedCount: fieldViews.filter((field) => field.masked).length,
      fields: fieldViews,
    };
  };

  /**
   * Nothing may propagate: this runs at factory time, before core has mounted, and later inside a
   * `setInterval`.
   */
  const build = (revision: number): EnvironmentSnapshot => {
    try {
      return buildSnapshot(revision);
    } catch (error) {
      console.error(
        "[dev-toolbar/ext/environment] reading the supplied context threw. " +
          "Showing an empty snapshot; a getter on the context object or inside " +
          "`extra` is the usual cause.",
        error,
      );
      return failedSnapshot(revision);
    }
  };

  const failedSnapshot = (revision: number): EnvironmentSnapshot => {
    return {
      revision,
      at: now(),
      kind: "unknown",
      severity: "unknown",
      impersonating: false,
      supplied: true,
      maskedCount: 0,
      fields: [
        {
          id: "contextError",
          label: "Context",
          group: "session",
          value: "could not be read — it threw. See the console.",
          source: "supplied",
          masked: false,
          alarming: true,
        },
        ...FIELD_SPECS.filter((spec) => !allowed || allowed.has(spec.id)).map((spec) => ({
          id: spec.id,
          label: spec.label,
          group: spec.group,
          value: "",
          source: "missing" as const,
          masked: false,
        })),
      ],
    };
  };

  const store = createDerivedStore<EnvironmentSnapshot>(build, {
    intervalMs: 250,
    // Nothing renders these.
    ignorePaths: [["revision"], ["at"]],
  });

  const publish = store.rebuild;

  return {
    store,
    storage: () => storage,
    refresh: publish,

    start(api: ExtensionRuntimeApi) {
      storage = api.storage;

      // `history.pushState` fires no event, so only this timer keeps the Route row right.
      const live = isReadable(context);
      const stopListening = live ? context.subscribe(() => publish()) : () => {};
      const stopPolling =
        (typeof context === "function" && !live) || detect
          ? createPoller(publish, {
              intervalMs: pollMs,
              fallbackMs: DEFAULT_POLL_MS,
              signal: api.signal,
            })
          : () => {};

      const onChange = () => publish();
      const target = typeof window === "undefined" ? null : window;
      target?.addEventListener("online", onChange);
      target?.addEventListener("offline", onChange);
      target?.addEventListener("resize", onChange);
      target?.addEventListener("popstate", onChange);
      target?.addEventListener("hashchange", onChange);

      const stopWatching = api.subscribeVisibility(() => publish());
      publish();

      // The store must outlive one start/stop cycle: StrictMode's first cleanup would otherwise
      // freeze the panel.
      let disposed = false;
      const dispose = () => {
        // Core aborts the signal and then calls the returned cleanup.
        if (disposed) return;
        disposed = true;
        stopPolling();
        target?.removeEventListener("online", onChange);
        target?.removeEventListener("offline", onChange);
        target?.removeEventListener("resize", onChange);
        target?.removeEventListener("popstate", onChange);
        target?.removeEventListener("hashchange", onChange);
        stopWatching();
        try {
          stopListening();
        } catch (error) {
          console.error(
            "[dev-toolbar/ext/environment] the supplied context's unsubscribe threw.",
            error,
          );
        }
      };
      api.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },

    snapshotText() {
      const snapshot = store.read();
      const lines: string[] = [];
      for (const field of snapshot.fields) {
        if (field.source === "missing") continue;
        lines.push(`${field.label}: ${field.value}`);
      }
      if (lines.length === 0) {
        return "Environment: unknown — no context was supplied to environment().";
      }
      if (snapshot.maskedCount > 0) {
        lines.push(
          `(${snapshot.maskedCount} value${snapshot.maskedCount === 1 ? "" : "s"} masked before copying)`,
        );
      }
      return lines.join("\n");
    },

    diagnostics() {
      const snapshot = store.read();
      const payload: Record<string, unknown> = {
        generatedAt: new Date().toISOString(),
        environment: snapshot.kind,
        severity: snapshot.severity,
        supplied: snapshot.supplied,
        impersonating: snapshot.impersonating,
        maskedCount: snapshot.maskedCount,
        fields: snapshot.fields
          .filter((field) => field.source !== "missing")
          .map((field) => ({
            id: field.id,
            label: field.label,
            group: field.group,
            source: field.source,
            masked: field.masked,
            markers: [
              ...(field.masked ? ["masked"] : []),
              ...(field.source === "detected" ? ["detected"] : []),
              ...(field.alarming === true ? ["alarming"] : []),
            ],
            value: field.value,
          })),
      };
      // A second pass, for a field added here without its own redaction.
      return redact(payload, options.redactOptions);
    },
  };
}
