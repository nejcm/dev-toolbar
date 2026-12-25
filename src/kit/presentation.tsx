/**
 * Bar presentation: presets, a consumer-supplied icon, a render callback and an accessible-name
 * override. The helpers decide which parts to paint and each extension paints its own DOM
 * (ADR-004).
 */
import type { ReactNode } from "react";
import type { CompactPreset } from "../core/contract";
import { Glyph, hasPaintableIcon } from "./controls";
import type { SpanProps } from "./controls";

export type { CompactPreset } from "../core/contract";

const PRESET_SET = {
  default: true,
  icon: true,
  "icon-value": true,
  "icon-label": true,
  label: true,
  value: true,
} satisfies Record<CompactPreset, true>;

/** Every compact presentation preset, in Settings menu order. */
export const ALL_PRESETS: readonly CompactPreset[] = Object.keys(PRESET_SET) as CompactPreset[];

/** `"short"` is the bar word; the `⋮` menu always forces `"full"`. */
export type CompactText = "none" | "short" | "full";

export interface CompactParts {
  /** False when the preset names no icon, or none was supplied. */
  icon: boolean;
  text: CompactText;
  value: boolean;
}

/** What a `render` callback is told about the control it is painting. */
export interface CompactRenderContext {
  preset: CompactPreset;
  icon?: ReactNode;
  /** True in the `⋮` overflow menu rather than the bar. */
  isOverflowed: boolean;
  /** True while this extension's panel is the open one. */
  isPanelOpen: boolean;
  /** What the preset would have painted. */
  fallback: ReactNode;
}

/** The presentation of one bar control. */
export interface CompactPresentation<TView> {
  /** Defaults to `"default"`. */
  preset?: CompactPreset;
  /** A node, or a function of the view data. */
  icon?: ReactNode | ((data: TView) => ReactNode);
  /**
   * Replaces the control's children only: the extension keeps its element, state attributes and
   * handlers. Return `undefined` to fall through to the preset.
   */
  render?: (data: TView, ctx: CompactRenderContext) => ReactNode;
  /**
   * Overrides the control's `aria-label`. A whitespace-only return is
   * ignored — an unnamed icon-only control is worse than an awkwardly named
   * one. `title` is not overridable; it explains, it does not name.
   */
  name?: (data: TView) => string;
}

/** The full shape, or a bare preset as shorthand. */
export type CompactPresentationInput<TView> = CompactPreset | CompactPresentation<TView>;

/** A `CompactPresentation` with its preset filled in. What extensions hold. */
export interface ResolvedCompactPresentation<TView> extends CompactPresentation<TView> {
  preset: CompactPreset;
}

/** Where a control is painted, and whether it has an icon. */
export interface CompactPartsOptions {
  /** Whether an icon was supplied — after resolving a function `icon`. */
  hasIcon: boolean;
  isOverflowed: boolean;
}

/**
 * Which parts a preset paints; `null` for `"default"`, so an extension's default output stays
 * structurally unchanged.
 *
 * Two guarantees: `"icon"` with no icon paints text, and the `⋮` menu always paints `"full"` text.
 */
export function resolveCompactParts(
  preset: CompactPreset,
  { hasIcon, isOverflowed }: CompactPartsOptions,
): CompactParts | null {
  if (preset === "default") {
    return null;
  }

  const icon = hasIcon && preset !== "label" && preset !== "value";
  const value = preset === "icon-value" || preset === "value";
  const bare = preset === "icon" && !hasIcon;
  const wantsText = preset === "icon-label" || preset === "label" || bare;

  let text: CompactText = "none";
  if (isOverflowed) {
    text = "full";
  } else if (wantsText) {
    text = "short";
  }

  return { icon, text, value };
}

export function resolvePresentation<TView>(
  input: CompactPresentationInput<TView> | undefined,
): ResolvedCompactPresentation<TView> {
  if (input === undefined) {
    return { preset: "default" };
  }
  if (typeof input === "string") {
    return { preset: input };
  }
  return { ...input, preset: input.preset ?? "default" };
}

/** Replaces the factory preset with a slot preset; same object when unset or it matches. */
export function withSlotPreset<TView>(
  presentation: ResolvedCompactPresentation<TView>,
  slotPreset: CompactPreset | undefined,
): ResolvedCompactPresentation<TView> {
  return slotPreset === undefined || slotPreset === presentation.preset
    ? presentation
    : { ...presentation, preset: slotPreset };
}

/**
 * Resolves a function `icon`. Render the result as a node, never as `<Icon />`, which would remount
 * it every render.
 */
export function resolveIcon<TView>(
  icon: CompactPresentation<TView>["icon"],
  data: TView,
): ReactNode {
  return typeof icon === "function" ? icon(data) : icon;
}

/** What `"default"` paints in each place. It differs per extension. */
export interface CompactDefaults {
  bar: CompactParts;
  overflow: CompactParts;
}

/** Where a control is painted, and what `"default"` means there. */
export interface CompactControlOptions {
  isOverflowed: boolean;
  defaults: CompactDefaults;
}

export interface CompactControl {
  icon: ReactNode;
  parts: CompactParts;
}

/**
 * One control's icon and parts. `parts.icon` is true only when `icon` is paintable, checked per
 * control because a function `icon` can return nothing for one and a node for the next.
 */
export function resolveCompactControl<TView>(
  presentation: ResolvedCompactPresentation<TView>,
  view: TView,
  { isOverflowed, defaults }: CompactControlOptions,
): CompactControl {
  const icon = resolveIcon(presentation.icon, view);
  const hasIcon = hasPaintableIcon(icon);
  const parts = resolveCompactParts(presentation.preset, { hasIcon, isOverflowed });
  const chosen = parts ?? (isOverflowed ? defaults.overflow : defaults.bar);
  return { icon, parts: chosen.icon && !hasIcon ? { ...chosen, icon: false } : chosen };
}

/** Leaves `parts.value` to the caller, which paints its own value and state children. */
export interface CompactPartsContent {
  parts: CompactParts;
  icon: ReactNode;
  /** In practice this extension's `data-dtb-part`. */
  iconProps?: SpanProps;
  /** The short bar word, painted when `parts.text` is `"short"`. */
  short: ReactNode;
  /** The full identity, painted when `parts.text` is `"full"`. */
  full: ReactNode;
  /** Attributes for the text `<span>`. */
  textProps?: SpanProps;
}

/**
 * Paints one bar control's icon and text, as `Chip` children. Take `parts` from
 * `resolveCompactControl`: it guarantees that `parts.icon` means the icon is paintable.
 */
export function renderCompactParts({
  parts,
  icon,
  iconProps,
  short,
  full,
  textProps,
}: CompactPartsContent): ReactNode {
  return (
    <>
      {parts.icon ? <Glyph {...iconProps}>{icon}</Glyph> : null}
      {parts.text === "none" ? null : (
        <span {...textProps}>{parts.text === "full" ? full : short}</span>
      )}
    </>
  );
}

export interface CompactPlace {
  isOverflowed: boolean;
  isPanelOpen: boolean;
  /** Required so it cannot be silently dropped. */
  icon: ReactNode;
}

/**
 * Calls a `render` callback, or returns `fallback` when there is none or it returns `undefined`.
 * Honoured in the `⋮` menu too, the exception to "the menu always paints text" (ADR-004).
 */
export function renderCompact<TView>(
  presentation: ResolvedCompactPresentation<TView>,
  view: TView,
  { icon, isOverflowed, isPanelOpen }: CompactPlace,
  fallback: ReactNode,
): ReactNode {
  if (presentation.render === undefined) {
    return fallback;
  }
  const rendered = presentation.render(view, {
    preset: presentation.preset,
    icon,
    isOverflowed,
    isPanelOpen,
    fallback,
  });
  return rendered === undefined ? fallback : rendered;
}

/**
 * The `name` override, or `undefined` when it is only whitespace, so no control writes an empty
 * `aria-label`.
 */
export function resolveNameOverride<TView>(
  name: ((data: TView) => string) | undefined,
  data: TView,
): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  const overridden = name(data);
  return overridden.trim() === "" ? undefined : overridden;
}

/** The `name` override when it says something, otherwise the extension's own name. */
export function resolveAccessibleName<TView>(
  name: ((data: TView) => string) | undefined,
  data: TView,
  fallback: string,
): string {
  return resolveNameOverride(name, data) ?? fallback;
}
