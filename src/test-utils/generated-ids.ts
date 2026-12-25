/**
 * `useId()`'s format differs between React 18 and 19, so its values must stay out of pinned DOM
 * literals.
 */

/**
 * `html` with every `id` and `aria-describedby` value replaced by `#`. A literal then can't catch a
 * dangling reference or a wrong count: assert those with `describedBy` and `describedByIds`.
 */
export function canonicaliseIds(html: string): string {
  // The lookbehind, not `\b`: `\bid=` also matches the tail of `data-dtb-ext-id="metrics"`.
  return html.replace(/(?<![\w-])(id|aria-describedby)="[^"]*"/g, '$1="#"');
}

export function describedByIds(element: Element): string[] {
  const value = element.getAttribute("aria-describedby");
  return value === null ? [] : value.split(/\s+/).filter((id) => id !== "");
}

/** The elements an `aria-describedby` resolves to. A `null` entry is a dangling reference. */
export function describedBy(element: Element): (Element | null)[] {
  const doc = element.ownerDocument;
  return describedByIds(element).map((id) => doc.getElementById(id));
}

/** What a screen reader would read out as the description: the targets' text, joined. */
export function description(element: Element): string {
  return describedBy(element)
    .map((target) => target?.textContent ?? "")
    .join(" ");
}
