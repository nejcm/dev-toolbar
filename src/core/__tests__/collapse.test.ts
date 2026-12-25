import { describe, expect, it } from "vitest";
import { CollapseMachine } from "../collapse";
import type { CollapseItem, CollapseReading } from "../collapse";

const start = (id: string, priority: number): CollapseItem => ({
  id,
  priority,
  region: "start",
});
const end = (id: string, priority: number): CollapseItem => ({
  id,
  priority,
  region: "end",
});

// 60 wide, 2px gap, a 28px ⋮ button
const items = [start("a", 3), start("b", 1), start("c", 2)];
const sixty = Object.entries({ a: 60, b: 60, c: 60 });

const machine = () => new CollapseMachine({ gap: 2, buttonWidth: 28 });
const ids = (m: CollapseMachine) => [...m.collapsed].sort();

/**
 * Like the layout effect: one full reading per pass, with `a`'s width depending on the prior
 * decision, until a pass changes nothing.
 *
 * @returns how many passes flipped the decision.
 */
const settle = (
  m: CollapseMachine,
  widthOfA: (collapsed: ReadonlySet<string>) => number,
  barWidth = 1000,
  passes = 20,
): number => {
  let flips = 0;
  for (let pass = 0; pass < passes; pass += 1) {
    const changed = m.measure({
      items,
      barWidth,
      widths: [
        ["a", widthOfA(m.collapsed)],
        ["b", 60],
        ["c", 60],
      ],
    });
    if (!changed) return flips;
    flips += 1;
  }
  throw new Error(`did not settle in ${passes} passes`);
};

/** 900 while `b` is in the bar, 60 once it has collapsed: no fixed point. */
const dependsOnB = (collapsed: ReadonlySet<string>) => (collapsed.has("b") ? 60 : 900);

describe("CollapseMachine decision", () => {
  it("collapses nothing when everything fits", () => {
    const m = machine();
    expect(m.measure({ items, barWidth: 1000, widths: sixty })).toBe(false);
    expect(ids(m)).toEqual([]);
  });

  it("collapses nothing before the bar has been measured, or when it measures as nothing", () => {
    const m = machine();
    expect(m.measure({ items, widths: sixty })).toBe(false);
    expect(m.measure({ barWidth: 0 })).toBe(false);
    expect(ids(m)).toEqual([]);
  });

  it("collapses the lowest priority first, and only as far as needed", () => {
    const m = machine();
    expect(m.measure({ items, barWidth: 160, widths: sixty })).toBe(true);
    expect(ids(m)).toEqual(["b"]);
    expect(m.measure({ barWidth: 100 })).toBe(true);
    expect(ids(m)).toEqual(["b", "c"]);
  });

  it("breaks priority ties toward the later item", () => {
    const m = machine();
    m.measure({
      items: [start("a", 0), start("b", 0)],
      barWidth: 100,
      widths: sixty,
    });
    expect(ids(m)).toEqual(["b"]);
  });

  it("keeps the same set instance until the decision changes", () => {
    const m = machine();
    const before = m.collapsed;
    m.measure({ items, barWidth: 1000, widths: sixty });
    expect(m.collapsed).toBe(before);
    m.measure({ barWidth: 160 });
    const after = m.collapsed;
    expect(after).not.toBe(before);
    m.measure({ barWidth: 161 });
    expect(m.collapsed).toBe(after);
  });

  it("recomputes for a new roster with the widths it already has", () => {
    const m = machine();
    m.measure({ items, barWidth: 160, widths: sixty });
    expect(ids(m)).toEqual(["b"]);
    // the remaining two fit
    expect(m.measure({ items: [start("a", 3), start("c", 2)] })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.measure({ items: [start("a", 3), start("c", 2)] })).toBe(false);
  });
});

describe("CollapseMachine sticky widths", () => {
  it("keeps a collapsed item's bar width when it measures as nothing, so it can come back", () => {
    const m = machine();
    m.measure({ items, barWidth: 100, widths: sixty });
    expect(ids(m)).toEqual(["b", "c"]);

    // Collapsed items aren't in the bar, and jsdom says 0 for everything. Neither may overwrite the
    // cached width.
    expect(m.measure({ widths: Object.entries({ b: 0, c: -1 }) })).toBe(false);
    expect(m.measure({ barWidth: 1000 })).toBe(true);
    expect(ids(m)).toEqual([]);
  });

  it("takes the ⋮ button's width only once it has been rendered and measures as something", () => {
    // At 154 the fallback button (28) lets `b` alone go: 2×60 + 2 + 2 + 28 = 152.
    const m = machine();
    m.measure({ items, barWidth: 154, widths: sixty, buttonWidth: 0 });
    expect(ids(m)).toEqual(["b"]);
    // Rendered wider than the fallback, the button costs `c` its place too.
    expect(m.measure({ buttonWidth: 40 })).toBe(true);
    expect(ids(m)).toEqual(["b", "c"]);
  });
});

/** `barWidth` is the padding box, and both regions always render with a gap between them. */
describe("CollapseMachine reserved width", () => {
  it("always charges settings chrome before deciding whether items fit", () => {
    const m = machine();
    m.measure({ items, barWidth: 213, widths: sixty, chromeWidth: 30 });
    expect(ids(m)).toEqual(["b"]);

    m.measure({ barWidth: 214 });
    expect(ids(m)).toEqual([]);
  });

  it("charges settings chrome alongside the overflow button after collapsing", () => {
    const m = machine();
    m.measure({ items, barWidth: 181, widths: sixty, chromeWidth: 30 });
    expect(ids(m)).toEqual(["b", "c"]);

    m.measure({ barWidth: 182 });
    expect(ids(m)).toEqual(["b"]);
  });

  it("keeps the bar's own horizontal padding out of the math", () => {
    // 3×60 + 2×2 = 184 fits a 190 padding box but not the 176 it leaves:
    //   190 − 12 (padding) − 2 (the empty end region's gap) = 176 < 184
    const m = machine();
    m.measure({ items, barWidth: 190, padding: 12, widths: sixty });
    expect(ids(m)).toEqual(["b"]);
  });

  it("charges the gap an empty end region still takes when the roster has no end items", () => {
    // 3×60 + 2×2 = 184 fits 184 — but the end region takes a gap of its own.
    const m = machine();
    m.measure({ items, barWidth: 185, widths: sixty });
    expect(ids(m)).toEqual(["b"]);
    m.measure({ barWidth: 186 });
    expect(ids(m)).toEqual([]);
  });

  it("charges the gap an empty start region takes once every start item has collapsed, one pass later", () => {
    // Both regions hold items to begin with, so the flattened item math covers
    // the gap between them. Once b collapses the start region renders empty and
    // still takes that gap, which is enough to force d out too:
    //   as rendered:  3×60 + 2×2 = 184 > 153
    //   drop b:       2×60 + 2 + 2 + 28 = 152 ≤ 153, so the first pass stops
    //   start is now empty: 153 − 2 = 151 < 152, so the next pass continues
    //   drop b and d: 60 + 2 + 28 = 90 ≤ 151
    const m = machine();
    const roster = [start("b", 1), end("d", 5), end("e", 9)];
    const widths = Object.entries({ b: 60, d: 60, e: 60 });
    expect(m.measure({ items: roster, barWidth: 153, widths })).toBe(true);
    expect(ids(m)).toEqual(["b"]);
    expect(m.measure({ widths })).toBe(true);
    expect(ids(m)).toEqual(["b", "d"]);
    expect(m.measure({ widths })).toBe(false);
  });

  it("costs one gap of hysteresis: re-expansion needs one gap more room than the collapse gave up", () => {
    // All three fit in 3×60 + 2×2 = 184. A bar whose start region has
    // collapsed empty is still charged its gap, so 185 is not enough.
    const m = machine();
    const roster = [start("b", 1), end("d", 5), end("e", 9)];
    const widths = Object.entries({ b: 60, d: 60, e: 60 });
    m.measure({ items: roster, barWidth: 100, widths });
    expect(ids(m)).toEqual(["b", "d"]);
    m.measure({ barWidth: 185 });
    expect(ids(m)).toEqual(["b"]);
    m.measure({ barWidth: 186 });
    expect(ids(m)).toEqual([]);
  });

  it("charges the empty start region's gap for an end-only bar", () => {
    //   as rendered: 2×60 + 2 = 122 ≤ 123, but 123 − 2 = 121 < 122
    //   drop e:      60 + 2 + 28 = 90 ≤ 121
    const m = machine();
    m.measure({
      items: [end("d", 5), end("e", 2)],
      barWidth: 123,
      widths: Object.entries({ d: 60, e: 60 }),
    });
    expect(ids(m)).toEqual(["e"]);
  });
});

/**
 * Such a chip has no fixed point, so the machine refuses to return to a decision already held since
 * the last honest reading.
 */
describe("CollapseMachine cycle detection", () => {
  const overCollapseReadings: CollapseReading[] = [
    {
      items,
      barWidth: 200,
      widths: [
        ["a", 60],
        ["b", 60],
        ["c", 60],
      ],
    },
    { widths: [["a", 90]] },
    { widths: [["a", 140]] },
    { widths: [["a", 90]] },
  ];

  // Accepted: the bar may show only ⋮ even when everything fits. Refusing returns ensures
  // termination, every item stays reachable, and an honest change clears it.
  it("retains a nonminimal fitting state after two moves and a refusal on the third item reading", () => {
    const m = machine();
    const trace = overCollapseReadings.map((reading) => ({
      changed: m.measure(reading),
      collapsed: ids(m),
      latched: m.latched,
    }));
    expect(trace).toEqual([
      { changed: false, collapsed: [], latched: false },
      { changed: true, collapsed: ["b"], latched: false },
      { changed: true, collapsed: ["b", "c"], latched: false },
      { changed: false, collapsed: ["b", "c"], latched: true },
    ]);

    const finalWidths: [string, number][] = [
      ["a", 90],
      ["b", 60],
      ["c", 60],
    ];
    const fresh = machine();
    fresh.measure({ items, barWidth: 200, widths: finalWidths });
    expect(ids(fresh)).toEqual(["b"]);
    expect(m.collapsed.size - fresh.collapsed.size).toBe(1);

    const visible = finalWidths.filter(([id]) => !m.collapsed.has(id));
    const needed = visible.reduce((sum, [, width]) => sum + width, 0) + visible.length * 2 + 28;
    expect(needed).toBe(120);
    expect(needed).toBeLessThanOrEqual(200 - 2);

    const held = m.collapsed;
    expect(
      m.measure({
        items,
        barWidth: 200,
        padding: 0,
        gap: 2,
        buttonWidth: 28,
        widths: [["a", 90]],
      }),
    ).toBe(false);
    expect(m.collapsed).toBe(held);
    expect(m.latched).toBe(true);
  });

  it("retains the whole roster behind ⋮ even when every item would fit, until an honest change", () => {
    const roster = [start("a", 1), start("b", 2), start("c", 3)];
    const widths: [string, number][] = [
      ["a", 20],
      ["b", 20],
      ["c", 20],
    ];
    const readings: CollapseReading[] = [
      { items: roster, barWidth: 200, widths },
      { widths: [["c", 175]] },
      { widths: [["c", 20]] },
    ];
    const m = machine();
    expect(
      readings.map((reading) => ({
        changed: m.measure(reading),
        collapsed: ids(m),
        latched: m.latched,
      })),
    ).toEqual([
      { changed: false, collapsed: [], latched: false },
      { changed: true, collapsed: ["a", "b", "c"], latched: false },
      { changed: false, collapsed: ["a", "b", "c"], latched: true },
    ]);
    expect(roster.filter((item) => !m.collapsed.has(item.id))).toEqual([]);

    const fresh = machine();
    fresh.measure({ items: roster, barWidth: 200, widths });
    expect(ids(fresh)).toEqual([]);
    expect(m.collapsed.size - fresh.collapsed.size).toBe(roster.length);
    const needed = widths.reduce((sum, [, width]) => sum + width, 0) + (roster.length - 1) * 2;
    expect(needed).toBe(64);
    expect(needed).toBeLessThanOrEqual(200 - 2);

    expect(m.measure({ barWidth: 201 })).toBe(true);
    expect(ids(m)).toEqual(ids(fresh));
    expect(m.latched).toBe(false);
    expect(m.measure({ items: roster, barWidth: 201, widths })).toBe(false);
  });

  it.each<[string, CollapseReading]>([
    ["bar width", { barWidth: 201 }],
    ["padding", { padding: 1 }],
    ["gap", { gap: 3 }],
    ["roster", { items: [start("a", 4), start("b", 1), start("c", 2)] }],
  ])("an honest %s change recovers minimality and forgets every earlier decision", (_, change) => {
    const m = machine();
    overCollapseReadings.forEach((reading) => m.measure(reading));
    expect(ids(m)).toEqual(["b", "c"]);
    expect(m.latched).toBe(true);

    expect(m.measure(change)).toBe(true);
    expect(ids(m)).toEqual(["b"]);
    expect(m.latched).toBe(false);

    const fullReading: CollapseReading = {
      items,
      barWidth: 200,
      padding: 0,
      gap: 2,
      buttonWidth: 28,
      ...change,
      widths: [
        ["a", 60],
        ["c", 60],
      ],
    };
    // Returning to the earlier empty set requires its history to have been forgotten.
    expect(m.measure(fullReading)).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);

    const fresh = machine();
    fresh.measure({ ...fullReading, widths: sixty });
    expect(ids(m)).toEqual(ids(fresh));
    expect(m.measure(fullReading)).toBe(false);
    expect(m.latched).toBe(false);
  });

  it("a chip wider in the bar than beside a collapsed neighbour settles on the side that fits, and reports latched", () => {
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });

    // The observer path: only widths arrive, one delivery per flip.
    //   a=900 in the bar: 900 + 2×60 + 2×2 = 1024 > 998 → drop b: 992 ≤ 998
    //   a=60 beside the collapsed b: 184 ≤ 998 → ∅ — a return, refused
    let flips = 0;
    for (let delivery = 0; delivery < 20; delivery += 1) {
      if (m.measure({ widths: [["a", dependsOnB(m.collapsed)]] })) flips += 1;
    }
    expect(flips).toBe(1);
    expect(m.latched).toBe(true);
    expect(ids(m)).toEqual(["b"]);
  });

  it("a presentation flip — one exogenous shrink, not a width that depends on the decision — can latch", () => {
    // A preset changes a control's width without the collapse decision being involved. Available
    // width: 280 − 2 (the empty end region's gap) = 278.
    const m = machine();
    const flip = (width: number) => m.measure({ widths: [["a", width]] });

    // Rest, at `default`. 160 + 60 + 60 + 2×2 = 284 > 278 → `b` collapses.
    expect(
      m.measure({
        items,
        barWidth: 280,
        widths: [
          ["a", 160],
          ["b", 60],
          ["c", 60],
        ],
      }),
    ).toBe(true);
    expect(ids(m)).toEqual(["b"]);

    // the first shrink since the last honest reading
    expect(flip(40)).toBe(true);
    expect(ids(m)).toEqual([]);

    // growth is always heard
    expect(flip(160)).toBe(true);
    expect(ids(m)).toEqual(["b"]);

    // ∅ was already held, with no honest reading since
    expect(flip(40)).toBe(false);
    expect(m.latched).toBe(true);
    expect(ids(m)).toEqual(["b"]);

    // What latching costs: a fresh machine given this exact reading collapses
    // nothing, yet `b` stays held — safe and reachable, but not minimal, per
    // the class comment's warning about refusing a smaller state.
    const fresh = machine();
    expect(
      fresh.measure({
        items,
        barWidth: 280,
        widths: [
          ["a", 40],
          ["b", 60],
          ["c", 60],
        ],
      }),
    ).toBe(false);
    expect(ids(fresh)).toEqual([]);

    // the bar moving by one pixel is honest
    expect(m.measure({ barWidth: 281 })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);
  });

  it("a single presentation flip latches too, once a live value has grown since the last honest reading", () => {
    // The likelier case, a single flip: a chip grows between resizes and collapses `b`, then one
    // click to the icon preset proposes ∅ again.
    const m = machine();

    // ∅ is recorded as held
    expect(
      m.measure({
        items,
        barWidth: 280,
        widths: [
          ["a", 100],
          ["b", 60],
          ["c", 60],
        ],
      }),
    ).toBe(false);
    expect(ids(m)).toEqual([]);

    // The live value grows. Growth is never a return, so it is heard.
    expect(m.measure({ widths: [["a", 160]] })).toBe(true);
    expect(ids(m)).toEqual(["b"]);

    // One flip to the icon preset. ∅ fits, ∅ has been held — refused.
    expect(m.measure({ widths: [["a", 40]] })).toBe(false);
    expect(m.latched).toBe(true);
    expect(ids(m)).toEqual(["b"]);

    expect(m.measure({ barWidth: 281 })).toBe(true);
    expect(ids(m)).toEqual([]);
  });

  it("the synchronous case — a chip measurably different on the very next layout — terminates on the fitting side", () => {
    // The layout-effect path: a full reading per commit, with the bar unchanged. This once ended in
    // "Maximum update depth exceeded".
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });

    expect(settle(m, dependsOnB)).toBe(1);
    expect(m.latched).toBe(true);
    expect(ids(m)).toEqual(["b"]);
  });

  it("settles on the fitting side whichever side the cycle starts from", () => {
    // The honest reading decides {b}, from `a` at 900. `a` then measures 60 and ∅ is new, so
    // accepted. Back at 900, ∅ has overflowed, so returning to {b} is the one move a cycle may
    // make.
    const m = machine();
    m.measure({
      items,
      barWidth: 1000,
      widths: Object.entries({ a: 900, b: 60, c: 60 }),
    });
    expect(ids(m)).toEqual(["b"]);
    expect(m.measure({ widths: [["a", 60]] })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);
    expect(m.measure({ widths: [["a", 900]] })).toBe(true);
    expect(ids(m)).toEqual(["b"]);
    // …and from there the cycle closes: ∅ still fits, so it is refused.
    expect(m.measure({ widths: [["a", 60]] })).toBe(false);
    expect(ids(m)).toEqual(["b"]);
    expect(m.latched).toBe(true);
  });

  it("a chip that oscillates and then genuinely grows is heard: growth never returns to a held decision", () => {
    // The reviewer's case. Bar 200 (198 usable), three 60px chips; `a` reads
    // 90 and 60 alternately across the threshold for eight deliveries…
    const m = machine();
    m.measure({ items, barWidth: 200, widths: sixty });
    for (let delivery = 0; delivery < 8; delivery += 1) {
      m.measure({ widths: [["a", delivery % 2 === 0 ? 90 : 60]] });
    }
    // …and has settled on {b}, refusing the return to ∅.
    expect(ids(m)).toEqual(["b"]);
    expect(m.latched).toBe(true);

    // Now `a` grows to 190 for real, and a plain rerender commits: a full
    // reading with the bar's width and the roster unchanged.
    //   190 + 60 + 2 + 2 + 28 = 282 > 198 → drop c: 220 > 198 → drop a: 28
    expect(
      m.measure({
        items,
        barWidth: 200,
        widths: [
          ["a", 190],
          ["c", 60],
        ],
      }),
    ).toBe(true);
    expect(ids(m)).toEqual(["a", "b", "c"]);
    expect(m.latched).toBe(false);
  });

  it("several chips settling at once never repeat a decision, so none is refused", () => {
    // Three chips report in one by one, and each reading moves the decision further.
    const m = machine();
    m.measure({ items, barWidth: 200 });
    expect(m.measure({ widths: [["a", 100]] })).toBe(false);
    expect(m.measure({ widths: [["b", 100]] })).toBe(true); // 202 > 200: b goes
    expect(m.measure({ widths: [["c", 100]] })).toBe(true); // 100+2+2+28+100 > 200: c goes too
    expect(ids(m)).toEqual(["b", "c"]);
    expect(m.latched).toBe(false);

    // And a fourth chip still gets heard.
    expect(m.measure({ items: [...items, start("d", 4)], widths: [["d", 5]] })).toBe(false);
    expect(m.measure({ widths: [["d", 80]] })).toBe(true);
    expect(ids(m)).toEqual(["a", "b", "c"]);
  });

  it("the bar widening forgets the cycle, and the widths cached through it are what it recomputes with", () => {
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });
    settle(m, dependsOnB);
    expect(ids(m)).toEqual(["b"]);

    // Refused readings are still cached.
    expect(m.measure({ widths: [["a", 900]] })).toBe(false);
    expect(ids(m)).toEqual(["b"]);

    // The bar's own width is the honest signal: it forgets the held decisions, so the cycle runs
    // again, and settles again.
    expect(m.measure({ barWidth: 1001 })).toBe(false);
    expect(m.latched).toBe(false);
    expect(m.measure({ widths: [["a", 60]] })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(settle(m, dependsOnB, 1001)).toBe(1);
    expect(m.latched).toBe(true);
    expect(ids(m)).toEqual(["b"]);
  });

  it("the same bar width again is not a change and does not forget", () => {
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });
    settle(m, dependsOnB);
    expect(m.measure({ barWidth: 1000, widths: [["a", 60]] })).toBe(false);
    expect(m.latched).toBe(true);
  });

  it("a roster change forgets the cycle: the world changed, the chip did not react to the decision", () => {
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });
    settle(m, dependsOnB);
    expect(ids(m)).toEqual(["b"]);

    // 60 + 3×60 + 3×2 = 246 ≤ 998 → ∅, a return the honest reading may make
    expect(m.measure({ items: [...items, start("d", 0)], widths: [["d", 60]] })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);
  });

  it("a padding or gap change is the bar's own box changing, and forgets the cycle too", () => {
    const m = machine();
    m.measure({ items, barWidth: 1000, widths: sixty });
    settle(m, dependsOnB);
    expect(ids(m)).toEqual(["b"]);
    expect(m.latched).toBe(true);

    // `--dtb-padding-x` grows while the cycle is settled: not an item reacting,
    // so the return to ∅ is allowed (60 + 2×60 + 2×2 = 184 ≤ 998 − 40).
    expect(m.measure({ padding: 40 })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);

    settle(m, dependsOnB);
    expect(m.latched).toBe(true);
    expect(m.measure({ gap: 4 })).toBe(true);
    expect(ids(m)).toEqual([]);
    expect(m.latched).toBe(false);

    // the same again is not a change
    settle(m, dependsOnB);
    expect(m.measure({ padding: 40, gap: 4, widths: [["a", 60]] })).toBe(false);
    expect(m.latched).toBe(true);
  });

  it("does not keep the caller's roster array", () => {
    const m = machine();
    const roster = [start("a", 3), start("b", 1), start("c", 2)];
    m.measure({ items: roster, barWidth: 160, widths: sixty });
    expect(ids(m)).toEqual(["b"]);
    roster.length = 0;
    expect(m.measure({ barWidth: 100 })).toBe(true);
    expect(ids(m)).toEqual(["b", "c"]);
  });
});

/** Every decision is a prefix of one fixed order, so `n` items admit at most `n + 1` decisions. */
describe("CollapseMachine under a random walk", () => {
  const roster: CollapseItem[] = [
    start("a", 5),
    start("b", 1),
    start("c", 3),
    end("d", 3),
    end("e", 2),
  ];
  /** priority ascending, later index first */
  const order = roster
    .map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.priority - b.item.priority || b.index - a.index)
    .map(({ item }) => item.id);

  it("only ever decides a prefix of one fixed order, which is what bounds the signature set", () => {
    // A tiny LCG, so a failure is reproducible from its seed.
    let seed = 20_240_919;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };

    const m = machine();
    const decisions = new Set<string>();
    let identityChanges = 0;
    let reportedChanges = 0;

    for (let step = 0; step < 20_000; step += 1) {
      const before = m.collapsed;
      const roll = next();
      const changed =
        roll < 0.5
          ? // one chip's width
            m.measure({
              widths: [
                [roster[Math.floor(next() * roster.length)]!.id, 1 + Math.floor(next() * 300)],
              ],
            })
          : // the bar's own box
            m.measure({
              items: roster,
              barWidth: 40 + Math.floor(next() * 600),
              padding: Math.floor(next() * 3) * 8,
              gap: Math.floor(next() * 3) * 4,
            });

      if (changed) reportedChanges += 1;
      if (m.collapsed !== before) identityChanges += 1;
      // Both directions: React may rely on identity alone.
      expect(changed).toBe(m.collapsed !== before);

      const collapsed = [...m.collapsed];
      const prefix = order.slice(0, collapsed.length);
      expect([...collapsed].sort(), `step ${step}`).toEqual([...prefix].sort());
      decisions.add(prefix.join(","));
    }

    expect(identityChanges).toBe(reportedChanges);
    expect(identityChanges).toBeGreaterThan(100);
    expect(decisions.size).toBeLessThanOrEqual(roster.length + 1);
  });
});
