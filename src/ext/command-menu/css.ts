/**
 * Styles for `/ext/command-menu`. The overlay is `position: fixed` inside the toolbar root,
 * which sets no containing block, so it covers the viewport.
 */
import { KIT_CSS, createStyleInjector, ensureKitStyles } from "@nejcm/dev-toolbar/kit";

const COMMAND_MENU_EXTENSION_CSS = String.raw`@layer dev-toolbar {
  [data-dev-toolbar] [data-dtb-part="cmd-trigger"] {
    font-family: var(--dtb-font-mono);
  }

  /* The monospace faces lack ⌘⌃⌥⇧; the UI face draws them slightly low, so they are sized
     up. */
  [data-dev-toolbar] [data-dtb-part="cmd-glyph"] {
    font-family: var(--dtb-font-family);
    font-size: 1.18em;
    line-height: 1;
  }

  /* Modal, so above everything the toolbar root paints, including the ⋮ popup at 1. */
  [data-dev-toolbar] [data-dtb-part="cmd-scrim"] {
    position: fixed;
    inset: 0;
    z-index: 2;
    background: rgba(0, 0, 0, 0.32);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-dialog"] {
    position: fixed;
    z-index: 3;
    top: 12vh;
    /* Physical on purpose: inset-inline-start: 50% is not equivalent under rtl. */
    left: 50%;
    transform: translateX(-50%);
    width: min(560px, calc(100vw - 32px));
    max-height: min(60vh, 520px);
    display: flex;
    flex-direction: column;
    background: var(--dtb-panel-bg);
    color: var(--dtb-fg);
    border: 1px solid var(--dtb-border);
    border-radius: calc(var(--dtb-radius) * 2);
    box-shadow: var(--dtb-shadow);
    font-family: var(--dtb-font-family);
    font-size: calc(var(--dtb-font-size) + 1px);
    overflow: hidden;
  }

  /* A surface, not a form field, so it opts out of core's field geometry. */
  [data-dev-toolbar] [data-dtb-part="cmd-input"] {
    flex: 0 0 auto;
    width: 100%;
    box-sizing: border-box;
    min-height: 0;
    padding: var(--dtb-space-3) var(--dtb-space-4);
    border: 0;
    border-bottom: 1px solid var(--dtb-border);
    border-radius: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: calc(var(--dtb-font-size) + 3px);
    outline: none;
  }

  /* Stated here because this part ties core's focus rule and would beat it by injection
     order. */
  [data-dev-toolbar] [data-dtb-part="cmd-input"]:focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -2px;
  }

  [data-dev-toolbar] [data-dtb-part="cmd-list"] {
    flex: 1 1 auto;
    overflow: auto;
    padding: var(--dtb-space-2);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-section"] {
    padding: var(--dtb-space-3) var(--dtb-space-3) var(--dtb-space-1);
    color: var(--dtb-muted);
    font-size: calc(var(--dtb-font-size) - 1px);
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  [data-dev-toolbar] [data-dtb-part="cmd-section"]:first-child {
    padding-top: var(--dtb-space-1);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option"] {
    display: flex;
    align-items: center;
    gap: var(--dtb-space-3);
    min-height: 32px;
    padding: var(--dtb-space-1) var(--dtb-space-3);
    border-radius: var(--dtb-radius);
    cursor: pointer;
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option"][aria-selected="true"] {
    background: var(--dtb-item-active-bg);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option"][aria-busy="true"] {
    cursor: progress;
    color: var(--dtb-muted);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option-label"] {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option-group"] {
    flex: 0 0 auto;
    color: var(--dtb-muted);
    font-size: calc(var(--dtb-font-size) - 1px);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-option-hint"] {
    flex: 0 0 auto;
    color: var(--dtb-muted);
    font-family: var(--dtb-font-mono);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-empty"] {
    padding: var(--dtb-space-5) var(--dtb-space-4);
    text-align: center;
  }

  [data-dev-toolbar] [data-dtb-part="cmd-error"] {
    padding: var(--dtb-space-2) var(--dtb-space-4);
    border-top: 1px solid var(--dtb-border);
    background: var(--dtb-danger-bg);
    color: var(--dtb-danger);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-footer"] {
    display: flex;
    gap: var(--dtb-space-4);
    padding: var(--dtb-space-2) var(--dtb-space-4);
    border-top: 1px solid var(--dtb-border);
    color: var(--dtb-muted);
    font-size: calc(var(--dtb-font-size) - 1px);
  }

  [data-dev-toolbar] [data-dtb-part="cmd-footer"] kbd {
    font-family: var(--dtb-font-mono);
  }
}
`;

// Repeats KIT_CSS so the export stands alone; automatic injection deduplicates it.
export const COMMAND_MENU_CSS = `${KIT_CSS}\n${COMMAND_MENU_EXTENSION_CSS}`;

const injectCommandMenuStyles = createStyleInjector("ext-command-menu", COMMAND_MENU_EXTENSION_CSS);

export function ensureCommandMenuStyles(doc?: Document, nonce?: string): HTMLStyleElement | null {
  ensureKitStyles(doc, nonce);
  return injectCommandMenuStyles(doc, nonce);
}
