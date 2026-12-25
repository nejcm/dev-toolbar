import type { Severity } from "@nejcm/dev-toolbar/kit";

/** Any other string is passed through. */
export type EnvironmentKind =
  | "local"
  | "development"
  | "test"
  | "preview"
  | "staging"
  | "production"
  | "unknown";

export type EnvironmentSeverity = Severity;

export type EnvironmentGroup = "build" | "session" | "client";

export type EnvironmentFieldId =
  | "environment"
  | "release"
  | "commit"
  | "branch"
  | "deployment"
  | "region"
  | "apiEndpoint"
  | "builtAt"
  | "userId"
  | "workspaceId"
  | "internal"
  | "impersonation"
  | "roles"
  | "sync"
  | "route"
  | "viewport"
  | "connection";

/** Who an impersonation is by and of. Either half may be omitted. */
export interface ImpersonationContext {
  actor?: string;
  subject?: string;
}

/** What the consumer knows. Every field optional; an omitted field renders as "not supplied". */
export interface EnvironmentContext {
  /** `"production"`, `"staging"`, … or any string of your own. */
  environment?: EnvironmentKind | (string & {});
  /** Release/version identifier, e.g. `"web-2026.08.28.4"`. */
  release?: string;
  /** Git SHA. Shown short, copied as given. */
  commit?: string;
  branch?: string;
  /** Preview deployment id. */
  deployment?: string;
  region?: string;
  /** Base URL of the API this build talks to. */
  apiEndpoint?: string;
  /** Build timestamp: ISO string, epoch ms, or a `Date`. */
  builtAt?: string | number | Date;
  userId?: string;
  workspaceId?: string;
  /** Employee / internal-user status. */
  internal?: boolean;
  /** `true`, or the actor and subject. */
  impersonating?: boolean | ImpersonationContext;
  /** Permissions or roles. */
  roles?: readonly string[];
  /** Sync/connection status, e.g. `"connected"`, `"offline"`. */
  syncStatus?: string;
  /** Anything else worth a row. Keys are matched by `redact()` like any other. */
  extra?: Record<string, unknown>;
}

export interface EnvironmentFieldView {
  /** A known field id, or `extra:<key>`. */
  id: string;
  label: string;
  group: EnvironmentGroup;
  /** Display string, already redacted. `""` when the source is `"missing"`. */
  value: string;
  /** `"supplied"` by the consumer, `"detected"` from this browser tab, or `"missing"`. */
  source: "supplied" | "detected" | "missing";
  /** True when `redact()` or the PII pass changed the value. Shown, never silent. */
  masked: boolean;
  /** Rendered in the danger colour: impersonation, and production itself. */
  alarming?: boolean;
}

export interface EnvironmentSnapshot {
  revision: number;
  at: number;
  /** `"unknown"` unless the consumer supplied one. Never inferred. */
  kind: EnvironmentKind | (string & {});
  severity: EnvironmentSeverity;
  impersonating: boolean;
  /** False when no field the `fields` allowlist keeps was supplied. */
  supplied: boolean;
  /** How many field values this extension changed on the way to the screen. */
  maskedCount: number;
  fields: readonly EnvironmentFieldView[];
}

export interface FieldSpec {
  id: EnvironmentFieldId;
  label: string;
  group: EnvironmentGroup;
  /**
   * This field may hold a relative URL, which `redact()` does not recognise, so it also gets a
   * `redactUrl()` pass.
   */
  url?: true;
}

/** In panel order. */
export const FIELD_SPECS: readonly FieldSpec[] = [
  { id: "environment", label: "Environment", group: "build" },
  { id: "release", label: "Release", group: "build" },
  { id: "commit", label: "Commit", group: "build" },
  { id: "branch", label: "Branch", group: "build" },
  { id: "deployment", label: "Deployment", group: "build" },
  { id: "region", label: "Region", group: "build" },
  { id: "apiEndpoint", label: "API endpoint", group: "build", url: true },
  { id: "builtAt", label: "Built", group: "build" },
  { id: "userId", label: "User", group: "session" },
  { id: "workspaceId", label: "Workspace", group: "session" },
  { id: "internal", label: "Internal", group: "session" },
  { id: "impersonation", label: "Impersonation", group: "session" },
  { id: "roles", label: "Roles", group: "session" },
  { id: "sync", label: "Sync", group: "session" },
  { id: "route", label: "Route", group: "client", url: true },
  { id: "viewport", label: "Viewport", group: "client" },
  { id: "connection", label: "Connection", group: "client" },
];

export const GROUP_LABELS: Record<EnvironmentGroup, string> = {
  build: "Build",
  session: "Session",
  client: "Client",
};

/**
 * The word the bar chip paints as its value, for a `presentation` callback that paints the same
 * one.
 */
export function kindLabel(snapshot: EnvironmentSnapshot): string {
  return snapshot.supplied && snapshot.kind !== "unknown" ? String(snapshot.kind) : "unknown";
}

/** Folds `"Production"`, `" prod "` and `"PROD"` onto the canonical names. */
export function normaliseKind(kind: string): string {
  const value = kind.trim().toLowerCase();
  switch (value) {
    case "prod":
      return "production";
    case "stage":
      return "staging";
    case "dev":
      return "development";
    default:
      return value;
  }
}

/**
 * Production is `"bad"` to be conspicuous, not because anything is wrong. Impersonation outranks
 * everything else.
 */
export function severityForKind(kind: string, impersonating: boolean): EnvironmentSeverity {
  if (impersonating) return "bad";
  switch (normaliseKind(kind)) {
    case "production":
      return "bad";
    case "staging":
    case "preview":
      return "warn";
    case "local":
    case "development":
    case "test":
      return "ok";
    default:
      return "unknown";
  }
}
