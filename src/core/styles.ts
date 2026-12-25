import { CORE_CSS } from "./css";

const STYLE_ATTRIBUTE = "data-dev-toolbar-styles";
const CORE_STYLE_ENTRY = "core";

/**
 * Injects a stylesheet once per document per entry, deduplicated through the DOM so two bundled
 * copies still inject once. Never call at module scope: `sideEffects` in package.json depends on
 * it.
 *
 * Kept in step by hand with `ensureStyleSheet` in `src/runtime/styles.ts`, which core may not
 * import.
 */
export function ensureStyles(
  entry: string = CORE_STYLE_ENTRY,
  css: string = CORE_CSS,
  doc?: Document,
  nonce?: string,
): HTMLStyleElement | null {
  const target = doc ?? (typeof document === "undefined" ? null : document);
  if (!target?.head) return null;

  // Compares the attribute instead of building a selector: a `"` in `entry` would make
  // `querySelector` throw.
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

export { CORE_CSS };
