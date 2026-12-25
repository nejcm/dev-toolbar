/**
 * The playground's middleware is loaded by `vite.config.ts` and can't import this package, so it
 * restates `AGENT_PROTOCOL_VERSION`. Drift would only surface as a `400 protocol-mismatch` in a
 * browser.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_PROTOCOL_VERSION } from "../types";

const PLUGIN = resolve(process.cwd(), "examples/playground/plugins/devToolbarAgent.ts");

describe("the playground middleware's copy of the agent protocol version", () => {
  it("equals the one the bridge reports", () => {
    const source = readFileSync(PLUGIN, "utf8");
    const match = /^const PROTOCOL_VERSION = (\d+);$/m.exec(source);

    // A renamed constant must fail here too, not quietly stop the check.
    expect(match, `no \`const PROTOCOL_VERSION = <n>;\` found in ${PLUGIN}`).not.toBeNull();
    expect(Number(match?.[1])).toBe(AGENT_PROTOCOL_VERSION);
  });
});
