/**
 * Copies: `src/testing` may not value-import core (boundary.test.ts). heightVariable.test.ts
 * asserts they agree.
 */
import { HEIGHT_VARIABLE } from "@nejcm/dev-toolbar";

export const DEFAULT_INSTANCE_ID = "default";

export function instanceHeightVariable(instanceId: string): string {
  return `${HEIGHT_VARIABLE}-${instanceId.replace(/[^A-Za-z0-9_-]+/g, "_")}`;
}
