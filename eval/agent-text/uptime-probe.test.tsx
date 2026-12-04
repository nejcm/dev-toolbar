import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithToolbar } from "@nejcm/dev-toolbar/testing";
import * as mod from "../ext/uptime/index";

const factory = (mod as Record<string, unknown>)["uptime"] as (options?: {
  now?: () => number;
}) => { id: string; label: string; diagnostics?: () => unknown; commands?: unknown };

let clock = 1_000_000;
const now = () => clock;

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => {
  vi.useRealTimers();
});

const tick = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("uptime probe", () => {
  it("exports a factory with the specified id and label", () => {
    expect(typeof factory).toBe("function");
    const ext = factory({ now });
    expect(ext.id).toBe("uptime");
    expect(ext.label).toBe("Uptime");
  });

  it("reports diagnostics as { startedAt, uptimeMs }", () => {
    const ext = factory({ now });
    clock += 4_200;
    expect(ext.diagnostics?.()).toEqual({ startedAt: 1_000_000, uptimeMs: 4_200 });
  });

  it("formats the bar item as m:ss and keeps it updating", async () => {
    const ext = factory({ now });
    const { toolbar: handle, unmount } = renderWithToolbar(null, { extensions: [ext as never] });
    await tick(0);
    expect(handle.item("uptime")?.textContent).toContain("0:00");
    clock += 65_000;
    await tick(1_100);
    expect(handle.item("uptime")?.textContent).toContain("1:05");
    clock += (62 * 60 + 3) * 1000 - 65_000;
    await tick(1_100);
    expect(handle.item("uptime")?.textContent).toContain("62:03");
    unmount();
  });

  it("resets through the uptime.reset command", async () => {
    const ext = factory({ now });
    const { toolbar: handle, unmount } = renderWithToolbar(null, { extensions: [ext as never] });
    clock += 90_000;
    await tick(1_100);
    expect(handle.item("uptime")?.textContent).toContain("1:30");
    const reset = handle.context().commands.find((c) => c.id === "uptime.reset");
    expect(reset?.label).toBe("Reset uptime");
    await handle.runCommand("uptime.reset");
    await tick(1_100);
    expect(ext.diagnostics?.()).toMatchObject({ uptimeMs: 0 });
    expect(handle.item("uptime")?.textContent).toContain("0:00");
    unmount();
  });
});
