/**
 * The dedup key is a DOM attribute, not a module flag, so two bundled copies of the package still
 * inject once.
 */

export const STYLE_ATTRIBUTE = "data-dev-toolbar-styles";

/**
 * Injects a stylesheet once per document and returns its element, or `null` with no document.
 *
 * @param entry Unique per stylesheet, e.g. `"ext-metrics"`.
 *
 * @param nonce CSP nonce, applied only when the element is created: the first writer wins.
 */
export function ensureStyleSheet(
  entry: string,
  css: string,
  doc?: Document,
  nonce?: string,
): HTMLStyleElement | null {
  const target = doc ?? (typeof document === "undefined" ? null : document);
  if (!target?.head) return null;
  // Compared directly rather than escaped into a selector.
  const existing = Array.from(
    target.head.querySelectorAll<HTMLStyleElement>(`style[${STYLE_ATTRIBUTE}]`),
  ).find((node) => node.getAttribute(STYLE_ATTRIBUTE) === entry);
  if (existing) return existing;
  const style = target.createElement("style");
  style.setAttribute(STYLE_ATTRIBUTE, entry);
  if (nonce) style.nonce = nonce;
  style.textContent = css;
  target.head.appendChild(style);
  return style;
}
