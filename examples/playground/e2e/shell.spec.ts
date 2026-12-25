import { expect, test } from "./fixtures";

// Recipe: .claude/skills/verify-dev-toolbar/features/shell.md

test("mounts with the bridge, the full roster and an accessible bar", async ({ toolbar }) => {
  const s = await toolbar.read();
  expect(s.instanceId).toBe("playground");
  expect(s.allowRun).toBe(true);
  expect(s.shell.mounted).toBe(true);
  // `shell.bar` depends on the viewport, so assert on ids, never on a count.
  const ids = s.diagnostics.map((d) => d.id);
  for (const id of ["agent", "flags", "environment", "command-menu", "overlays", "metrics"]) {
    expect(ids, `roster carries ${id}`).toContain(id);
  }
  expect(s.diagnostics.filter((d) => d.status === "failed")).toEqual([]);
  await expect(toolbar.bar).toBeVisible();
});

test("opens one panel at a time and persists the active one", async ({ toolbar, page }) => {
  await page.getByRole("button", { name: "Flags" }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("flags");
  let s = await toolbar.read();
  expect(s.shell.bar.find((b) => b.id === "flags")?.panelOpen).toBe(true);
  expect((await toolbar.storage()).activePanel).toBe('"flags"');

  // The environment chip is named by its text, so reach it by its stable handle.
  await toolbar.trigger("environment").click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("environment");
  s = await toolbar.read();
  expect(s.shell.bar.filter((b) => b.panelOpen).map((b) => b.id)).toEqual(["environment"]);
});

test("closes a panel with its button and with Escape", async ({ toolbar, page }) => {
  await page.getByRole("button", { name: "Flags" }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("flags");

  await page.getByRole("button", { name: "Close Flags panel" }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBeNull();

  await page.getByRole("button", { name: "Flags" }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("flags");
  await page.getByRole("button", { name: "Close Flags panel" }).focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBeNull();
});

test("the height variable and the inset follow the panel", async ({ toolbar, page }) => {
  const before = await toolbar.read();
  expect(before.shell.heightVariable.name).toBe("--dev-toolbar-height-playground");
  const restHeight = parseFloat(before.shell.heightVariable.value ?? "0");
  expect(restHeight).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Flags" }).click();
  await expect
    .poll(() => toolbar.read().then((s) => parseFloat(s.shell.heightVariable.value ?? "0")))
    .toBeGreaterThan(restHeight);

  const after = await toolbar.read();
  const insetBottom = await page
    .getByTestId("inset")
    .evaluate((el) => getComputedStyle(el).paddingBottom);
  expect(insetBottom).toBe(after.shell.heightVariable.value);
});

test("a lone instance publishes the unsuffixed height variable too", async ({ toolbar, page }) => {
  // The unsuffixed name, not the instance's: under `<StrictMode>` a double-counted registration
  // would leave it unset.
  const unsuffixed = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--dev-toolbar-height").trim(),
    );
  const at = async () => (await toolbar.read()).shell.heightVariable.value;
  const atPx = () => toolbar.read().then((s) => parseFloat(s.shell.heightVariable.value ?? "0"));
  const restHeight = await atPx();
  expect(restHeight).toBeGreaterThan(0);
  await expect.poll(unsuffixed).toBe((await at()) ?? "");

  // Read before the click, so equality below can't be met by a value that never moved.
  await page.getByRole("button", { name: "Flags" }).click();
  await expect.poll(atPx).toBeGreaterThan(restHeight);
  const expanded = await at();
  expect(parseFloat(expanded ?? "0")).toBeGreaterThan(restHeight);
  await expect.poll(unsuffixed).toBe(expanded ?? "");

  await page.getByTestId("toggle-enabled").click();
  await expect.poll(unsuffixed).toBe("");
  await page.getByTestId("toggle-enabled").click();
  await toolbar.ready();
  await expect.poll(unsuffixed).not.toBe("");
  await expect.poll(unsuffixed).toBe((await at()) ?? "");
});

test("the separator resizes the panel by drag and by key, and the height survives a reload", async ({
  toolbar,
  page,
}) => {
  const height = () => toolbar.read().then((s) => parseFloat(s.shell.heightVariable.value ?? "0"));
  await page.getByRole("button", { name: "Flags" }).click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.activePanel)).toBe("flags");
  const separator = page.getByRole("separator", { name: "Resize developer toolbar panel" });
  const panelBefore = Number(await separator.getAttribute("aria-valuenow"));
  await expect.poll(height).toBeGreaterThan(panelBefore);
  const before = await height();

  const box = (await separator.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 100, { steps: 5 });
  await page.mouse.up();
  await expect.poll(height).toBeCloseTo(before + 100, 0);
  await expect(separator).toHaveAttribute("aria-valuenow", String(panelBefore + 100));
  expect((await toolbar.storage()).panelHeight).toBe(String(panelBefore + 100));

  await separator.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(height).toBeCloseTo(before + 100 - 16, 0);
  await expect.poll(() => toolbar.storage().then((s) => s.panelHeight)).toBe(
    String(panelBefore + 100 - 16),
  );
  const resized = await height();

  await toolbar.goto();
  expect((await toolbar.read()).shell.activePanel).toBe("flags");
  await expect(separator).toHaveAttribute("aria-valuenow", String(panelBefore + 100 - 16));
  await expect.poll(height).toBeCloseTo(resized, 0);
});

test("moves to the top and survives a reload", async ({ toolbar, page }) => {
  await page.getByTestId("toggle-position").click();
  await expect.poll(() => toolbar.read().then((s) => s.shell.position)).toBe("top");
  expect((await toolbar.storage()).position).toBe('"top"');
  await expect(page.getByTestId("inset")).toHaveCSS("padding-bottom", "0px");
  const height = (await toolbar.read()).shell.heightVariable.value;
  expect(parseFloat(height ?? "0")).toBeGreaterThan(0);
  await expect(page.getByTestId("inset")).toHaveCSS("padding-top", height!);

  await toolbar.goto();
  expect((await toolbar.read()).shell.position).toBe("top");
  await expect(page.getByTestId("toggle-position")).toHaveText(/position: top/);
});

test("Mod+Shift+. hides the bar, removes it from the DOM, and the hidden state persists", async ({
  toolbar,
  page,
}) => {
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${await toolbar.mod()}+Shift+.`);
  await expect.poll(() => toolbar.read().then((s) => s.visible)).toBe(false);
  const hidden = await toolbar.read();
  expect(hidden.shell.mounted).toBe(false);
  await expect(page.locator('[data-dtb-part="root"]')).toHaveCount(0);
  expect((await toolbar.storage()).visible).toBe("false");

  await page.goto("/");
  await page.waitForFunction(() => !!(window as any).__DEV_TOOLBAR__?.instances?.playground);
  expect((await toolbar.read()).visible).toBe(false);
  await expect(page.getByTestId("toggle-visible")).toHaveText(/visible: false/);

  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press(`${await toolbar.mod()}+Shift+.`);
  await expect.poll(() => toolbar.read().then((s) => s.shell.mounted)).toBe(true);
});

test("an extension that throws costs one error chip and nothing else", async ({
  toolbar,
  page,
}) => {
  // `boom` is collapsed at 1280×800.
  await toolbar.overflowButton.click();
  const chip = page.locator('[data-dtb-part="error-chip"]');
  await expect(chip).toHaveCount(1);
  await expect(chip.locator("..")).toHaveAttribute("data-dtb-ext-id", "boom");
  const s = await toolbar.read();
  const placed = new Set([...s.shell.bar.map((b) => b.id), ...s.shell.overflow.items]);
  for (const d of s.diagnostics) expect(placed, `${d.id} is still placed`).toContain(d.id);
});

/**
 * Regression: the kit's `Action` reset tied with core's bar rule and won on source order, so a bar
 * trigger measured 8px wider. jsdom resolves neither `var()` nor this cascade.
 */
test("the kit's kind resets cannot reach a bar trigger", async ({ page }) => {
  await page.goto("/");
  // Without the kit sheet every assertion below passes for the wrong reason.
  await expect(page.locator('style[data-dev-toolbar-styles="kit"]')).toHaveCount(1);
  const trigger = page.locator('[data-dev-toolbar] [data-dtb-part="trigger"]').first();
  await expect(trigger).toBeVisible();

  const measure = await trigger.evaluate((el) => {
    const read = () => {
      const cs = getComputedStyle(el);
      return {
        padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
        borderWidth: cs.borderTopWidth,
        fontSize: cs.fontSize,
        width: el.getBoundingClientRect().width,
      };
    };
    const before = read();
    const stamped: Record<string, ReturnType<typeof read>> = {};
    for (const kind of ["action", "tag"]) {
      el.setAttribute("data-dtb-kind", kind);
      stamped[kind] = read();
      el.removeAttribute("data-dtb-kind");
    }
    return { before, stamped };
  });

  expect(measure.stamped["action"]).toEqual(measure.before);
  expect(measure.stamped["tag"]).toEqual(measure.before);
  // Named, so a failure says which reset won.
  expect(measure.before.borderWidth).toBe("0px");
});

/**
 * Unguarded, the kit's `:hover:not(:disabled)` rule outranks core's `[aria-expanded="true"]`, so an
 * open trigger under the cursor would paint the hover background.
 */
test("the kit's action hover cannot repaint an open bar trigger", async ({ page }) => {
  // Drops the 120ms background transition, or both reads would catch the same frame mid-blend and
  // agree.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator('style[data-dev-toolbar-styles="kit"]')).toHaveCount(1);
  const trigger = page
    .locator('[data-dev-toolbar] button[data-dtb-part="trigger"][aria-expanded]')
    .first();
  await expect(trigger).toBeVisible();

  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await trigger.hover();

  const read = await trigger.evaluate((el) => {
    const root = el.closest("[data-dev-toolbar]") as HTMLElement;
    const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();
    const open = getComputedStyle(el).backgroundColor;
    el.setAttribute("data-dtb-kind", "action");
    const stamped = getComputedStyle(el).backgroundColor;
    el.removeAttribute("data-dtb-kind");
    return { open, stamped, hover: token("--dtb-item-hover-bg"), active: token("--dtb-item-active-bg") };
  });

  // Named both ways, so a failure says which rule won. The last line keeps the first two from being
  // a tautology.
  expect(read.open).toBe(read.active);
  expect(read.stamped).toBe(read.active);
  expect(read.hover).not.toBe(read.active);
});
