import { type RedactOptions, UNREADABLE, redactProse } from "./redact";

/** A thrown value, described. `name` is absent for a non-`Error` throw. */
export interface ErrorDescription {
  name?: string;
  message: string;
}

type PropertyRead = { ok: true; value: unknown } | { ok: false };

/** Read once: a hostile getter must not throw out. */
function readProperty(source: object, key: "name" | "message"): PropertyRead {
  try {
    return { ok: true, value: (source as Record<string, unknown>)[key] };
  } catch {
    return { ok: false };
  }
}

function stringify(value: unknown): string {
  try {
    return String(value);
  } catch {
    return UNREADABLE;
  }
}

/** Never the object's own `toString`, which the thrower controls. */
function tagOf(value: object): string {
  try {
    return Object.prototype.toString.call(value);
  } catch {
    return UNREADABLE;
  }
}

function withName(name: string | undefined, message: string): ErrorDescription {
  return name === undefined ? { message } : { name, message };
}

/**
 * The unmasked `{ name, message }`, for the developer's own console. Anything that leaves the page
 * goes through `describeError()`.
 *
 * Duck-typed: `instanceof Error` is false across realms and throws for a revoked Proxy.
 */
export function describeErrorUnmasked(error: unknown): ErrorDescription {
  if (error === null || (typeof error !== "object" && typeof error !== "function")) {
    return { message: stringify(error) };
  }
  const message = readProperty(error, "message");
  const name = readProperty(error, "name");
  const label = !name.ok
    ? UNREADABLE
    : typeof name.value === "string" && name.value.length > 0
      ? name.value
      : undefined;
  if (!message.ok) return withName(name.ok ? label : undefined, UNREADABLE);
  if (typeof message.value === "string") return withName(label, message.value);
  return withName(label, tagOf(error));
}

/**
 * A thrown value as a masked `{ name, message }`. Never throws.
 *
 * The two are masked separately: a joined sentence would hide a credential URL from the anchored
 * match. `name` is writable, so it is masked too.
 */
export function describeError(error: unknown, options?: RedactOptions): ErrorDescription {
  const raw = describeErrorUnmasked(error);
  return withName(
    raw.name === undefined ? undefined : redactProse(raw.name, options),
    redactProse(raw.message, options),
  );
}

/** `describeError()` as one line, `"TypeError: boom"`. Masked before joining. */
export function formatError(error: unknown, options?: RedactOptions): string {
  const { name, message } = describeError(error, options);
  if (name === undefined) return message;
  if (message.length === 0) return name;
  return `${name}: ${message}`;
}
