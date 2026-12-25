import { describe, expect, it } from "vitest";
import { CORE_CSS } from "../../core/css";
import { splitTopLevel, styleRules } from "../../test-utils/css-rules";
import { KIT_CSS } from "../css";

/**
 * The kit's `action` and `tag` resets must never land on a bar trigger. Without the `:not()` guards
 * they tie with core at (0,2,0) and win on source order.
 *
 * jsdom can't resolve this cascade, so the file models a small one: unconditional rules with
 * attribute-only selectors, resolved by specificity and then order. Anything it can't parse is
 * recorded, and fails the suite if it declares geometry.
 */

const GEOMETRY = [
  "padding",
  "padding-block",
  "padding-inline",
  "border",
  "border-width",
  "border-block",
  "border-inline",
  "min-height",
  "height",
  "font-size",
] as const;

/**
 * Wider than `GEOMETRY`: any longhand of a box dimension. `border-radius`, `-color` and `-style`
 * only paint.
 */
function declaresGeometry(property: string): boolean {
  if (/^border-(radius|color|style)/.test(property)) return false;
  return /^(padding|border|margin|width|height|min-width|min-height|max-width|max-height|inline-size|block-size|box-sizing|font-size|font)(-|$)/.test(
    property,
  );
}

/** `[a]` or `[a="b"]`. */
interface Attr {
  readonly name: string;
  /** `undefined` means "present with any value". */
  readonly value: string | undefined;
}

interface Compound {
  /** Must match. */
  readonly attrs: readonly Attr[];
  /** Must not match. */
  readonly nots: readonly Attr[];
}

interface Step {
  /** The combinator *before* this compound; meaningless on the first. */
  readonly combinator: "descendant" | "child";
  readonly compound: Compound;
}

interface Rule {
  readonly steps: readonly Step[];
  readonly decls: Readonly<Record<string, string>>;
  readonly order: number;
}

const ATTR_TEXT = /\[[^\]]+\]/y;

/** Parsed so that `[data-dtb-part]` and `[data-dtb-part="trigger"]` compare semantically. */
function parseAttr(text: string): Attr | null {
  const m = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(text);
  if (m === null) return null;
  return { name: m[1] as string, value: m[2] };
}

/** `[a][b]:not([c])` -> a compound; null for anything this cannot read. */
function parseCompound(part: string): Compound | null {
  const attrs: Attr[] = [];
  const nots: Attr[] = [];
  let i = 0;
  while (i < part.length) {
    if (part.startsWith(":not(", i)) {
      const close = part.indexOf(")", i);
      if (close === -1) return null;
      const attr = parseAttr(part.slice(i + 5, close));
      if (attr === null) return null;
      nots.push(attr);
      i = close + 1;
      continue;
    }
    ATTR_TEXT.lastIndex = i;
    const m = ATTR_TEXT.exec(part);
    if (m === null) return null;
    const attr = parseAttr(m[0]);
    if (attr === null) return null;
    attrs.push(attr);
    i = ATTR_TEXT.lastIndex;
  }
  return attrs.length === 0 && nots.length === 0 ? null : { attrs, nots };
}

function parseSelector(selector: string): readonly Step[] | null {
  const steps: Step[] = [];
  let combinator: Step["combinator"] = "descendant";
  for (const part of selector.trim().split(/\s+/)) {
    if (part === ">") {
      combinator = "child";
      continue;
    }
    if (part === "+" || part === "~") return null;
    const compound = parseCompound(part);
    if (compound === null) return null;
    steps.push({ combinator, compound });
    combinator = "descendant";
  }
  return steps.length === 0 ? null : steps;
}

function splitDeclarations(block: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const char of block) {
    if (quote !== "") {
      current += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (char === ";" && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current.trim());
  return parts.filter((part) => part !== "");
}

/** Fails closed: an unreadable declaration throws. */
function parseDeclarations(block: string, prelude: string): Record<string, string> {
  const decls: Record<string, string> = {};
  for (const text of splitDeclarations(block)) {
    const m = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec(text);
    if (m === null) throw new Error(`unreadable declaration "${text}" in "${prelude}"`);
    decls[m[1] as string] = (m[2] as string).replace(/\s+/g, " ").trim();
  }
  return decls;
}

const rules: Rule[] = [];
/** Selector -> the declarations of a rule this cascade could not parse. */
const unreadable: Array<readonly [string, Readonly<Record<string, string>>]> = [];
let order = 0;

/** The one at-rule context whose rules always apply. */
const UNCONDITIONAL = "@layer dev-toolbar";

/**
 * Both sheets, in injection order. A rule inside any other at-rule is conditional, so it is
 * recorded as unreadable.
 */
function collect(css: string): void {
  for (const rule of styleRules(css)) {
    const conditional = rule.enclosing.some((at) => at !== UNCONDITIONAL);
    const decls = parseDeclarations(rule.block, rule.prelude);
    if (Object.keys(decls).length === 0) continue;
    // The list inside `:where(h1, h2)` is one selector.
    for (const trimmed of splitTopLevel(rule.prelude, ",")) {
      const steps = conditional ? null : parseSelector(trimmed);
      if (steps === null) unreadable.push([trimmed, decls]);
      else {
        rules.push({ steps, decls, order });
        order += 1;
      }
    }
  }
}

collect(CORE_CSS);
collect(KIT_CSS);

/** An element as its attribute selectors, outermost ancestor first. */
type Element = readonly (readonly string[])[];

function parseElement(element: Element): readonly (readonly Attr[])[] {
  return element.map((level) =>
    level.map((text) => {
      const attr = parseAttr(text);
      if (attr === null) throw new Error(`unreadable fixture attribute "${text}"`);
      return attr;
    }),
  );
}

type ParsedElement = readonly (readonly Attr[])[];

/** `[name]` is satisfied by any value; `[name="v"]` only by that value. */
function attrMatches(condition: Attr, attrs: readonly Attr[]): boolean {
  return attrs.some(
    (a) =>
      a.name === condition.name && (condition.value === undefined || a.value === condition.value),
  );
}

function compoundMatches(compound: Compound, attrs: readonly Attr[]): boolean {
  return (
    compound.attrs.every((a) => attrMatches(a, attrs)) &&
    compound.nots.every((a) => !attrMatches(a, attrs))
  );
}

function matchesAt(steps: readonly Step[], i: number, element: ParsedElement, j: number): boolean {
  if (j < 0) return false;
  const step = steps[i] as Step;
  if (!compoundMatches(step.compound, element[j] as readonly Attr[])) return false;
  if (i === 0) return true;
  if (step.combinator === "child") return matchesAt(steps, i - 1, element, j - 1);
  for (let k = j - 1; k >= 0; k -= 1) if (matchesAt(steps, i - 1, element, k)) return true;
  return false;
}

function matches(steps: readonly Step[], element: ParsedElement): boolean {
  return matchesAt(steps, steps.length - 1, element, element.length - 1);
}

/** `:not()` takes the specificity of its argument, so a `[attr]` arg counts 1. */
function specificity(steps: readonly Step[]): number {
  return steps.reduce((n, s) => n + s.compound.attrs.length + s.compound.nots.length, 0);
}

/** The winning value of `property` on `element`, or undefined. */
function resolve(element: Element, property: string): string | undefined {
  const parsed = parseElement(element);
  let best: { spec: number; order: number; value: string } | undefined;
  for (const rule of rules) {
    const value = rule.decls[property];
    if (value === undefined) continue;
    if (!matches(rule.steps, parsed)) continue;
    const spec = specificity(rule.steps);
    if (best === undefined || spec > best.spec || (spec === best.spec && rule.order > best.order)) {
      best = { spec, order: rule.order, value };
    }
  }
  return best?.value;
}

/** Every geometry property any rule sets on `element`, winner only. */
function geometryOf(element: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const property of GEOMETRY) {
    const value = resolve(element, property);
    if (value !== undefined) out[property] = value;
  }
  return out;
}

const ROOT = ["[data-dev-toolbar]"] as const;
const KIND_ACTION = '[data-dtb-kind="action"]';
const KIND_TAG = '[data-dtb-kind="tag"]';
const PART_TRIGGER = '[data-dtb-part="trigger"]';

/** Wrong but plausible. */
const ACTION_AS_TRIGGER: Element = [ROOT, [PART_TRIGGER, KIND_ACTION]];
/** `span[data-dtb-part="trigger"]` is a sanctioned readout. */
const TAG_AS_TRIGGER: Element = [ROOT, [PART_TRIGGER, KIND_TAG]];
const PLAIN_TRIGGER: Element = [ROOT, [PART_TRIGGER]];
/**
 * With the part first-party panel buttons carry: a guard written `:not([data-dtb-part])` would
 * strip the reset off them.
 */
const PANEL_ACTION: Element = [
  ROOT,
  ['[data-dtb-part="panel"]'],
  ['[data-dtb-part="env-action"]', KIND_ACTION],
];
const PANEL_TAG: Element = [ROOT, ['[data-dtb-part="panel"]'], [KIND_TAG]];
/** Legitimate, and deliberately unguarded. */
const CHIP_AS_TRIGGER: Element = [ROOT, [PART_TRIGGER, '[data-dtb-kind="chip"]']];

/**
 * Unreadable rules that may declare geometry, by exact selector text, so a new rule of the same
 * shape fails closed.
 */
const GEOMETRY_ALLOWLIST: readonly string[] = [
  // Core's element defaults have zero specificity (`:where(...)`), so none can win on a bar chip.
  "[data-dev-toolbar] :where(:not([data-dtb-embed] *))",
  "[data-dev-toolbar] :where(:not([data-dtb-embed] *))::before",
  "[data-dev-toolbar] :where(:not([data-dtb-embed] *))::after",
  "[data-dev-toolbar] :where(button):where(:not([data-dtb-embed] *))",
  "[data-dev-toolbar] :where(blockquote, dd, dl, figure, h1, h2, h3, h4, h5, h6, p, pre):where(:not([data-dtb-embed] *))",
  "[data-dev-toolbar] :where(menu, ol, ul):where(:not([data-dtb-embed] *))",
  '[data-dev-toolbar] :where(input:not([type="color"]):not([type="checkbox"])):where(:not([data-dtb-embed] *))',
  "[data-dev-toolbar] :where(select):where(:not([data-dtb-embed] *))",
  "[data-dev-toolbar] :where(textarea):where(:not([data-dtb-embed] *))",

  // Pseudo-elements size themselves, not the chip.
  '[data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="item"]:not(:first-child)::before',
  '[data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="overflow-button"]:not(:first-child)::before',
  '[data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="settings-button"]:not(:first-child)::before',
  "[data-dev-toolbar] [data-dtb-legend]::after",

  // Settings controls live in core's popup and cannot be a kit bar trigger.
  '[data-dev-toolbar] [data-dtb-part="settings-section"] > legend:where(:not([data-dtb-embed] *))',

  // The subjects of these can't be a bar trigger: all three are inside a panel.
  '[data-dev-toolbar] [data-dtb-kind="glyph"] > *',
  '[data-dev-toolbar] [data-dtb-kind="rows"] dd',
  '[data-dev-toolbar] [data-dtb-kind="rows"] dd > [data-dtb-kind="action"]',
  '[data-dev-toolbar] [data-dtb-kind="toolbar"]:last-child:not(:only-child)',

  // Its subject sits inside `panel-body`.
  '[data-dev-toolbar] [data-dtb-part="panel"][data-dtb-close="true"] [data-dtb-part="panel-body"] > * > :first-child:where(:not([data-dtb-embed] *))',
  '[data-dev-toolbar] [data-dtb-part="panel"][data-dtb-close="true"] [data-dtb-part="panel-body"] > * > [data-dtb-bleed]:first-child:where(:not([data-dtb-embed] *))',
];

describe("the kit action reset and core's bar trigger", () => {
  it("parses enough of both sheets to be a cascade", () => {
    expect(rules.length).toBeGreaterThan(60);
  });

  /**
   * Any unreadable rule with geometry fails: `[data-dtb-part="item"] > button` could reach a chip
   * without naming the trigger.
   */
  it("has no unparsed rule that declares geometry", () => {
    const dangerous = unreadable.filter(
      ([selector, decls]) =>
        !GEOMETRY_ALLOWLIST.includes(selector) && Object.keys(decls).some(declaresGeometry),
    );
    expect(dangerous).toEqual([]);
  });

  /** not vacuous */
  it("allowlists a rule that is actually there", () => {
    for (const selector of GEOMETRY_ALLOWLIST) {
      expect(unreadable.map(([s]) => s)).toContain(selector);
    }
  });

  /** held out, not read as absolute */
  it("records a conditional rule as unreadable", () => {
    expect(unreadable.map(([s]) => s)).toContain('[data-dev-toolbar] [data-dtb-part="trigger"]');
  });

  it.each([
    ["an Action", ACTION_AS_TRIGGER],
    ["a Tag", TAG_AS_TRIGGER],
    ["a Chip", CHIP_AS_TRIGGER],
  ])("leaves %s used as a bar trigger with the bar's own geometry", (_name, element) => {
    expect(geometryOf(element)).toEqual(geometryOf(PLAIN_TRIGGER));
  });

  /** Spelled out, so a failure names the defect. */
  it.each([
    ["an Action", ACTION_AS_TRIGGER],
    ["a Tag", TAG_AS_TRIGGER],
  ])("gives %s on the bar the bar's padding, no border and no font step", (_name, element) => {
    expect(resolve(element, "padding")).toBe("0 var(--dtb-item-padding-x)");
    expect(resolve(element, "border")).toBe("0");
    expect(resolve(element, "min-height")).toBeUndefined();
    expect(resolve(element, "font-size")).toBeUndefined();
  });

  it("still applies the panel control reset to an Action in a panel", () => {
    expect(resolve(PANEL_ACTION, "padding")).toBe("0 var(--dtb-control-padding-x)");
    expect(resolve(PANEL_ACTION, "border")).toBe("1px solid var(--dtb-border)");
    expect(resolve(PANEL_ACTION, "min-height")).toBe("var(--dtb-control-height)");
  });

  it("still applies the tag reset to a Tag in a panel", () => {
    expect(resolve(PANEL_TAG, "padding")).toBe("0 var(--dtb-space-1)");
    expect(resolve(PANEL_TAG, "font-size")).toBe("calc(var(--dtb-font-size) - 1px)");
  });

  /**
   * `chip` declares no geometry core's trigger rule doesn't, so it needs no guard. This also proves
   * the guard isn't handed out to everything.
   */
  it("leaves the chip kind unguarded", () => {
    expect(KIT_CSS).toContain('[data-dtb-kind="chip"] {');
  });
});
