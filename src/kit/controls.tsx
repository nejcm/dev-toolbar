/**
 * Thin, stateless controls over the kit stylesheet. They have no variants or colour props: theming
 * is `--dtb-*` tokens and attributes (docs/styling.md).
 */
import { forwardRef } from "react";
import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from "react";
import type { SeverityWithOverride } from "./types";

type DataAttributes = { [name: `data-${string}`]: string | undefined };

export type SpanProps = HTMLAttributes<HTMLSpanElement> & DataAttributes;

export type ActionProps = ButtonHTMLAttributes<HTMLButtonElement> & DataAttributes;

/**
 * A **panel** button, defaulting to `type="button"`. Not for a bar trigger: write that element
 * yourself and put kit controls inside it (docs/kit.md, "Action is a panel control").
 */
export const Action = forwardRef<HTMLButtonElement, ActionProps>(function Action(
  { type = "button", ...rest },
  ref,
) {
  return <button {...rest} ref={ref} type={type} data-dtb-kind="action" />;
});

export type GlyphProps = SpanProps;

/**
 * A consumer-supplied icon, sized to `--dtb-glyph-size` and `aria-hidden` by default. Where the
 * icon is the control's name, pass `aria-hidden={false}` with a `role` and `aria-label`.
 */
export const Glyph = forwardRef<HTMLSpanElement, GlyphProps>(function Glyph(
  { "aria-hidden": ariaHidden = "true", ...rest },
  ref,
) {
  return <span {...rest} ref={ref} aria-hidden={ariaHidden} data-dtb-kind="glyph" />;
});

/**
 * False for the values React paints nothing for. A plain `!= null` test would paint an empty glyph,
 * which still takes the flex `gap`, for `(v) => v.enabled && <Icon />`.
 *
 * Shallow: `[]`, `<></>` or a component returning `null` still count as an icon. Return `undefined`
 * to say "no icon".
 */
export function hasPaintableIcon(icon: ReactNode): boolean {
  return icon !== undefined && icon !== null && icon !== false && icon !== true && icon !== "";
}

export interface ChipProps extends SpanProps {
  /** Optional; `undefined`/`null` renders nothing, not an empty span (the chip's `gap` would still apply). */
  label?: ReactNode;
  /** A consumer-supplied icon, rendered after the dot inside a `Glyph`. */
  icon?: ReactNode;
  iconProps?: GlyphProps;
  value?: ReactNode;
  /**
   * Colours the dot and the value only. Set `data-dtb-severity` as well to mark the chip itself.
   */
  severity?: SeverityWithOverride;
  dotProps?: SpanProps;
  labelProps?: SpanProps;
  valueProps?: SpanProps;
}

/**
 * A dot, an optional icon, label and value, then any children.
 *
 * Slot props carry a site's own `data-dtb-part`. The label gets no `data-dtb-kind` unless
 * `labelProps` sets one, and `iconProps` cannot override the glyph's.
 */
export const Chip = forwardRef<HTMLSpanElement, ChipProps>(function Chip(
  { children, dotProps, icon, iconProps, label, labelProps, severity, value, valueProps, ...rest },
  ref,
) {
  return (
    <span {...rest} ref={ref} data-dtb-kind="chip">
      <span data-dtb-kind="dot" data-dtb-severity={severity} aria-hidden="true" {...dotProps} />
      {hasPaintableIcon(icon) ? <Glyph {...iconProps}>{icon}</Glyph> : null}
      {label === undefined || label === null ? null : <span {...labelProps}>{label}</span>}
      {value === undefined || value === null ? null : (
        <span data-dtb-kind="value" data-dtb-severity={severity} {...valueProps}>
          {value}
        </span>
      )}
      {children}
    </span>
  );
});

type NoteElement = "label" | "p" | "span";

export interface NoteProps extends HTMLAttributes<HTMLElement>, DataAttributes {
  as?: NoteElement;
}

/** Muted, margin-free secondary text. */
export const Note = forwardRef<HTMLElement, NoteProps>(function Note(
  { as: Element = "p", ...rest },
  ref,
) {
  return <Element {...rest} ref={ref as never} data-dtb-kind="note" />;
});

type BannerElement = "div" | "p";

export interface BannerProps extends HTMLAttributes<HTMLElement>, DataAttributes {
  as?: BannerElement;
  /** Colours this element only. Optional, for sites with their own tone vocabulary. */
  severity?: SeverityWithOverride;
}

/**
 * A padded, rounded message. Give it a `role`, or it is announced to nobody: `role="alert"`
 * interrupts, `role="status"` waits.
 */
export const Banner = forwardRef<HTMLElement, BannerProps>(function Banner(
  { as: Element = "p", severity, ...rest },
  ref,
) {
  return (
    <Element
      {...rest}
      ref={ref as never}
      data-dtb-kind="banner"
      data-dtb-severity={severity ?? rest["data-dtb-severity"]}
    />
  );
});

export type TagProps = SpanProps;

/**
 * A small inline marker beside a value, for panels. Not for a bar trigger (docs/kit.md, "Action is
 * a panel control").
 */
export const Tag = forwardRef<HTMLSpanElement, TagProps>(function Tag(rest, ref) {
  return <span {...rest} ref={ref} data-dtb-kind="tag" />;
});

type EmptyStateElement = "div" | "p";

export interface EmptyStateProps extends HTMLAttributes<HTMLElement>, DataAttributes {
  as?: EmptyStateElement;
}

/** The muted placeholder a panel shows when it has nothing to list. */
export const EmptyState = forwardRef<HTMLElement, EmptyStateProps>(function EmptyState(
  { as: Element = "div", ...rest },
  ref,
) {
  return <Element {...rest} ref={ref as never} data-dtb-kind="empty" />;
});

/** The panel search box. The extension owns the state, so it can filter against it or reset it. */
export interface SearchFieldProps
  extends
    Omit<InputHTMLAttributes<HTMLInputElement>, "aria-label" | "onChange" | "type" | "value">,
    DataAttributes {
  value: string;
  /** Receives the new value, not the event — every site reads only that. */
  onChange: (value: string) => void;
  /**
   * Written as `aria-label`. Required, because a placeholder alone does not name the input.
   * `aria-labelledby` wins when present.
   */
  label: string;
}

/** A `type="search"` input with an accessible name it cannot be built without. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { label, onChange, value, ...rest },
  ref,
) {
  return (
    <input
      {...rest}
      ref={ref}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      type="search"
      aria-label={label}
      data-dtb-kind="search"
    />
  );
});

export type RowsProps = HTMLAttributes<HTMLDListElement> & DataAttributes;

/** The two-column `<dl>` grid a panel prints a key/value readout into. */
export const Rows = forwardRef<HTMLDListElement, RowsProps>(function Rows(rest, ref) {
  return <dl {...rest} ref={ref} data-dtb-kind="rows" />;
});

type RowSlotProps = HTMLAttributes<HTMLElement> & DataAttributes;

/** Other props spread onto the `<dd>`; `valueProps` wins on collision. */
export interface RowProps extends RowSlotProps {
  label: ReactNode;
  children?: ReactNode;
  labelProps?: RowSlotProps;
  valueProps?: RowSlotProps;
}

/**
 * A fragment, because each `<dt>` and `<dd>` must be a direct child of the `<Rows>` grid. It
 * therefore takes no `ref`.
 */
export function Row({ children, label, labelProps, valueProps, ...rest }: RowProps): ReactNode {
  return (
    <>
      <dt data-dtb-kind="label" {...labelProps}>
        {label}
      </dt>
      <dd {...rest} data-dtb-kind="value" {...valueProps}>
        {children}
      </dd>
    </>
  );
}

export interface FieldProps extends Omit<NoteProps, "as"> {
  /** The visible label text, rendered before the control. */
  label: ReactNode;
}

/**
 * A `<label>` wrapping its control, so no `id` is needed. An inner `aria-label` wins over this
 * text.
 */
export const Field = forwardRef<HTMLLabelElement, FieldProps>(function Field(
  { children, label, ...rest },
  ref,
) {
  return (
    <Note {...rest} ref={ref as never} as="label">
      {label} {children}
    </Note>
  );
});

/** Props for a single-line text field. */
export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> {
  /** Receives the new value, not the event. */
  onChange?: (value: string) => void;
}

/** `data-dtb-kind="field"` is only a selector hook: core's stylesheet owns field geometry. */
export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { onChange, type = "text", ...rest },
  ref,
) {
  return (
    <input
      {...rest}
      ref={ref}
      type={type}
      onChange={onChange === undefined ? undefined : (event) => onChange(event.target.value)}
      data-dtb-kind="field"
    />
  );
});

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange"> {
  /** Receives the new value, not the event. */
  onChange?: (value: string) => void;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { onChange, ...rest },
  ref,
) {
  return (
    <select
      {...rest}
      ref={ref}
      onChange={onChange === undefined ? undefined : (event) => onChange(event.target.value)}
      data-dtb-kind="field"
    />
  );
});
