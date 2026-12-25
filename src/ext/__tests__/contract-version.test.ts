/**
 * Extensions can't import a value from core, so each keeps its own copy of the number, and a missed
 * bump is silent (ADR-003). `/ext/diagnostics` and `/ext/theme-editor` assert it in their own
 * suites.
 *
 * The roster comes from the filesystem and from `package.json#exports`, not from a list. It lives
 * here because `src/core` may not name `ext/`, tests included.
 */
import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION } from "@nejcm/dev-toolbar";
import { a11y } from "../a11y/index";
import { agentBridge } from "../agent/index";
import { commandMenu } from "../command-menu/index";
import { diagnostics } from "../diagnostics/index";
import { TARGET_CONTRACT_VERSION } from "../diagnostics/runtime";
import { environment } from "../environment/index";
import { flags } from "../flags/index";
import { metrics } from "../metrics/index";
import { overlays } from "../overlays/index";
import { themeEditor } from "../theme-editor/index";
import { extensionRoster } from "../../test-utils/extension-roster";
import type { DevToolbarExtension } from "../../core/contract";

const roster = extensionRoster();

const FACTORIES: Record<string, () => DevToolbarExtension> = {
  a11y: () => a11y(),
  agent: () => agentBridge({ instanceId: "version-probe" }),
  "command-menu": () => commandMenu(),
  diagnostics: () => diagnostics(),
  environment: () => environment(),
  flags: () => flags(),
  metrics: () => metrics(),
  overlays: () => overlays(),
  "theme-editor": () => themeEditor(),
};

describe("every first-party extension declares core's contract version", () => {
  it("covers exactly the extensions that exist on disk", () => {
    // Fails for a `src/ext/foo/` nobody added above.
    expect(Object.keys(FACTORIES).sort()).toEqual(roster.onDisk);
  });

  it("covers exactly the extensions package.json publishes", () => {
    // A directory missing from `exports` is unpublishable (docs/architecture.md §7), and an export
    // without a directory is broken.
    expect(Object.keys(FACTORIES).sort()).toEqual(roster.published);
  });

  it.each(Object.entries(FACTORIES))("%s", (name, build) => {
    const extension = build();
    expect(extension.contractVersion, `${name} declares a stale contractVersion`).toBe(
      CONTRACT_VERSION,
    );
  });

  it("keeps the one non-factory copy in step too", () => {
    // Printed into every outbound bug report.
    expect(TARGET_CONTRACT_VERSION).toBe(CONTRACT_VERSION);
  });
});
