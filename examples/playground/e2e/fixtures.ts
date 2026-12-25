import { test as base, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

/**
 * The shapes the agent bridge publishes, typed loosely on purpose: the suite should not have to
 * move every time an extension publishes one more field.
 */
export interface BarItem {
  id: string;
  align: string | null;
  panelOpen: boolean;
}
export interface Snapshot {
  instanceId: string;
  contractVersion: number;
  visible: boolean;
  allowRun: boolean;
  commands: { id: string; label: string; group?: string; input?: unknown }[];
  shell: {
    mounted: boolean;
    position: string | null;
    density: string | null;
    colorScheme: string | null;
    heightVariable: { name: string; value: string | null };
    bar: BarItem[];
    overflow: { present: boolean; open: boolean; items: string[] };
    settings: { present: boolean; open: boolean };
    activePanel: string | null;
  };
  diagnostics: { id: string; label: string; status: string; data: unknown }[];
}
export type RunResult =
  | { ok: true; result?: unknown }
  | { ok: false; reason: "unknown-command" | "torn-down" }
  | { ok: false; reason: "threw"; error: string; errorName?: string };

export const STORE_PREFIX = "dtb:v1:playground:";

/**
 * Every state assertion goes through here. Selectors are for input and for things that are
 * genuinely pixels.
 */
export class Toolbar {
  constructor(readonly page: Page) {}

  async goto(path = "/") {
    await this.page.goto(path);
    await this.ready();
  }

  async ready() {
    await this.page.waitForFunction(
      () => !!(window as any).__DEV_TOOLBAR__?.instances?.playground,
      undefined,
      { timeout: 10_000 },
    );
    await expect.poll(() => this.read().then((s) => s.shell.mounted)).toBe(true);
  }

  read(): Promise<Snapshot> {
    return this.page.evaluate(() => (window as any).__DEV_TOOLBAR__.instances.playground.read());
  }

  /** `null` when it published nothing. */
  async ext<T = any>(id: string): Promise<T | null> {
    const snapshot = await this.read();
    return (snapshot.diagnostics.find((d) => d.id === id)?.data as T | undefined) ?? null;
  }

  run(id: string, input?: unknown): Promise<RunResult> {
    return this.page.evaluate(
      ([id, input]) => (window as any).__DEV_TOOLBAR__.instances.playground.runCommand(id, input),
      [id, input] as const,
    );
  }

  storage(): Promise<Record<string, string>> {
    return this.page.evaluate((prefix) => {
      const out: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (key.startsWith(prefix)) out[key.slice(prefix.length)] = localStorage.getItem(key)!;
      }
      return out;
    }, STORE_PREFIX);
  }

  /**
   * The `Mod` key as the toolbar resolves it in this page. Press `${await toolbar.mod()}+K`, never
   * a literal.
   */
  async mod(): Promise<"Meta" | "Control"> {
    const apple = await this.page.evaluate(() => {
      const data = (navigator as any).userAgentData?.platform;
      return /mac|iphone|ipad|ipod|darwin/i.test(String(data ?? navigator.platform ?? ""));
    });
    return apple ? "Meta" : "Control";
  }

  get bar() {
    return this.page.getByRole("toolbar", { name: "Developer toolbar" });
  }

  /** In the bar or the overflow menu, wherever it currently is. */
  trigger(extId: string) {
    return this.page.locator(
      `:is([data-dtb-part="item"], [data-dtb-part="overflow-menu-item"])[data-dtb-ext-id="${extId}"] [data-dtb-part="trigger"]`,
    );
  }

  /**
   * Two frames for the ResizeObserver to deliver, then `shell.bar` has to read the same twice
   * running.
   */
  async settled() {
    await this.page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    let last = "";
    await expect
      .poll(async () => {
        const now = JSON.stringify((await this.read()).shell.bar.map((b) => b.id));
        const stable = now === last;
        last = now;
        return stable;
      })
      .toBe(true);
  }

  get settingsButton() {
    return this.page.getByRole("button", { name: "Toolbar settings" });
  }

  /** Only in the document once something has collapsed. */
  get overflowButton() {
    return this.page.getByRole("button", { name: "More developer toolbar items" });
  }
}

export const test = base.extend<{ toolbar: Toolbar }>({
  toolbar: async ({ page }, use) => {
    const toolbar = new Toolbar(page);
    await toolbar.goto();
    await use(toolbar);
  },
});

export { expect };
