// Keep this import directly above the docblock: tsup's declaration rollup emits it as this
// interface's JSDoc only while nothing separates the two.
import type { Measurer } from "../core/measurer";

/**
 * jsdom reports every element as 0x0 and has no `ResizeObserver`, so the bar never collapses there.
 * This fakes the layout through core's measurer slot, so your own `offsetWidth` stubs are left
 * alone, plus a `ResizeObserver` that fires on `resize()`.
 *
 * Both are process-wide, so installs stack, and the originals return when the last one is restored.
 */
export interface InstallToolbarLayoutOptions {
  /** Width reported for the bar element. Default `800`. */
  barWidth?: number;
  /** Width reported for any item without an explicit entry. Default `80`. */
  itemWidth?: number;
  /** Per-extension-id item widths. */
  itemWidths?: Record<string, number>;
  /** Width reported for the `⋮` button. Default `28`. */
  overflowButtonWidth?: number;
  /** Width reported for the settings cog. Default `28`. */
  settingsButtonWidth?: number;
  /** Padding on each horizontal side of toolbar parts. Omitted leaves computed styles unchanged. */
  paddingX?: number;
  /** Gap between toolbar items and regions. Omitted leaves computed styles unchanged. */
  gap?: number;
  /** Height reported for the toolbar root, i.e. `--dev-toolbar-height`. Default `30`. */
  rootHeight?: number;
}

export interface ToolbarLayoutObserver {
  /** Returns a snapshot of this observer's current targets, empty after disconnect. */
  getTargets(): readonly Element[];
  /** Fires only this observer with its current targets. Wrap in `act()` yourself. */
  flush(): void;
}

export interface ToolbarLayoutHandle {
  /** Sets the bar width; pass `false` to defer notification. Wrap in `act()` yourself. */
  resize(width: number, notify?: boolean): void;
  /** Overrides one item's measured width; pass `false` to defer notification. */
  setItemWidth(extensionId: string, width: number, notify?: boolean): void;
  /** Sets the reported root height (drives `--dev-toolbar-height`). */
  setRootHeight(height: number): void;
  /** Sets horizontal padding and notifies every observer. Wrap in `act()` yourself. */
  setPaddingX(padding: number): void;
  /** Sets the gap and notifies every observer. Wrap in `act()` yourself. */
  setGap(gap: number): void;
  /** Returns observer handles in construction order, including disconnected observers. */
  getObservers(): readonly ToolbarLayoutObserver[];
  /** Fires every observer with one measured entry per observed target. */
  flush(): void;
  /** Retires this install. Idempotent, and safe in any order. */
  restore(): void;
}

type Observer = {
  callback: ResizeObserverCallback;
  instance: ResizeObserver;
  targets: Set<Element>;
};

interface Install {
  paddingX: number | undefined;
  gap: number | undefined;
  barWidth: number;
  rootHeight: number;
  defaultItemWidth: number;
  overflowButtonWidth: number;
  settingsButtonWidth: number;
  itemWidths: Map<string, number>;
  observers: Set<Observer>;
  observerHandles: ToolbarLayoutObserver[];
  live: boolean;
}

interface Baseline {
  measurer: PropertyDescriptor | undefined;
  resizeObserver: typeof ResizeObserver | undefined;
  hadResizeObserver: boolean;
}

/** Most recent last. The topmost one answers every measurement. */
const stack: Install[] = [];
let baseline: Baseline | null = null;

/** Core's measurer slot, re-derived because this file may not value-import core. */
const MEASURER_SLOT = Symbol.for("@nejcm/dev-toolbar.measurer");
const globals = globalThis as {
  ResizeObserver?: typeof ResizeObserver;
  [MEASURER_SLOT]?: Measurer;
};

const current = (): Install | undefined => stack[stack.length - 1];

/**
 * Bound to the install that was topmost at construction, so `handle.flush()` still fires it after a
 * later install.
 */
class FakeResizeObserver implements ResizeObserver {
  private readonly entry: Observer;
  private readonly owner: Install | undefined;
  private readonly targets = new Set<Element>();
  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, instance: this, targets: this.targets };
    this.owner = current();
    this.owner?.observerHandles.push({
      getTargets: () => Array.from(this.targets),
      flush: () => {
        if (this.owner?.live && this.owner.observers.has(this.entry)) deliver(this.entry);
      },
    });
  }
  observe(target: Element): void {
    this.targets.add(target);
    this.owner?.observers.add(this.entry);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
    if (this.targets.size === 0) this.owner?.observers.delete(this.entry);
  }
  disconnect(): void {
    this.targets.clear();
    this.owner?.observers.delete(this.entry);
  }
}

function readPx(raw: string): number | undefined {
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * The configured width only: a test's own `offsetWidth` override must not reach a delivered entry.
 */
const configuredItemWidth = (host: HTMLElement): number => {
  const install = current();
  const id = host.dataset["dtbExtId"];
  return install && id ? (install.itemWidths.get(id) ?? install.defaultItemWidth) : 0;
};

const measurer: Measurer = {
  barWidth: () => current()?.barWidth ?? 0,
  itemWidth(host) {
    // A test can give one chip its own width this way.
    if (Object.hasOwn(host, "offsetWidth")) return host.offsetWidth;
    return configuredItemWidth(host);
  },
  buttonWidth: (button) => (button ? (current()?.overflowButtonWidth ?? 0) : 0),
  chromeWidth: (button, gap) => (button ? (current()?.settingsButtonWidth ?? 0) + gap : 0),
  regionGap(bar) {
    const region = bar.querySelector<HTMLElement>('[data-dtb-part="region"]');
    if (!region) return undefined;
    const gap = current()?.gap;
    // Non-finite reads as "unresolved", matching core's `readPx`.
    if (gap !== undefined) return Number.isFinite(gap) ? gap : undefined;
    // Reads as "unresolved", like `domMeasurer`, instead of throwing.
    if (typeof getComputedStyle !== "function") return undefined;
    const style = getComputedStyle(region);
    return readPx(style.columnGap || style.gap);
  },
  padding(bar) {
    const paddingX = current()?.paddingX;
    // `paddingX` is per side; core wants both.
    if (paddingX !== undefined) return (Number.isFinite(paddingX) ? paddingX : 0) * 2;
    if (typeof getComputedStyle !== "function") return undefined;
    const style = getComputedStyle(bar);
    return (readPx(style.paddingLeft) ?? 0) + (readPx(style.paddingRight) ?? 0);
  },
  height: () => current()?.rootHeight ?? 0,
  observe(notify) {
    // A test that stubs `ResizeObserver` away asserts that core falls back to `window.resize`.
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new FakeResizeObserver(() => notify());
    let observed = new Set<Element>();
    return {
      sync(nodes) {
        const next = new Set(nodes);
        for (const node of observed) {
          if (!next.has(node)) observer.unobserve(node);
        }
        for (const node of next) {
          if (!observed.has(node)) observer.observe(node);
        }
        observed = next;
      },
      disconnect() {
        observer.disconnect();
        observed.clear();
      },
    };
  },
};

/**
 * Core never reads this, but a consumer's own `ResizeObserver` may, so it carries real geometry.
 */
const rectOf = (target: Element): DOMRectReadOnly => {
  const part = target.getAttribute("data-dtb-part");
  const host = target as HTMLElement;
  if (part === "root") {
    return new DOMRectReadOnly(0, 0, measurer.barWidth(host), measurer.height(host));
  }
  if (part === "bar") return new DOMRectReadOnly(0, 0, measurer.barWidth(host), 0);
  if (part === "overflow-button") return new DOMRectReadOnly(0, 0, measurer.buttonWidth(host), 0);
  if (part === "settings-button") {
    return new DOMRectReadOnly(0, 0, measurer.chromeWidth(host, 0), 0);
  }
  if (part === "item") return new DOMRectReadOnly(0, 0, configuredItemWidth(host), 0);
  return new DOMRectReadOnly(0, 0, 0, 0);
};

function deliver(observer: Observer): void {
  const entries = Array.from(observer.targets, (target): ResizeObserverEntry => ({
    target,
    // Fresh per entry, so a captured entry keeps the numbers it was delivered with.
    contentRect: rectOf(target),
    borderBoxSize: [],
    contentBoxSize: [],
    devicePixelContentBoxSize: [],
  }));
  if (entries.length > 0) observer.callback(entries, observer.instance);
}

function patch(): void {
  baseline = {
    measurer: Object.getOwnPropertyDescriptor(globals, MEASURER_SLOT),
    resizeObserver: globals.ResizeObserver,
    hadResizeObserver: "ResizeObserver" in globals,
  };

  Object.defineProperty(globals, MEASURER_SLOT, {
    configurable: true,
    writable: true,
    value: measurer,
  });
  globals.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
}

function unpatch(): void {
  if (!baseline) return;
  const { resizeObserver, hadResizeObserver } = baseline;
  if (baseline.measurer) {
    Object.defineProperty(globals, MEASURER_SLOT, baseline.measurer);
  } else {
    delete globals[MEASURER_SLOT];
  }
  baseline = null;

  if (hadResizeObserver) {
    globals.ResizeObserver = resizeObserver;
  } else {
    delete globals.ResizeObserver;
  }
}

function activate(install: Install): void {
  if (install.live) return;
  install.live = true;
  stack.push(install);
  if (stack.length === 1) patch();
}

function deactivate(install: Install): void {
  if (!install.live) return;
  install.live = false;
  install.observers.clear();
  install.observerHandles.length = 0;
  const at = stack.indexOf(install);
  if (at !== -1) stack.splice(at, 1);
  if (stack.length === 0) unpatch();
}

const installs = new WeakMap<ToolbarLayoutHandle, Install>();

/**
 * Installs the fake layout. Always pair with `restore()` or `cleanupToolbar()`;
 * `renderWithToolbar({ layout: … })` does it for you.
 *
 * Installs stack: the most recent answers, and restoring it hands back to the one underneath.
 */
export function installToolbarLayout(
  options: InstallToolbarLayoutOptions = {},
): ToolbarLayoutHandle {
  if (typeof HTMLElement === "undefined") {
    throw new Error("[dev-toolbar/testing] installToolbarLayout() needs a DOM environment.");
  }

  const install: Install = {
    paddingX: options.paddingX,
    gap: options.gap,
    barWidth: options.barWidth ?? 800,
    rootHeight: options.rootHeight ?? 30,
    defaultItemWidth: options.itemWidth ?? 80,
    overflowButtonWidth: options.overflowButtonWidth ?? 28,
    settingsButtonWidth: options.settingsButtonWidth ?? 28,
    itemWidths: new Map(Object.entries(options.itemWidths ?? {})),
    observers: new Set<Observer>(),
    observerHandles: [],
    live: false,
  };

  const flush = () => {
    // Copied: a callback may disconnect its observer mid-flush.
    for (const observer of Array.from(install.observers)) {
      deliver(observer);
    }
  };

  const handle: ToolbarLayoutHandle = {
    resize(width, notify = true) {
      install.barWidth = width;
      if (notify) flush();
    },
    setItemWidth(extensionId, width, notify = true) {
      install.itemWidths.set(extensionId, width);
      if (notify) flush();
    },
    setRootHeight(height) {
      install.rootHeight = height;
      flush();
    },
    setPaddingX(padding) {
      install.paddingX = padding;
      flush();
    },
    setGap(gap) {
      install.gap = gap;
      flush();
    },
    getObservers() {
      return [...install.observerHandles];
    },
    flush,
    restore() {
      deactivate(install);
    },
  };

  installs.set(handle, install);
  activate(install);
  return handle;
}

/** Internal. Re-installs after a StrictMode mount, cleanup, mount. */
export function reinstallToolbarLayout(handle: ToolbarLayoutHandle): void {
  const install = installs.get(handle);
  if (install) activate(install);
}

/** Internal. Retires every live install. */
export function restoreToolbarLayouts(): void {
  while (stack.length > 0) {
    // Top down, so the last `deactivate` is the one that unpatches.
    deactivate(stack[stack.length - 1] as Install);
  }
}
