/** Styles for `/ext/environment`. */
import { KIT_CSS, createStyleInjector, ensureKitStyles } from "@nejcm/dev-toolbar/kit";

const ENVIRONMENT_EXTENSION_CSS = String.raw`@layer dev-toolbar {
  [data-dev-toolbar] [data-dtb-part="env-alert"] {
    display: inline-flex;
    align-items: center;
    gap: var(--dtb-space-1);
    padding: 0 var(--dtb-space-1);
    border-radius: var(--dtb-radius);
    background: var(--dtb-danger-bg);
    color: var(--dtb-danger);
    font-family: var(--dtb-font-mono);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  [data-dev-toolbar] [data-dtb-part="env-panel"] {
    display: flex;
    flex-direction: column;
    gap: var(--dtb-space-3);
    height: 100%;
    min-height: 0;
  }

  [data-dev-toolbar] [data-dtb-part="env-banner"] {
    flex: 0 0 auto;
    background: var(--dtb-danger-bg);
    color: var(--dtb-danger);
    border: 1px solid var(--dtb-danger);
  }

  [data-dev-toolbar] [data-dtb-part="env-body"] {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    display: flex;
    flex-direction: column;
    /* Must clearly exceed a section's own row gap: only air and a legend separate sections. */
    gap: var(--dtb-space-5);
  }

  /* An unbreakable hostname or build id must wrap, not widen the value column. */
  [data-dev-toolbar] [data-dtb-part="env-rows"] dd {
    word-break: break-word;
  }

  [data-dev-toolbar] [data-dtb-part="env-row-value"][data-dtb-alarming="true"] {
    color: var(--dtb-danger);
  }

  [data-dev-toolbar] [data-dtb-part="env-missing"] {
    color: var(--dtb-muted);
    font-family: var(--dtb-font-family);
    font-style: italic;
  }

  [data-dev-toolbar] [data-dtb-part="env-tag"] {
    margin-inline-start: var(--dtb-chip-gap);
    font-family: var(--dtb-font-family);
    color: var(--dtb-muted);
    background: var(--dtb-item-hover-bg);
    vertical-align: 1px;
  }

  [data-dev-toolbar] [data-dtb-part="env-tag"][data-dtb-tag="masked"] {
    color: var(--dtb-warn);
    background: var(--dtb-warn-bg);
  }

  /* The part and kind pair outranks the kit's muted default. */
  [data-dev-toolbar] [data-dtb-part="env-empty"][data-dtb-kind="empty"] {
    display: flex;
    flex-direction: column;
    gap: var(--dtb-space-2);
    max-width: 70ch;
    color: var(--dtb-fg);
  }

  [data-dev-toolbar] [data-dtb-part="env-empty"] code {
    font-family: var(--dtb-font-mono);
  }

  /* Lines up with the legends' rules. */
  [data-dev-toolbar] [data-dtb-part="env-actions"] {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--dtb-space-2);
    flex: 0 0 auto;
    padding-top: var(--dtb-space-3);
    border-top: 1px solid var(--dtb-border);
  }

  [data-dev-toolbar] [data-dtb-part="env-action"]:focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -1px;
  }

  [data-dev-toolbar] [data-dtb-part="env-overflow"] {
    display: flex;
    flex-direction: column;
    gap: var(--dtb-space-1);
    padding: 0;
    background: none;
    border: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    text-align: start;
  }
}
`;

// Repeats KIT_CSS so the export stands alone; automatic injection deduplicates it.
export const ENVIRONMENT_CSS = `${KIT_CSS}\n${ENVIRONMENT_EXTENSION_CSS}`;

const ENVIRONMENT_STYLE_ENTRY = "ext-environment";
const injectEnvironmentStyles = createStyleInjector(
  ENVIRONMENT_STYLE_ENTRY,
  ENVIRONMENT_EXTENSION_CSS,
);

export function ensureEnvironmentStyles(doc?: Document, nonce?: string): HTMLStyleElement | null {
  ensureKitStyles(doc, nonce);
  return injectEnvironmentStyles(doc, nonce);
}
