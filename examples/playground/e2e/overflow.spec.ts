import { expect, test } from "./fixtures";
import type { Toolbar } from "./fixtures";
import type { Page, TestInfo } from "@playwright/test";

// Recipe: .claude/skills/verify-dev-toolbar/features/overflow.md

const barIds = (toolbar: Toolbar) => toolbar.read().then((s) => s.shell.bar.map((b) => b.id));

test("collapses in priority order as the window narrows", async ({ toolbar, page }) => {
  // 700px seats the top four priorities with about 200px of slack: Linux's monospace fallback is
  // wider than macOS's. The assertion is on order, so a new extension in the middle does not break
  // it.
  await page.setViewportSize({ width: 700, height: 800 });
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(true);
  // Only the ends of the priority scale: the exact bar moves whenever the playground gains a chip.
  await expect
    .poll(() => toolbar.read().then((s) => s.shell.bar.map((b) => b.id)))
    .toEqual(expect.arrayContaining(["environment", "cmds", "command-menu", "user"]));
  const narrow = await toolbar.read();
  const inBar = new Set(narrow.shell.bar.map((b) => b.id));
  for (const id of ["agent", "boom", "diagnostics", "hydr", "a11y", "metrics"]) {
    expect(inBar.has(id), `${id} collapsed`).toBe(false);
  }
  // `overflow.items` is only published while the menu is open.
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(true);
  const items = (await toolbar.read()).shell.overflow.items;
  // Bar order is ascending `order`, not priority; `agent` keeps the default `order: 90`.
  expect(items.at(-1)).toBe("agent");
  for (const id of ["boom", "diagnostics", "hydr", "a11y", "metrics"]) expect(items).toContain(id);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect
    .poll(() => toolbar.read().then((s) => s.shell.bar.length))
    .toBeGreaterThan(narrow.shell.bar.length);
});

test("the ⋮ menu lists exactly what collapsed and closes on Escape", async ({ toolbar, page }) => {
  await expect.poll(() => barIds(toolbar)).toContain("flags");
  await page.setViewportSize({ width: 520, height: 800 });
  await toolbar.settled();
  await expect.poll(() => barIds(toolbar)).not.toContain("flags");
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(true);
  const s = await toolbar.read();
  expect(s.shell.overflow.items).toContain("overlays");
  expect(s.shell.overflow.items.some((id) => s.shell.bar.some((b) => b.id === id))).toBe(false);
  await expect(page.locator('[data-dtb-part="overflow-menu-item"]')).toHaveCount(
    s.shell.overflow.items.length,
  );

  await page.keyboard.press("Escape");
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(false);
  await expect(toolbar.overflowButton).toBeFocused();
});

test("menu rows never paint over each other, so a collapsed extension can be reached", async ({
  toolbar,
  page,
}) => {
  // Regression: rows once kept the default `flex-shrink`, so a long list squashed every row to
  // `min-height` and they overlapped.
  await expect.poll(() => barIds(toolbar)).toContain("flags");
  await page.setViewportSize({ width: 520, height: 800 });
  await toolbar.settled();
  await expect.poll(() => barIds(toolbar)).not.toContain("flags");
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.open)).toBe(true);

  const rows = page.locator('[data-dtb-part="overflow-menu-item"]');
  const overlapping = await rows.evaluateAll((els) =>
    els.filter((el) => {
      const inner = el.firstElementChild?.getBoundingClientRect();
      return inner !== undefined && inner.height > el.getBoundingClientRect().height + 1;
    }).length,
  );
  expect(overlapping, "rows whose content is taller than the row").toBe(0);

  await page
    .locator('[data-dtb-part="overflow-menu-item"][data-dtb-ext-id="overlays"] [data-dtb-part="trigger"]')
    .click({ timeout: 3_000 });
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("overlays");
});

test("stepping the viewport never trips a ResizeObserver loop", async ({ toolbar, page }) => {
  // The failure is an `ErrorEvent` with no `Error` object, so only a listener installed before the
  // stress can see it.
  await page.evaluate(() => {
    (window as any).__dtbErrors = [];
    addEventListener("error", (e) => (window as any).__dtbErrors.push(e.message));
  });
  for (const width of [1280, 900, 700, 520, 400, 700, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await toolbar.settled();
  }
  expect(await page.evaluate(() => (window as any).__dtbErrors)).toEqual([]);
});

async function capture(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(name, { path, contentType: "image/png" });
}

test("geometry: crosses the collapse threshold in both directions", async ({ toolbar, page }, info) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await toolbar.goto("/?geometry");
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(false);

  await page.setViewportSize({ width: 299, height: 800 });
  await expect.poll(() => toolbar.read().then((s) => s.shell.bar.map((b) => b.id)))
    .toEqual(["growing", "agent"]);
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.items)).toEqual(["low"]);
  await capture(page, info, "threshold-collapsed");

  await page.setViewportSize({ width: 320, height: 800 });
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(false);
  expect((await toolbar.read()).shell.bar.map((b) => b.id)).toEqual(["growing", "low", "agent"]);
  await capture(page, info, "threshold-expanded");
});

test("geometry: a chip resizes itself without resizing the bar", async ({ toolbar, page }, info) => {
  await page.setViewportSize({ width: 500, height: 800 });
  await toolbar.goto("/?geometry");
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(false);
  const barBefore = await toolbar.bar.boundingBox();
  await page.getByRole("button", { name: "Grow chip", exact: true }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.bar.map((b) => b.id)))
    .toEqual(["growing", "agent"]);
  expect(await toolbar.bar.boundingBox()).toEqual(barBefore);
  await capture(page, info, "self-resized-chip");

  await page.getByRole("button", { name: "Shrink chip", exact: true }).click();
  await expect.poll(async () => (await page.getByRole("button", { name: "Grow chip", exact: true }).boundingBox())?.width).toBe(100);
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The latch rejects a return to a seen decision until the bar changes.
  expect((await toolbar.read()).shell.bar.map((b) => b.id)).toEqual(["growing", "agent"]);
  expect(await toolbar.bar.boundingBox()).toEqual(barBefore);
  await capture(page, info, "self-shrunk-latched");
  await page.setViewportSize({ width: 501, height: 800 });
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(false);
  expect((await toolbar.read()).shell.bar.map((b) => b.id)).toEqual(["growing", "low", "agent"]);
});

async function recordResizes(page: Page) {
  await page.addInitScript(() => {
    (window as any).__dtbResizes = [];
    const NativeResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          (window as any).__dtbResizes.push({
            time: performance.now(),
            entries: entries.map(({ target, contentRect }) => ({
              part: target.getAttribute("data-dtb-part"),
              id: target.getAttribute("data-dtb-ext-id"),
              width: contentRect.width,
            })),
          });
          callback(entries, observer);
        });
      }
    };
  });
}

async function geometry(page: Page) {
  return page.getByRole("toolbar", { name: "Developer toolbar" }).evaluate((bar) => {
    const style = getComputedStyle(bar);
    return {
      box: bar.getBoundingClientRect().toJSON(),
      clientWidth: bar.clientWidth,
      scrollWidth: bar.scrollWidth,
      gap: style.columnGap,
      padding: style.padding,
      overflow: style.overflow,
      items: [...bar.querySelectorAll<HTMLElement>('[data-dtb-part="item"]')].map((item) => ({
        id: item.dataset.dtbExtId,
        box: item.getBoundingClientRect().toJSON(),
      })),
    };
  });
}

async function resizeEntries(page: Page) {
  return page.evaluate(() =>
    (window as any).__dtbResizes.flatMap((delivery: any) => delivery.entries),
  );
}

async function changeSpacing(page: Page, property: string, value: string) {
  return page.locator('[data-dtb-part="root"]').evaluate(
    async (root, { property, value }) => {
      (window as any).__dtbResizes = [];
      const start = performance.now();
      root.style.setProperty(property, value);
      let frames = 0;
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames++;
          if (performance.now() - start >= 1_000) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return {
        frames,
        elapsedMs: performance.now() - start,
        callbacks: (window as any).__dtbResizes,
      };
    },
    { property, value },
  );
}

/**
 * A gap-only change resizes no box of the bar's own. In the split roster the lone end item narrows
 * with the gap and delivers an `item` callback; three hosts sharing one region deliver nothing, and
 * only the observed region moves.
 */
const ROSTERS = {
  split: {
    path: "/?geometry",
    itemDeliveries: true,
    40: { bar: ["growing", "agent"], overflow: ["low"] },
    140: { bar: ["growing"], overflow: ["low", "agent"] },
  },
  "all-start": {
    path: "/?geometry&roster=all-start",
    // At gap 140 the region goes 280 → 160px while the hosts stay 100/80/80 and overrun the 320px
    // bar.
    itemDeliveries: false,
    40: { bar: ["growing"], overflow: ["low", "agent"] },
    140: { bar: [], overflow: ["growing", "low", "agent"] },
  },
} as const;

for (const [name, roster] of Object.entries(ROSTERS)) {
  for (const gap of [40, 140] as const) {
    test(`geometry: a ${gap}px gap-only override reaches the collapse decision (${name} roster)`, async ({
      toolbar,
      page,
    }, info) => {
      await recordResizes(page);
      await page.setViewportSize({ width: 320, height: 800 });
      await toolbar.goto(roster.path);
      await expect
        .poll(() => resizeEntries(page))
        .toEqual(expect.arrayContaining([expect.objectContaining({ part: "bar", width: 300 })]));
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      const before = { shell: (await toolbar.read()).shell, geometry: await geometry(page) };
      expect(before.shell.bar.map((item) => item.id)).toEqual(["growing", "low", "agent"]);
      expect(before.shell.overflow.present).toBe(false);
      expect(before.geometry.gap).toBe("10px");
      await capture(page, info, `gap-before-${name}`);

      const observation = await changeSpacing(page, "--dtb-item-gap", `${gap}px`);
      expect(observation.frames).toBeGreaterThan(2);
      const entries = await resizeEntries(page);
      const parts = (part: string) => entries.filter((entry: any) => entry.part === part);
      expect(parts("bar"), "the bar's own box never resizes").toEqual([]);
      expect(parts("region").length, "region deliveries").toBeGreaterThan(0);
      expect(parts("item").length > 0, "item deliveries").toBe(roster.itemDeliveries);
      const after = { shell: (await toolbar.read()).shell, geometry: await geometry(page) };
      expect(after.geometry.box).toEqual(before.geometry.box);
      expect(after.geometry.padding).toBe(before.geometry.padding);
      expect(after.geometry.gap).toBe(`${gap}px`);
      // The decision moved without a bar resize.
      expect(after.shell.bar.map((item) => item.id)).toEqual(roster[gap].bar);
      expect(after.shell.overflow.present).toBe(true);
      // `low` used to be clipped here with no `⋮` to reach it.
      expect(after.geometry.overflow).toBe("hidden");
      expect(after.geometry.scrollWidth).toBe(after.geometry.clientWidth);
      for (const item of after.geometry.items) {
        expect(item.box.right, `${item.id} within the bar`).toBeLessThanOrEqual(
          after.geometry.box.right,
        );
      }
      await capture(page, info, `gap-only-collapsed-${name}`);
      await toolbar.overflowButton.click();
      await expect
        .poll(() => toolbar.read().then((s) => s.shell.overflow.items))
        .toEqual(roster[gap].overflow);
      await toolbar.overflowButton.click();
      await info.attach(`gap-observation-${name}`, {
        body: JSON.stringify({ before, observation, after }, null, 2),
        contentType: "application/json",
      });
    });
  }
}

/**
 * A known limit: lowering the gap from an already-collapsed state resizes nothing, so no observer
 * fires and the bar stays over-collapsed until the next commit. Don't change `--dtb-padding-x`
 * here: padding reaches the bar's observer and would hide the effect.
 */
test("geometry: a gap-only decrease leaves the bar over-collapsed until the next commit", async ({
  toolbar,
  page,
}, info) => {
  await recordResizes(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await toolbar.goto(ROSTERS["all-start"].path);
  await changeSpacing(page, "--dtb-item-gap", "40px");
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(true);
  const collapsed = (await toolbar.read()).shell;
  expect(collapsed.bar.map((item) => item.id)).toEqual(["growing"]);

  const observation = await changeSpacing(page, "--dtb-item-gap", "0px");
  expect(observation.frames).toBeGreaterThan(2);
  expect(await resizeEntries(page), "a gap decrease resizes no observed box").toEqual([]);

  const after = { shell: (await toolbar.read()).shell, geometry: await geometry(page) };
  // At gap 0 all three fit.
  expect(after.shell.bar.map((item) => item.id)).toEqual(["growing"]);
  expect(after.shell.overflow.present).toBe(true);
  expect(after.geometry.gap).toBe("0px");
  // Nothing is clipped, and the `⋮` reaches the rest.
  expect(after.geometry.scrollWidth).toBe(after.geometry.clientWidth);
  for (const item of after.geometry.items) {
    expect(item.box.right, `${item.id} within the bar`).toBeLessThanOrEqual(
      after.geometry.box.right,
    );
  }
  await expect(toolbar.overflowButton).toBeVisible();
  await capture(page, info, "gap-decrease-over-collapsed");

  // Opening the `⋮` is a commit, so it also brings the collapsed chips back, and the menu closes
  // itself.
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.present)).toBe(false);
  expect((await toolbar.read()).shell.bar.map((item) => item.id)).toEqual([
    "growing",
    "low",
    "agent",
  ]);
  await capture(page, info, "gap-decrease-repaired-by-commit");
  await info.attach("gap-decrease-observation", {
    body: JSON.stringify({ collapsed, observation, after }, null, 2),
    contentType: "application/json",
  });
});

test("geometry: padding alone delivers a bar resize and updates collapse", async ({
  toolbar,
  page,
}, info) => {
  await recordResizes(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await toolbar.goto("/?geometry");
  await expect
    .poll(() => resizeEntries(page))
    .toEqual(expect.arrayContaining([expect.objectContaining({ part: "bar", width: 300 })]));
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  const before = { shell: (await toolbar.read()).shell, geometry: await geometry(page) };
  expect(before.shell.bar.map((item) => item.id)).toEqual(["growing", "low", "agent"]);
  expect(before.shell.overflow.present).toBe(false);
  await capture(page, info, "padding-before");

  const observation = await changeSpacing(page, "--dtb-padding-x", "30px");
  expect(observation.frames).toBeGreaterThan(2);
  expect(await resizeEntries(page)).toEqual(
    expect.arrayContaining([expect.objectContaining({ part: "bar", width: 260 })]),
  );
  const after = { shell: (await toolbar.read()).shell, geometry: await geometry(page) };
  expect(after.shell.bar.map((item) => item.id)).toEqual(["growing", "agent"]);
  expect(after.shell.overflow.present).toBe(true);
  expect(after.geometry.box).toEqual(before.geometry.box);
  expect(after.geometry.gap).toBe(before.geometry.gap);
  expect(after.geometry.padding).toBe("0px 30px");
  expect(after.geometry.scrollWidth).toBe(after.geometry.clientWidth);
  await capture(page, info, "padding-only-collapsed");
  await toolbar.overflowButton.click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.overflow.items)).toEqual(["low"]);
  await info.attach("padding-observation", {
    body: JSON.stringify({ before, observation, after }, null, 2),
    contentType: "application/json",
  });
});
