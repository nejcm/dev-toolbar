import { expect, test } from "./fixtures";
import type { Page } from "@playwright/test";
import type { Toolbar } from "./fixtures";

// Recipe: .claude/skills/verify-dev-toolbar/features/presentation.md

/**
 * Covers only what jsdom measures as zero or can't answer: real width changes, where the collapse
 * settles, and `role="img"` in a browser's accessibility tree.
 */

/** Exact match: `"Bar icons: icon"` is a prefix of `"Bar icons: icon-value"`. */
async function setMode(page: Page, mode: "default" | "icon-value" | "icon") {
  const toggle = page.getByTestId("toggle-bar-icons");
  const reads = async () => (await toggle.textContent())?.trim() === `Bar icons: ${mode}`;
  for (let click = 0; click < 3; click += 1) {
    if (await reads()) return;
    await toggle.click();
  }
  await expect(toggle).toHaveText(`Bar icons: ${mode}`);
}

/** A preset flip remounts five extensions, and their widths arrive as a stream of deliveries. */
async function settledBar(toolbar: Toolbar): Promise<string[]> {
  let previous = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify((await toolbar.read()).shell.bar.map((item) => item.id));
      const stable = now === previous && now !== "";
      previous = now;
      return stable;
    })
    .toBe(true);
  return (await toolbar.read()).shell.bar.map((item) => item.id);
}

/** In the bar or in the `⋮`. */
async function reachable(toolbar: Toolbar): Promise<string[]> {
  const before = await toolbar.read();
  if (!before.shell.overflow.present) return before.shell.bar.map((item) => item.id).sort();
  // `overflow.items` is only published while the menu is open.
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(true);
  const open = await toolbar.read();
  await toolbar.page.keyboard.press("Escape");
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(false);
  return [...open.shell.bar.map((item) => item.id), ...open.shell.overflow.items].sort();
}

interface A11yState {
  axeVersion: string | null;
}

/** The ids the playground hands a preset. `agent` takes only an icon, so it has its own case. */
const PRESENTED = ["metrics", "flags", "a11y"] as const;

/**
 * Fits the whole roster in the bar in every mode, so nothing reads as a menu row. Measured: 2200
 * seats `a11y`; 2600 leaves room to grow.
 */
const ALL_IN_BAR = { width: 2600, height: 800 };

interface TriggerFacts {
  label: string | null;
  /** Everything painted outside a `[data-dtb-kind="glyph"]`. */
  textOutsideGlyph: string;
  width: number;
}

/**
 * Per trigger, not per extension: `/ext/metrics` paints one control per metric. Glyphs are removed
 * first, so a text glyph such as `◈` doesn't count as text.
 */
async function triggerFacts(
  page: Page,
  ids: readonly string[],
): Promise<Map<string, TriggerFacts[]>> {
  const out = new Map<string, TriggerFacts[]>();
  for (const id of ids) {
    const facts = await page
      .locator(`[data-dtb-part="bar"] [data-dtb-part="item"][data-dtb-ext-id="${id}"] [data-dtb-part="trigger"]`)
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const clone = node.cloneNode(true) as HTMLElement;
          clone.querySelectorAll('[data-dtb-kind="glyph"]').forEach((glyph) => glyph.remove());
          return {
            label: node.getAttribute("aria-label"),
            textOutsideGlyph: (clone.textContent ?? "").trim(),
            width: node.getBoundingClientRect().width,
          };
        }),
      );
    out.set(id, facts);
  }
  return out;
}

/**
 * Excluded from the pulse: the playground builds these two at module scope, so they'd report even
 * for a dead `metrics()`.
 */
const MODULE_SCOPE_COLLECTORS = ["react-profiler", "web-vitals"];
async function liveMetrics(toolbar: Toolbar): Promise<string[]> {
  const data = await toolbar.ext<{
    metrics?: { id: string; value: number | null }[];
  }>("metrics");
  return (data?.metrics ?? [])
    .filter((metric) => metric.value !== null && !MODULE_SCOPE_COLLECTORS.includes(metric.id))
    .map((metric) => metric.id)
    .sort();
}

test("flipping the preset at runtime settles on a stable set, with nothing lost and nothing dead", async ({
  toolbar,
  page,
}) => {
  // The ResizeObserver loop error is an `ErrorEvent` with no `Error` object, so the listener goes
  // in before the flip.
  await page.evaluate(() => {
    (window as any).__dtbErrors = [];
    addEventListener("error", (e) => (window as any).__dtbErrors.push(e.message));
  });

  // `presentation` is a factory option, and core never restarts a running id, so `<App>` keys
  // `<DevToolbar>` on the mode. Without the key, chips would render a store nothing drives.
  const rebuilt: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("was rebuilt")) rebuilt.push(message.text());
  });

  const before = await settledBar(toolbar);
  const rosterBefore = await reachable(toolbar);

  // Read back after the flip: a dead runtime reports neither.
  await expect
    .poll(() => toolbar.ext<A11yState>("a11y").then((a) => a?.axeVersion))
    .toMatch(/^\d+\.\d+\.\d+/);
  await expect.poll(() => liveMetrics(toolbar)).not.toEqual([]);

  await setMode(page, "icon");
  const after = await settledBar(toolbar);

  expect(rebuilt, "core warned that an extension was rebuilt after it started").toEqual([]);

  // The remount restarts every collector, so values take a moment to come back.
  await expect.poll(() => liveMetrics(toolbar), { timeout: 15_000 }).not.toEqual([]);
  await expect
    .poll(() => toolbar.ext<A11yState>("a11y").then((a) => a?.axeVersion), {
      timeout: 15_000,
    })
    .toMatch(/^\d+\.\d+\.\d+/);

  // Which set it settles on is not pinned: the cycle guard may hold an item that would now fit.
  expect(after).toEqual(await settledBar(toolbar));
  expect(await page.evaluate(() => (window as any).__dtbErrors)).toEqual([]);

  // Whichever side of the collapse line each id landed on.
  expect(await reachable(toolbar)).toEqual(rosterBefore);
  expect(rosterBefore).toEqual(expect.arrayContaining(["metrics", "flags", "a11y"]));
  expect(before.length).toBeGreaterThan(0);

  await setMode(page, "default");
  await settledBar(toolbar);
  expect(await reachable(toolbar)).toEqual(rosterBefore);
});

test("an icon preset paints the playground's own <svg> and keeps every control named", async ({
  toolbar,
  page,
}) => {
  await setMode(page, "icon-value");
  await settledBar(toolbar);

  // `Glyph` clamps its direct child, so an <svg> with a viewBox is scaled
  // into the bar rather than setting its height.
  const glyphs = page.locator('[data-dtb-part="bar"] [data-dtb-kind="glyph"] > svg');
  await expect.poll(() => glyphs.count()).toBeGreaterThan(0);
  const sizes = await glyphs.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect();
      return { width: Math.round(box.width), height: Math.round(box.height) };
    }),
  );
  // 1.15em of an 11px bar, the same for every icon: the clamp, not the asset.
  for (const size of sizes) {
    expect(size.width, "clamped to --dtb-glyph-size").toBeLessThanOrEqual(20);
    expect(size.width).toBeGreaterThan(0);
    expect(size.height).toBe(size.width);
  }

  // `◈` is a text node, so the kit clamp's `> *` doesn't match it.
  const promoted = page.locator('[data-dtb-part="bar"] [data-dtb-kind="glyph"]');
  await expect
    .poll(() => promoted.evaluateAll((nodes) => nodes.some((node) => node.textContent === "◈")))
    .toBe(true);

  await setMode(page, "icon");
  await settledBar(toolbar);
  const named = await page
    .locator('[data-dtb-part="bar"] [data-dtb-part="trigger"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        label: node.getAttribute("aria-label"),
        text: node.textContent?.trim() ?? "",
      })),
    );
  expect(named.length).toBeGreaterThan(0);
  for (const control of named) {
    expect(
      (control.label ?? "").trim().length > 0 || control.text.length > 0,
      `a bar control with neither an aria-label nor text: ${JSON.stringify(control)}`,
    ).toBe(true);
  }

  // An `icon` control paints only a glyph, so its name can only be the `aria-label`. Wide enough
  // that none sits in the `⋮`, where the preset paints full text.
  await page.setViewportSize(ALL_IN_BAR);
  await settledBar(toolbar);
  const iconOnly = await triggerFacts(page, PRESENTED);
  for (const id of PRESENTED) {
    const controls = iconOnly.get(id) ?? [];
    expect(controls.length, `no ${id} trigger in the bar`).toBeGreaterThan(0);
    for (const control of controls) {
      expect(
        (control.label ?? "").trim(),
        `an icon-only ${id} control with no accessible name`,
      ).not.toBe("");
      expect(
        control.textOutsideGlyph,
        `${id} still paints text under the "icon" preset: ${JSON.stringify(control)}`,
      ).toBe("");
    }
  }
});

/**
 * The only control whose role the option changes: a bare `<span aria-label>` names nothing, so with
 * an icon the chip becomes `role="img"` (ADR-004).
 */
test("an icon gives /ext/agent a role, and no icon leaves it without one", async ({
  toolbar,
  page,
}) => {
  // Agent has the lowest priority, so only a bar that fits the whole roster proves the chip is in
  // the bar.
  await page.setViewportSize(ALL_IN_BAR);

  /** Genuinely pixels: a role is an attribute on an element this app's icon created. */
  const roleImg = page.locator('[data-dtb-part="bar"] [role="img"]');

  await setMode(page, "default");
  expect(await settledBar(toolbar), "agent is not in the bar to be read").toContain("agent");
  await expect(roleImg, "a role-less chip must not gain a role").toHaveCount(0);

  await setMode(page, "icon");
  expect(await settledBar(toolbar), "agent is not in the bar to be read").toContain("agent");
  // Agent is the only control in the package that takes this role.
  await expect(roleImg).toHaveCount(1);
  const chip = await roleImg.evaluate((node) => ({
    label: node.getAttribute("aria-label"),
    extId: node.closest("[data-dtb-ext-id]")?.getAttribute("data-dtb-ext-id") ?? null,
    part: node.getAttribute("data-dtb-part"),
    // A preset changes text, not state.
    agentMode: node.getAttribute("data-dtb-agent-mode"),
    glyphs: node.querySelectorAll('[data-dtb-kind="glyph"] > svg').length,
    textOutsideGlyph: (() => {
      const clone = node.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('[data-dtb-kind="glyph"]').forEach((glyph) => glyph.remove());
      return (clone.textContent ?? "").trim();
    })(),
  }));
  expect(chip.extId, `the role landed on ${JSON.stringify(chip)}`).toBe("agent");
  expect(chip.part).toBe("trigger");
  expect(chip.agentMode).toBe("run-enabled");
  // An `aria-label` on a role-less span is ignored.
  expect((chip.label ?? "").trim(), "a role=img chip with no accessible name").not.toBe("");
  // The bar drops the word; the `⋮` row keeps it.
  expect(chip.glyphs).toBe(1);
  expect(chip.textOutsideGlyph).toBe("");

  await setMode(page, "default");
  await settledBar(toolbar);
  await expect(roleImg).toHaveCount(0);
});

test("an icon preset narrows the very controls it reaches", async ({ toolbar, page }) => {
  // A relative comparison, never a pixel count, so it survives a font or density change.
  await page.setViewportSize(ALL_IN_BAR);

  const widthsFor = async (mode: "default" | "icon") => {
    await setMode(page, mode);
    const bar = await settledBar(toolbar);
    for (const id of PRESENTED) expect(bar, `${id} collapsed in ${mode}`).toContain(id);
    const facts = await triggerFacts(page, PRESENTED);
    return new Map(
      PRESENTED.map((id) => [
        id,
        (facts.get(id) ?? []).reduce((sum, control) => sum + control.width, 0),
      ]),
    );
  };

  const wide = await widthsFor("default");
  const narrow = await widthsFor("icon");
  for (const id of PRESENTED) {
    const before = wide.get(id) ?? 0;
    const after = narrow.get(id) ?? 0;
    expect(before, `${id} measured as nothing under "default"`).toBeGreaterThan(0);
    expect(after, `${id}: "icon" ${after}px vs "default" ${before}px`).toBeLessThan(before);
  }

  await setMode(page, "default");
  await settledBar(toolbar);
});

test("icons buy bar room once an honest reading clears the cycle history", async ({
  toolbar,
  page,
}) => {
  // An honest reading forgets held decisions. Without it this would measure the latch, not the
  // icons.
  const measure = async (mode: "default" | "icon") => {
    await setMode(page, mode);
    await settledBar(toolbar);
    await page.setViewportSize({ width: 900, height: 800 });
    await settledBar(toolbar);
    await page.setViewportSize({ width: 901, height: 800 });
    return settledBar(toolbar);
  };

  const wide = await measure("default");
  const narrow = await measure("icon");
  expect(narrow.length, `icon: ${narrow.join()} vs default: ${wide.join()}`).toBeGreaterThanOrEqual(
    wide.length,
  );
  expect(narrow).toEqual(expect.arrayContaining(wide));
});
