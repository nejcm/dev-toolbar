/**
 * One retained request as a `curl` line: method and URL only, with no header, body or cookie.
 * `--globoff`, because the `[redacted]` mask contains glob characters. See docs/ext/metrics.md.
 */
import { redactUrl } from "../../runtime";
import type { RedactOptions } from "../../runtime";
import type { NetworkEntryView } from "./types";

// curl's URL parser rejects these characters outright. Runs last, and leaves `[redacted]` intact.
function encodeUrlControls(url: string): string {
  let encoded = "";
  for (const character of url) {
    const code = character.charCodeAt(0);
    encoded +=
      code <= 0x20 || code === 0x7f
        ? `%${code.toString(16).toUpperCase().padStart(2, "0")}`
        : character;
  }
  return encoded;
}

/** POSIX single-quoting: everything is literal inside `'…'` except `'` itself. */
function shellQuote(value: string): string {
  return `'${value.split("'").join(`'\\''`)}'`;
}

// The URL as the browser would have sent it, or as recorded when it can't be parsed.
function normalise(url: string): string {
  try {
    return new URL(url).href;
  } catch {}
  try {
    const base = (globalThis as { location?: { href?: string } }).location?.href;
    if (typeof base !== "string" || base === "") return url;
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

export interface CurlOptions {
  /** The collector's own `redact` options, so the mask matches the panel's. */
  redact?: RedactOptions;
  /**
   * Resolve and normalise the URL as the browser does. Default `true`; `false` keeps the recorded
   * string, which curl may refuse.
   */
  absolute?: boolean;
}

/**
 * `curl --globoff 'https://api.test/v1/me?token=[redacted]'`, or with `-X` for
 * anything that is not a GET.
 */
export function formatCurl(
  request: Pick<NetworkEntryView, "method" | "url">,
  options: CurlOptions = {},
): string {
  const { absolute: resolve = true } = options;
  // Redacted after the parser, which would percent-encode the mask.
  const url = encodeUrlControls(
    redactUrl(resolve ? normalise(request.url) : request.url, options.redact),
  );
  const method = request.method.toUpperCase();
  const verb = method === "GET" || method === "" ? "" : `-X ${shellQuote(method)} `;
  return `curl --globoff ${verb}${shellQuote(url)}`;
}
