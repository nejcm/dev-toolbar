/**
 * The collapse decision as a state machine with no DOM access. `collapsed` keeps its identity until
 * the decision changes, and a non-positive width never overwrites a cached one. With no positive
 * bar width nothing collapses.
 */

export interface CollapseItem {
  readonly id: string;
  /** Lowest collapses first; ties break toward the later item. */
  readonly priority: number;
  readonly region: "start" | "end";
}

/** A reading carries only what its source can see; an omitted field keeps the previous value. */
export interface CollapseReading {
  readonly items?: readonly CollapseItem[];
  /** The bar's padding-box width (`clientWidth`). A change here reopens the latch. */
  readonly barWidth?: number;
  readonly padding?: number;
  /**
   * A gap decrease can resize nothing and so wait for the next bar reading (docs/architecture.md
   * §5).
   */
  readonly gap?: number;
  /** The `⋮` button's width. Ignored unless positive: the button is only rendered once something has collapsed. */
  readonly buttonWidth?: number;
  /** Always-reserved toolbar chrome width, including its preceding gap. */
  readonly chromeWidth?: number;
  /** Measured item-host widths, subject to CSS caps such as max-width. Ignored unless positive. */
  readonly widths?: Iterable<readonly [id: string, width: number]>;
}

export interface CollapseOptions {
  readonly gap: number;
  readonly buttonWidth: number;
}

const EMPTY: ReadonlySet<string> = new Set<string>();

/**
 * A chip's width can depend on the decision itself, so the machine detects cycles: a cycle returns
 * to a decision held since the last honest reading, real growth never does. Debouncing has no fixed
 * point here, and a flip count froze the bar on chips that grow.
 */
export class CollapseMachine {
  #items: readonly CollapseItem[] = [];
  readonly #widths = new Map<string, number>();
  #barWidth: number | undefined;
  #padding = 0;
  #gap: number;
  #buttonWidth: number;
  #chromeWidth = 0;
  #collapsed: ReadonlySet<string> = EMPTY;
  /** Every decision held since the last honest reading. */
  readonly #seen = new Set<string>();
  #latched = false;

  constructor(options: CollapseOptions) {
    this.#gap = options.gap;
    this.#buttonWidth = options.buttonWidth;
  }

  /** Same instance until the decision changes. */
  get collapsed(): ReadonlySet<string> {
    return this.#collapsed;
  }

  /**
   * Whether the last item-driven change was refused as a cycle. An honest reading or any accepted
   * move clears it.
   */
  get latched(): boolean {
    return this.#latched;
  }

  measure(reading: CollapseReading): boolean {
    let honest = false;
    if (reading.items !== undefined && !sameRoster(this.#items, reading.items)) {
      // Copied: the caller may mutate its array later.
      this.#items = [...reading.items];
      honest = true;
    }
    if (reading.barWidth !== undefined && reading.barWidth !== this.#barWidth) {
      this.#barWidth = reading.barWidth;
      honest = true;
    }
    if (reading.padding !== undefined && reading.padding !== this.#padding) {
      this.#padding = reading.padding;
      honest = true;
    }
    if (reading.gap !== undefined && reading.gap !== this.#gap) {
      this.#gap = reading.gap;
      honest = true;
    }
    if (reading.buttonWidth !== undefined && reading.buttonWidth > 0) {
      this.#buttonWidth = reading.buttonWidth;
    }
    if (reading.chromeWidth !== undefined && reading.chromeWidth >= 0) {
      if (reading.chromeWidth !== this.#chromeWidth) honest = true;
      this.#chromeWidth = reading.chromeWidth;
    }
    if (reading.widths) {
      for (const [id, width] of reading.widths) {
        if (width > 0) this.#widths.set(id, width);
      }
    }
    return this.#decide(honest);
  }

  /**
   * `honest` marks a change to the bar's own box or the roster: it forgets past decisions and is
   * never refused. An item reading may return to a past decision only when the current content has
   * overflowed.
   */
  #decide(honest: boolean): boolean {
    if (honest) {
      this.#seen.clear();
      this.#latched = false;
    }
    const next = computeOverflow(
      this.#items.map((item) => ({
        id: item.id,
        priority: item.priority,
        width: this.#widths.get(item.id) ?? 0,
      })),
      this.#available(),
      this.#buttonWidth,
      this.#gap,
      this.#chromeWidth,
    );
    if (sameSet(this.#collapsed, next)) {
      if (honest) this.#seen.add(this.#signature(next));
      return false;
    }
    const signature = this.#signature(next);
    if (!honest && this.#seen.has(signature) && next.size < this.#collapsed.size) {
      this.#latched = true;
      return false;
    }
    this.#collapsed = next;
    this.#seen.add(signature);
    this.#latched = false;
    return true;
  }

  #signature(decision: ReadonlySet<string>): string {
    return JSON.stringify(
      this.#items.filter((item) => decision.has(item.id)).map((item) => item.id),
    );
  }

  /**
   * Reserves a gap for an empty region too. Start is empty once its items have collapsed; end only
   * when the roster has no end items, because it hosts the `⋮`. The width only shrinks as items
   * collapse, which prevents oscillation.
   */
  #available(): number {
    if (this.#barWidth === undefined) return 0;
    const startEmpty = !this.#items.some(
      (item) => item.region === "start" && !this.#collapsed.has(item.id),
    );
    const endEmpty = this.#chromeWidth === 0 && !this.#items.some((item) => item.region === "end");
    const reserved = this.#padding + (startEmpty ? this.#gap : 0) + (endEmpty ? this.#gap : 0);
    return Math.max(0, this.#barWidth - reserved);
  }
}

interface MeasuredItem {
  id: string;
  priority: number;
  width: number;
}

/** Lowest `priority` collapses first; ties break toward the later item. */
function computeOverflow(
  items: readonly MeasuredItem[],
  available: number,
  overflowButtonWidth: number,
  gap: number,
  chromeWidth: number,
): Set<string> {
  const overflow = new Set<string>();
  if (!(available > 0) || items.length === 0) return overflow;

  const widthOf = (list: readonly MeasuredItem[]) =>
    list.reduce((sum, item) => sum + item.width, 0) + Math.max(0, list.length - 1) * gap;

  if (widthOf(items) + chromeWidth <= available) return overflow;

  const candidates = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.priority - b.item.priority || b.index - a.index);

  for (const candidate of candidates) {
    overflow.add(candidate.item.id);
    const remaining = items.filter((item) => !overflow.has(item.id));
    const needed =
      widthOf(remaining) + (remaining.length > 0 ? gap : 0) + overflowButtonWidth + chromeWidth;
    if (needed <= available) break;
  }

  return overflow;
}

function sameRoster(a: readonly CollapseItem[], b: readonly CollapseItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const x = a[index] as CollapseItem;
    const y = b[index] as CollapseItem;
    if (x.id !== y.id || x.priority !== y.priority || x.region !== y.region) return false;
  }
  return true;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}
