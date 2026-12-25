/**
 * Nothing here may throw: measurement runs inside an animation frame or a `MutationObserver`, so a
 * throw switches every overlay off. The one thing left outside React is `boxes`' stylesheet
 * (`setHostOutlines`).
 */
import {
  STYLE_ATTRIBUTE,
  createThrottledStore,
  describeError,
  ensureStyleSheet,
  snapshotEquals,
} from "../../runtime";
import { readPreferenceIfReadable, writePreference } from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { ThrottledStore } from "../../runtime";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import {
  NO_OVERLAYS,
  OVERLAY_IDS,
  TABBABLE_SELECTOR,
  accessibleName,
  countEnabled,
  describeElement,
  edgesOf,
  isInToolbar,
  isPaintedRect,
  normalizeGrid,
  parseFlags,
  serializeFlags,
  tabIndexOf,
  toRect,
} from "./types";
import type {
  FocusItem,
  GridSettings,
  HoverTarget,
  OverlayFlags,
  OverlayId,
  OverlaysSnapshot,
} from "./types";

/** Storage key, inside the extension's own scope, holding the flag map. */
export const ENABLED_KEY = "enabled";

/** `data-dev-toolbar-styles` entry for the host-outline sheet. */
export const BOXES_STYLE_ENTRY = "ext-overlays-boxes";

/** Most badges the focus overlay will draw before it stops and says so. */
export const DEFAULT_FOCUS_LIMIT = 200;

/**
 * Not in `@layer dev-toolbar`: this sheet must show over the app's own styles. Not `!important`
 * either, so a more specific app rule can beat it, and the panel says so.
 *
 * `outline`, because it never reflows the page.
 */
export const BOXES_CSS = String.raw`html body :not([data-dev-toolbar]):not([data-dev-toolbar] *) {
  outline: 1px solid rgba(88, 166, 255, 0.42);
  outline-offset: -1px;
}
`;

export interface OverlaysRuntimeOptions {
  /** Overlays on at first mount, before anything is persisted. Default: none. */
  defaults?: Partial<OverlayFlags>;
  /** Column-grid shape. */
  grid?: Partial<GridSettings>;
  /** Cap on focus-order badges. Default `200`. */
  focusLimit?: number;
  /** Coalescing window for DOM mutations, in ms. Default `250`. */
  mutationDebounceMs?: number;
  /** Persist the toggles through `api.storage`. Default `true`. */
  persist?: boolean;
  /**
   * Hold the layout-boxes insert until `setStyleNonce()` is called, because the first writer wins
   * and an un-nonced sheet would be permanent. Default `false`.
   */
  deferOutlinesUntilStyleNonce?: boolean;
}

export interface OverlaysRuntime {
  readonly store: ThrottledStore<OverlaysSnapshot>;
  readonly grid: GridSettings;
  /** The flag map, as a copy. */
  enabled(): OverlayFlags;
  isOn(id: OverlayId): boolean;
  set(id: OverlayId, on: boolean): void;
  toggle(id: OverlayId): void;
  /** Turns everything off. */
  disableAll(): void;
  /**
   * CSP nonce for the layout-boxes sheet, used only by its first insert. `undefined` inserts
   * without one.
   */
  setStyleNonce(nonce?: string): void;
  start(api: ExtensionRuntimeApi): () => void;
  /** Which layers are on, plus the scan's own health. */
  diagnostics(): unknown;
}

/** Attribute holding the number of live holders of the host-outline sheet. */
export const BOXES_REFS_ATTRIBUTE = "data-dtb-refs";

/**
 * Reference-counted on the element, not in module state: two toolbars, or two bundled copies, share
 * one `document.head`.
 */
export function setHostOutlines(on: boolean, doc?: Document, nonce?: string): void {
  const target = doc ?? (typeof document === "undefined" ? null : document);
  if (!target?.head) return;

  const sheets = [
    ...target.head.querySelectorAll<HTMLElement>(
      `style[${STYLE_ATTRIBUTE}="${BOXES_STYLE_ENTRY}"]`,
    ),
  ];
  const readRefs = (node: HTMLElement): number => {
    const parsed = Number.parseInt(node.getAttribute(BOXES_REFS_ATTRIBUTE) ?? "", 10);
    // No count means somebody else's sheet, which isn't free to remove.
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  };

  if (on) {
    const sheet = ensureStyleSheet(BOXES_STYLE_ENTRY, BOXES_CSS, target, nonce);
    if (!sheet) return;
    const existed = sheets.includes(sheet as unknown as HTMLElement);
    sheet.setAttribute(
      BOXES_REFS_ATTRIBUTE,
      String(existed ? readRefs(sheet as unknown as HTMLElement) + 1 : 1),
    );
    return;
  }

  for (const node of sheets) {
    const next = readRefs(node) - 1;
    if (next <= 0) node.remove();
    else node.setAttribute(BOXES_REFS_ATTRIBUTE, String(next));
  }
}

/** No box to badge — `display: none` here or on an ancestor. */
const isUnrendered = (element: Element): boolean => {
  if (typeof element.checkVisibility === "function") return !element.checkVisibility();
  const rect = element.getBoundingClientRect();
  return rect.width <= 0 && rect.height <= 0;
};

/** One tabbable element, with everything about it that a frame must not re-derive. */
interface Scanned {
  element: Element;
  name: string | null;
  tabIndex: number | null;
}

/** Positive `tabindex` jumps the queue; everything else keeps document order. */
function inTabOrder(elements: Element[]): Element[] {
  const positive: { element: Element; tabIndex: number; at: number }[] = [];
  const natural: Element[] = [];
  elements.forEach((element, at) => {
    const tabIndex = tabIndexOf(element);
    if (tabIndex !== null && tabIndex > 0) {
      positive.push({ element, tabIndex, at });
    } else {
      natural.push(element);
    }
  });
  positive.sort((a, b) => a.tabIndex - b.tabIndex || a.at - b.at);
  return [...positive.map((entry) => entry.element), ...natural];
}

export function createOverlaysRuntime(options: OverlaysRuntimeOptions = {}): OverlaysRuntime {
  const {
    defaults,
    grid: gridInput,
    focusLimit = DEFAULT_FOCUS_LIMIT,
    mutationDebounceMs = 250,
    persist = true,
    deferOutlinesUntilStyleNonce = false,
  } = options;

  const grid = normalizeGrid(gridInput);
  const rawLimit = Number.isFinite(focusLimit) ? focusLimit : DEFAULT_FOCUS_LIMIT;
  const limit = Math.max(1, Math.min(1000, Math.round(rawLimit)));

  const initialFlags: OverlayFlags = { ...NO_OVERLAYS, ...defaults };
  let flags: OverlayFlags = { ...initialFlags };
  let storage: ToolbarStorage | null = null;
  /**
   * `fallback: null`, not the serialised `defaults`, because `writePreference` removes a key that
   * equals the fallback: an explicit all-off must survive a consumer adding `defaults` later.
   */
  const enabledPreference: Preference<string | null> = {
    key: ENABLED_KEY,
    encoding: "string",
    fallback: null,
    isValue: (value): value is string => typeof value === "string",
  };
  let ready = false;
  let active = false;
  let error: string | null = null;

  let hover: HoverTarget | null = null;
  /** Kept for geometry observation too. */
  let hoverElement: Element | null = null;
  let hoverNameElement: Element | null = null;
  let hoverName: string | null = null;
  let hoverNameStale = true;
  let focusItems: readonly FocusItem[] = [];
  let focusTruncated = false;
  /** Dropped for having no box, but observed, so a CSS-only reveal still rescans. */
  let droppedElements = new Set<Element>();
  let unnamedCount = 0;

  /**
   * Strong references: a removed node stays reachable until the next measurement. Name and tabindex
   * are resolved at scan time, so a scroll frame costs one rect per element.
   */
  let focusElements: Scanned[] = [];

  let pointerX = 0;
  let pointerY = 0;
  let pointerSeen = false;
  let rescanQueued = false;
  /**
   * A scan is queued on the false to true edge here, not on observer creation, because `inspect`
   * may already have created the observer.
   */
  let focusDrawing = false;

  const snapshot = (): OverlaysSnapshot => ({
    enabled: { ...flags },
    activeCount: countEnabled(flags),
    hover,
    focusItems,
    focusTruncated,
    unnamedCount,
    ready,
    active,
    error,
  });

  const store = createThrottledStore<OverlaysSnapshot>(snapshot(), {
    // A timer would lag the cursor.
    intervalMs: 0,
    // Cheaper than the re-renders it saves, even at 1,000 focus items.
    equals: snapshotEquals<OverlaysSnapshot>(),
  });

  const publish = () => {
    store.set(snapshot());
  };

  /** The throw would recur every frame, so stop drawing. */
  const fail = (where: string, thrown: unknown): void => {
    // `error` leaves the page through `diagnostics()`, so it is masked before the sentence is
    // built.
    const { message } = describeError(thrown);
    error = `${where} failed: ${message} — every overlay was switched off.`;
    console.error(
      `[dev-toolbar/ext/overlays] ${where} threw. Switching every overlay off ` +
        "rather than retrying it every frame.",
      thrown,
    );
    // Not persisted: a transient failure shouldn't cost the developer their saved toggles.
    flags = { ...NO_OVERLAYS };
    hover = null;
    focusItems = [];
    focusElements = [];
    sync();
    publish();
    store.flush();
  };

  const guard = (where: string, work: () => void): void => {
    try {
      work();
    } catch (thrown) {
      try {
        fail(where, thrown);
      } catch {}
    }
  };

  const viewport = () => ({
    width: typeof window === "undefined" ? 0 : window.innerWidth,
    height: typeof window === "undefined" ? 0 : window.innerHeight,
  });

  const resolveHoverName = (element: Element): string | null => {
    // The cache is sound only while a MutationObserver is attached.
    if (observer === null) return accessibleName(element);
    if (hoverNameElement !== element || hoverNameStale) {
      hoverNameElement = element;
      hoverName = accessibleName(element);
      hoverNameStale = false;
    }
    return hoverName;
  };

  const buildHover = (element: Element): HoverTarget => {
    const rect = toRect(element.getBoundingClientRect());
    const style =
      typeof window === "undefined" || !window.getComputedStyle
        ? null
        : window.getComputedStyle(element);
    const position = style?.getPropertyValue("position") ?? "";
    return {
      rect,
      margin: edgesOf(style, "margin"),
      border: edgesOf(style, "border"),
      padding: edgesOf(style, "padding"),
      description: describeElement(element),
      size: `${Math.round(rect.width)} × ${Math.round(rect.height)}`,
      name: resolveHoverName(element),
      role: element.getAttribute("role"),
      pinned: position === "fixed" || position === "sticky",
    };
  };

  /** Never returns anything in a toolbar. */
  const readPointer = (): void => {
    const previous = hoverElement;
    if (
      !pointerSeen ||
      typeof document === "undefined" ||
      // Absent in jsdom.
      typeof document.elementFromPoint !== "function"
    ) {
      hover = null;
      hoverElement = null;
      if (previous !== null) syncObservedGeometry();
      return;
    }
    const found = document.elementFromPoint(pointerX, pointerY);
    // The pointer may be over the bar, panel or palette.
    if (!found || isInToolbar(found)) {
      hover = null;
      hoverElement = null;
      if (previous !== null) syncObservedGeometry();
      return;
    }
    hoverElement = found;
    hover = buildHover(found);
    if (hoverElement !== previous) syncObservedGeometry();
  };

  /** Runs only on enable and on a debounced mutation burst. */
  const scanFocusables = (): void => {
    if (typeof document === "undefined") {
      focusElements = [];
      return;
    }
    const found: Element[] = [];
    focusTruncated = false;
    droppedElements = new Set();
    for (const element of document.querySelectorAll(TABBABLE_SELECTOR)) {
      if (isInToolbar(element)) continue;
      const tabIndex = tabIndexOf(element);
      if (tabIndex !== null && tabIndex < 0) continue;
      // `:disabled` already exempts a disabled fieldset's first legend and its non-control descendants.
      if (element.matches(":disabled")) continue;
      if (element.closest("[inert]") !== null) continue;
      if (element.getAttribute("contenteditable") === "false") continue;
      // Not kept, so it can't take a badge slot; observed below, so a reveal rescans.
      if (isUnrendered(element)) {
        if (droppedElements.size < limit) droppedElements.add(element);
        continue;
      }
      found.push(element);
      if (found.length >= limit) {
        focusTruncated = true;
        break;
      }
    }
    // Resolved once per scan, not per frame. Every mutation that can change a name must be observed
    // below: add its type there if `accessibleName` reads something new.
    focusElements = inTabOrder(found).map((element) => ({
      element,
      name: accessibleName(element),
      tabIndex: tabIndexOf(element),
    }));
    syncObservedGeometry();
  };

  /**
   * Re-measures without a re-query. Numbering counts off-screen elements too, so scrolling doesn't
   * renumber the badges.
   */
  const measureFocus = (): void => {
    const bounds = viewport();
    const items: FocusItem[] = [];
    const alive: Scanned[] = [];
    let unnamed = 0;
    let index = 0;
    for (const scanned of focusElements) {
      const element = scanned.element;
      if (!element.isConnected) continue;
      alive.push(scanned);
      const rect = toRect(element.getBoundingClientRect());
      // `display: none` in practice, at no style-resolution cost.
      if (rect.width <= 0 && rect.height <= 0) continue;
      index += 1;
      if (scanned.name === null) unnamed += 1;
      if (!isPaintedRect(rect, bounds)) continue;
      items.push({
        key: `${index}:${element.tagName}`,
        index,
        rect,
        tag: element.tagName.toLowerCase(),
        name: scanned.name,
        tabIndex: scanned.tabIndex,
        ariaHidden: element.getAttribute("aria-hidden") === "true",
      });
    }
    focusElements = alive;
    focusItems = items;
    unnamedCount = unnamed;
    syncObservedGeometry();
  };

  let frame: number | null = null;

  const runFrame = () => {
    frame = null;
    guard("a measurement", () => {
      if (!active) return;
      if (flags.inspect) readPointer();
      if (flags.focus) {
        if (rescanQueued) {
          rescanQueued = false;
          scanFocusables();
        }
        measureFocus();
      }
      publish();
    });
  };

  const schedule = () => {
    if (frame !== null || typeof requestAnimationFrame !== "function") {
      // No rAF (jsdom without one, SSR): measure synchronously rather than silently drawing nothing.
      if (frame === null) runFrame();
      return;
    }
    frame = requestAnimationFrame(runFrame);
  };

  const cancelFrame = () => {
    if (frame !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frame);
    }
    frame = null;
  };

  const onPointerMove = (event: PointerEvent | MouseEvent) => {
    pointerX = event.clientX;
    pointerY = event.clientY;
    pointerSeen = true;
    schedule();
  };

  const onPointerLeave = () => {
    pointerSeen = false;
    schedule();
  };

  const onGeometry = () => {
    schedule();
  };

  let observer: MutationObserver | null = null;
  let mutationTimer: ReturnType<typeof setTimeout> | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let geometryObserverOn = false;
  const observedTargets = new Set<Element>();

  const GEOMETRY_ATTRS = new Set(["class", "style"]);

  const onMutation = (records: MutationRecord[]) => {
    // Skip our own records: drawing badges mutates `body`.
    if (records.length > 0 && records.every((record) => isInToolbar(record.target))) {
      return;
    }
    let scheduleGeometry = false;
    let needsRescan = false;
    for (const record of records) {
      if (record.type === "attributes") {
        const attr = record.attributeName;
        if (attr !== null && GEOMETRY_ATTRS.has(attr)) {
          scheduleGeometry = true;
        } else {
          needsRescan = true;
          hoverNameStale = true;
        }
      } else {
        needsRescan = true;
        hoverNameStale = true;
      }
    }
    if (scheduleGeometry) schedule();
    if (needsRescan) queueRescan();
  };

  // A React commit is a burst of records.
  const queueRescan = () => {
    if (mutationTimer !== null) return;
    mutationTimer = setTimeout(() => {
      mutationTimer = null;
      rescanQueued = true;
      schedule();
    }, mutationDebounceMs);
  };

  const syncObservedGeometry = (): void => {
    if (resizeObserver === null) return;
    const wanted = new Set<Element>();
    if (flags.focus) {
      for (const { element } of focusElements) {
        if (element.isConnected) wanted.add(element);
      }
    }
    if (flags.inspect && hoverElement?.isConnected) {
      wanted.add(hoverElement);
    }
    if (flags.focus) {
      for (const element of droppedElements) {
        if (element.isConnected) wanted.add(element);
      }
    }
    for (const element of observedTargets) {
      if (!wanted.has(element)) {
        resizeObserver.unobserve(element);
        observedTargets.delete(element);
      }
    }
    for (const element of wanted) {
      if (!observedTargets.has(element)) {
        resizeObserver.observe(element, { box: "border-box" });
        observedTargets.add(element);
      }
    }
  };

  const onObservedResize = (entries: ResizeObserverEntry[]) => {
    schedule();
    // It may have gained a box from `:hover`, a media query or a class.
    if (entries.some((entry) => droppedElements.has(entry.target))) queueRescan();
  };

  let pointerAttached = false;
  let geometryAttached = false;
  let outlinesOn = false;

  const setPointerListeners = (on: boolean) => {
    if (on === pointerAttached || typeof window === "undefined") return;
    pointerAttached = on;
    const method = on ? "addEventListener" : "removeEventListener";
    // Capture, so a host stopping propagation can't blind the inspector.
    window[method]("pointermove", onPointerMove as EventListener, {
      capture: true,
      passive: true,
    });
    window[method]("pointerdown", onPointerMove as EventListener, {
      capture: true,
      passive: true,
    });
    if (typeof document !== "undefined") {
      document[method]("pointerleave", onPointerLeave as EventListener, {
        capture: true,
        passive: true,
      });
    }
    if (!on) {
      pointerSeen = false;
      hover = null;
      hoverElement = null;
      hoverNameElement = null;
      hoverNameStale = true;
    }
  };

  const setGeometryListeners = (on: boolean) => {
    if (on === geometryAttached || typeof window === "undefined") return;
    geometryAttached = on;
    const method = on ? "addEventListener" : "removeEventListener";
    // Capture: scroll doesn't bubble, so nested scrollers would be missed.
    window[method]("scroll", onGeometry, { capture: true, passive: true });
    window[method]("resize", onGeometry, { passive: true });
  };

  const setDomObserver = (on: boolean) => {
    if (on === (observer !== null)) return;
    if (on) {
      if (typeof MutationObserver !== "function" || typeof document === "undefined") {
        return;
      }
      observer = new MutationObserver(onMutation);
      observer.observe(document.body ?? document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        // React writes nodeValue on a sole text child, which is a characterData record, not
        // childList.
        characterData: true,
        // Everything the scan filters on, everything accessibleName reads, and the geometry
        // attributes.
        attributeFilter: [
          // geometry: routed to `schedule()`, never `rescanQueued`
          "class",
          "style",
          // tabbability
          "tabindex",
          "disabled",
          "aria-disabled",
          "hidden",
          "inert",
          "aria-hidden",
          "contenteditable",
          "type",
          "href",
          "controls",
          // the name
          "aria-label",
          "aria-labelledby",
          "alt",
          "title",
          "role",
          "value",
          "for",
          "id",
        ],
      });
      hoverNameStale = true;
      if (flags.focus) rescanQueued = true;
      return;
    }
    observer?.disconnect();
    observer = null;
    if (mutationTimer !== null) {
      clearTimeout(mutationTimer);
      mutationTimer = null;
    }
    hoverNameStale = true;
    hoverNameElement = null;
  };

  const setGeometryObserver = (on: boolean) => {
    if (on === geometryObserverOn) return;
    geometryObserverOn = on;
    if (on) {
      if (typeof ResizeObserver !== "function") return;
      resizeObserver = new ResizeObserver(onObservedResize);
      syncObservedGeometry();
      return;
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    observedTargets.clear();
  };

  let styleNonce: string | undefined;
  let nonceKnown = !deferOutlinesUntilStyleNonce;
  let outlinesWanted = false;

  const flushOutlines = () => {
    // The insert waits for a nonce source; teardown never waits.
    if (outlinesWanted && !nonceKnown) return;
    if (outlinesWanted === outlinesOn) return;
    outlinesOn = outlinesWanted;
    setHostOutlines(outlinesOn, undefined, styleNonce);
  };

  const setOutlines = (on: boolean) => {
    outlinesWanted = on;
    flushOutlines();
  };

  const setStyleNonce = (nonce?: string) => {
    // Even `undefined`: the sheet is recreated when the bar comes back, and a remembered nonce may
    // be stale by then.
    styleNonce = nonce;
    nonceKnown = true;
    flushOutlines();
  };

  function sync(): void {
    const on = active;
    setOutlines(on && flags.boxes);
    setPointerListeners(on && flags.inspect);
    setDomObserver(on && (flags.inspect || flags.focus));
    setGeometryListeners(on && (flags.inspect || flags.focus));
    setGeometryObserver(on && (flags.inspect || flags.focus));
    const focusNow = on && flags.focus;
    if (focusNow && !focusDrawing) rescanQueued = true;
    focusDrawing = focusNow;
    if (!focusNow) {
      focusElements = [];
      focusItems = [];
      focusTruncated = false;
      droppedElements = new Set();
      unnamedCount = 0;
    }
    // Or the ResizeObserver keeps stale targets.
    syncObservedGeometry();
    if (on && (flags.inspect || flags.focus)) schedule();
    else cancelFrame();
  }

  function persistFlags(): void {
    if (!persist) return;
    writePreference(storage, enabledPreference, serializeFlags(flags));
  }

  const write = (next: OverlayFlags) => {
    flags = next;
    error = null;
    persistFlags();
    sync();
    publish();
    store.flush();
  };

  return {
    store,
    grid,

    enabled: () => ({ ...flags }),
    isOn: (id) => flags[id] === true,

    set(id, on) {
      if (!OVERLAY_IDS.includes(id)) return;
      if (flags[id] === on) return;
      write({ ...flags, [id]: on });
    },

    toggle(id) {
      if (!OVERLAY_IDS.includes(id)) return;
      write({ ...flags, [id]: flags[id] !== true });
    },

    disableAll() {
      if (countEnabled(flags) === 0) return;
      write({ ...NO_OVERLAYS });
    },

    setStyleNonce,

    // No geometry: focusItems/hover change every pointer move, and a bug
    // report needs which layers are on and whether the scan is honest, not a
    // rectangle per tabbable element.
    diagnostics() {
      const latest = store.peek();
      return {
        enabled: { ...flags },
        on: OVERLAY_IDS.filter((id) => flags[id] === true),
        activeCount: countEnabled(flags),
        ready: latest.ready,
        active: latest.active,
        focusCount: latest.focusItems.length,
        focusTruncated: latest.focusTruncated,
        unnamedCount: latest.unnamedCount,
        error: latest.error,
      };
    },

    start(api: ExtensionRuntimeApi) {
      storage = persist ? api.storage : null;
      if (persist) {
        const stored = readPreferenceIfReadable(storage, enabledPreference);
        // A failed read preserves session choices; a missing key restores defaults.
        if (stored.readable) {
          flags = stored.value === null ? { ...initialFlags } : parseFlags(stored.value);
        }
      }

      ready = true;
      active = api.isVisible();

      const stopWatchingVisibility = api.subscribeVisibility((visible) => {
        active = visible;
        sync();
        publish();
        store.flush();
      });

      sync();
      publish();
      store.flush();

      let disposed = false;
      const dispose = () => {
        // Both the abort handler and the returned cleanup.
        if (disposed) return;
        disposed = true;
        active = false;
        ready = false;
        error = null;
        cancelFrame();
        setPointerListeners(false);
        setGeometryListeners(false);
        setGeometryObserver(false);
        setDomObserver(false);
        setOutlines(false);
        stopWatchingVisibility();
        storage = null;
        hover = null;
        hoverElement = null;
        hoverNameElement = null;
        hoverNameStale = true;
        focusElements = [];
        focusItems = [];
        focusTruncated = false;
        droppedElements = new Set();
        unnamedCount = 0;
        // So a StrictMode remount sees the enable edge again and rescans.
        focusDrawing = false;
        // The store must outlive one start/stop cycle: StrictMode's first cleanup would otherwise
        // freeze the panel.
        publish();
        store.flush();
      };

      api.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },
  };
}
