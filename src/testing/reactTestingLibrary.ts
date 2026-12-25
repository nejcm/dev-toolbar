import type { RenderOptions, RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";

/**
 * RTL is an optional peer, so it is imported dynamically: a static import would break
 * `createMockBus()` for a project without it. The host's own module graph resolves it, so `render`
 * and `cleanup()` share one copy.
 *
 * In Jest `import()` never settles, hence `requireFromHost`.
 */
export interface ReactTestingLibrary {
  act: (callback: () => void | Promise<void>) => void | Promise<void>;
  render: (ui: ReactElement, options?: RenderOptions) => RenderResult;
}

let cached: ReactTestingLibrary | null = null;
let loadError: unknown = null;

/**
 * Settles once the optional import has, either way. Await it only when rendering during module
 * evaluation.
 */
export const testingLibraryReady: Promise<void> = import("@testing-library/react")
  .then((module) => {
    cached ??= module as unknown as ReactTestingLibrary;
  })
  .catch((error: unknown) => {
    loadError = error;
  });

/**
 * Supplies Testing Library explicitly, for a host where the dynamic import can't resolve or a
 * wrapped `render`.
 */
export function setTestingLibrary(module: ReactTestingLibrary): void {
  cached = module;
  loadError = null;
}

/**
 * For Jest. `module.require`, not a bare `require`: esbuild would inject a `__require` shim that is
 * truthy in the ESM build too.
 */
function requireFromHost(): ReactTestingLibrary | null {
  const host: unknown = typeof module === "undefined" ? undefined : (module as unknown);
  if (host === undefined || host === null) return null;
  const load = (host as { require?: (id: string) => unknown }).require;
  if (typeof load !== "function") return null;
  try {
    return load.call(host, "@testing-library/react") as ReactTestingLibrary;
  } catch {
    return null;
  }
}

export function requireTestingLibrary(): ReactTestingLibrary {
  if (cached) return cached;

  const fromHost = requireFromHost();
  if (fromHost) {
    cached = fromHost;
    return cached;
  }

  throw new Error(
    "[dev-toolbar/testing] renderWithToolbar() needs @testing-library/react, " +
      "which is an optional peer dependency of @nejcm/dev-toolbar.\n" +
      "  Install it:  npm install --save-dev @testing-library/react\n" +
      "  Or supply it yourself, using the form your runner supports:\n" +
      "    CommonJS / Jest:  setTestingLibrary(require('@testing-library/react'))\n" +
      "    ESM:              setTestingLibrary(await import('@testing-library/react'))\n" +
      "  Under Jest, put that call in your setupFilesAfterEnv file.\n" +
      "Every other export of @nejcm/dev-toolbar/testing works without it." +
      (loadError instanceof Error ? `\nUnderlying error: ${loadError.message}` : ""),
  );
}
