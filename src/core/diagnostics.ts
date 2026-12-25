import type { DevToolbarExtension, ExtensionDiagnostics } from "./contract";

/**
 * Unlike commands, every present extension appears and a throw is recorded, not only logged: a bug
 * report must tell "had nothing to say" from "blew up".
 */

/**
 * Stops an extension that calls `getDiagnostics()` from inside its own `diagnostics()` recursing
 * forever.
 */
let aggregating = false;

let warnedReentrant = false;

/** Test seam: the reentrancy warning is per process and would leak between cases. */
export function resetDiagnosticsWarnings(): void {
  warnedReentrant = false;
}

/**
 * Name and message stay unjoined so the reader can mask each half. Not `/runtime`'s
 * `describeError()`, because core may not import `/runtime`.
 */
function describe(error: unknown): { name?: string; message: string } {
  try {
    if (error instanceof Error) {
      return { name: String(error.name), message: String(error.message) };
    }
    return { message: String(error) };
  } catch {
    // Getters and string coercion can throw while describing a thrown value.
    return { message: "threw a value that could not be described" };
  }
}

/**
 * A hidden extension is left out entirely: listing it, even as `absent`, would leak that it exists.
 */
export function collectDiagnostics(
  extensions: readonly DevToolbarExtension[],
): ExtensionDiagnostics[] {
  if (aggregating) {
    if (!warnedReentrant) {
      warnedReentrant = true;
      console.error(
        "[dev-toolbar] getDiagnostics() was called from inside a diagnostics() " +
          "enumeration. The nested call returns nothing rather than recursing.",
      );
    }
    return [];
  }
  aggregating = true;
  try {
    const seen = new Set<string>();
    const entries: ExtensionDiagnostics[] = [];
    for (const extension of extensions) {
      if (extension.hidden === true) continue;
      if (seen.has(extension.id)) continue;
      seen.add(extension.id);
      const label = extension.label ?? extension.id;
      if (typeof extension.diagnostics !== "function") {
        entries.push({ id: extension.id, label, status: "absent" });
        continue;
      }
      try {
        entries.push({
          id: extension.id,
          label,
          status: "ok",
          data: extension.diagnostics(),
        });
      } catch (error) {
        const { name, message } = describe(error);
        entries.push({
          id: extension.id,
          label,
          status: "failed",
          error: message,
          ...(name === undefined ? {} : { errorName: name }),
        });
      }
    }
    return entries;
  } finally {
    aggregating = false;
  }
}
