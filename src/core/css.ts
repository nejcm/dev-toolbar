/**
 * A byte-identical copy of src/styles.css, edited by hand; css.test.ts fails if the two drift.
 */
export const CORE_CSS = String.raw`/**
 * @nejcm/dev-toolbar core styles. Unlayered consumer CSS wins over this layer without
 * !important.
 *
 * CORE_CSS in src/core/css.ts is a byte-identical copy; css.test.ts fails if the two drift.
 */
@layer dev-toolbar {
  [data-dev-toolbar] {
    --dtb-font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI",
      sans-serif;
    --dtb-font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
    --dtb-font-size: 11px;
    --dtb-bar-height: 32px;
    --dtb-radius: 5px;
    /* --dtb-item-gap feeds the bar's collapse math; --dtb-gap separates rows of the popup
       menu. */
    --dtb-gap: 5px;
    --dtb-item-gap: 18px;
    --dtb-chip-gap: 6px;
    --dtb-padding-x: 8px;
    --dtb-item-padding-x: 7px;
    /* Panel and popup spacing scale, shared so extensions line up. */
    --dtb-space-1: 4px;
    --dtb-space-2: 8px;
    --dtb-space-3: 12px;
    --dtb-space-4: 16px;
    --dtb-space-5: 24px;
    --dtb-panel-padding-x: 14px;
    --dtb-panel-padding-y: 12px;
    --dtb-control-height: 22px;
    --dtb-control-padding-x: 10px;
    --dtb-field-padding-x: 8px;
    --dtb-field-padding-y: 3px;
    --dtb-menu-padding: 4px;
    --dtb-z-index: 2147483000;
    --dtb-bg: #f6f6f7;
    --dtb-fg: #202124;
    /* The weakest foreground: it bounds how dark a state ground above may go
       (contrast.test.ts). */
    --dtb-muted: #5f636a;
    --dtb-border: rgba(0, 0, 0, 0.12);
    /* Composites over the bar's own background, not the page. */
    --dtb-bar-border: rgba(0, 0, 0, 0.07);
    /* Also used as text on --dtb-item-active-bg, by the override banner. */
    --dtb-accent: #4652c9;
    --dtb-item-bg: transparent;
    --dtb-item-hover-bg: rgba(0, 0, 0, 0.04);
    /* Shallow on purpose: these grounds are painted under a chip's own text and must keep it
       at 4.5:1. Pressed is exempt, and lasts only while the pointer is held. */
    --dtb-item-active-bg: rgba(0, 0, 0, 0.08);
    --dtb-item-pressed-bg: rgba(0, 0, 0, 0.12);
    --dtb-panel-bg: #ffffff;
    --dtb-menu-bg: #ffffff;
    --dtb-field-bg: rgba(0, 0, 0, 0.035);
    --dtb-shadow: 0 6px 24px rgba(0, 0, 0, 0.14);
    /* Separate from --dtb-shadow, which the command palette uses. */
    --dtb-menu-shadow: 0 2px 10px rgba(0, 0, 0, 0.08);
    /* Every severity is used as 11-12px text, so each must clear 4.5:1 on the bar, a panel
       and its own -bg tint. contrast.test.ts computes the ratios. */
    --dtb-danger: #b53628;
    --dtb-danger-bg: rgba(181, 54, 40, 0.12);
    --dtb-ok: #187345;
    --dtb-ok-bg: rgba(24, 115, 69, 0.12);
    --dtb-warn: #855b0a;
    --dtb-warn-bg: rgba(133, 91, 10, 0.14);

    position: fixed;
    inset-inline: 0;
    display: flex;
    flex-direction: column;
    max-height: 90vh;
    font-family: var(--dtb-font-family);
    font-size: var(--dtb-font-size);
    line-height: 1.4;
    color: var(--dtb-fg);
    z-index: var(--dtb-z-index);
  }

  /* Element defaults stop at a data-dtb-embed subtree (docs/embedding.md). :where(:not(…))
     adds no specificity. */
  [data-dev-toolbar],
  [data-dev-toolbar] :where(:not([data-dtb-embed] *)),
  [data-dev-toolbar] :where(:not([data-dtb-embed] *))::before,
  [data-dev-toolbar] :where(:not([data-dtb-embed] *))::after {
    box-sizing: border-box;
  }

  /* :where() keeps the reset at zero specificity, so every part rule outranks it. */
  [data-dev-toolbar]
    :where(blockquote, dd, dl, figure, h1, h2, h3, h4, h5, h6, p, pre):where(:not([data-dtb-embed] *)) {
    margin: 0;
  }

  [data-dev-toolbar] :where(menu, ol, ul):where(:not([data-dtb-embed] *)) {
    margin: 0;
    padding: 0;
  }

  /* One focus ring for everything focusable, at the same zero specificity. */
  [data-dev-toolbar]
    :where(a, button, summary, [role="button"], [tabindex]):where(:not([data-dtb-embed] *)):focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -1px;
  }

  /* Without this, an unstyled button in the ⋮ popup shows the UA's face and border. */
  [data-dev-toolbar] :where(button):where(:not([data-dtb-embed] *)) {
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  [data-dev-toolbar][data-dtb-color-scheme="dark"],
  [data-dev-toolbar][data-dtb-color-scheme="system"] {
    color-scheme: light dark;
  }

  [data-dev-toolbar][data-dtb-color-scheme="dark"] {
    --dtb-bg: #17181a;
    --dtb-fg: #e6e6e8;
    --dtb-muted: #9a9ea6;
    --dtb-border: rgba(255, 255, 255, 0.14);
    --dtb-bar-border: rgba(255, 255, 255, 0.07);
    --dtb-accent: #8b95f2;
    --dtb-item-hover-bg: rgba(255, 255, 255, 0.08);
    --dtb-item-active-bg: rgba(0, 0, 0, 0.35);
    --dtb-item-pressed-bg: rgba(0, 0, 0, 0.48);
    --dtb-panel-bg: #1d1e21;
    --dtb-menu-bg: #1d1e21;
    --dtb-field-bg: rgba(0, 0, 0, 0.24);
    --dtb-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
    --dtb-menu-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
    --dtb-danger: #ff7b6b;
    --dtb-danger-bg: rgba(255, 123, 107, 0.16);
    --dtb-ok: #56d39a;
    --dtb-ok-bg: rgba(86, 211, 154, 0.16);
    --dtb-warn: #e5b455;
    --dtb-warn-bg: rgba(229, 180, 85, 0.18);
  }

  @media (prefers-color-scheme: dark) {
    [data-dev-toolbar]:not([data-dtb-color-scheme="light"]) {
      --dtb-bg: #17181a;
      --dtb-fg: #e6e6e8;
      --dtb-muted: #9a9ea6;
      --dtb-border: rgba(255, 255, 255, 0.14);
      --dtb-bar-border: rgba(255, 255, 255, 0.07);
      --dtb-accent: #8b95f2;
      --dtb-item-hover-bg: rgba(255, 255, 255, 0.08);
      --dtb-item-active-bg: rgba(0, 0, 0, 0.35);
      --dtb-item-pressed-bg: rgba(0, 0, 0, 0.48);
      --dtb-panel-bg: #1d1e21;
      --dtb-menu-bg: #1d1e21;
      --dtb-field-bg: rgba(0, 0, 0, 0.24);
      --dtb-shadow: 0 6px 24px rgba(0, 0, 0, 0.5);
      --dtb-menu-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
      --dtb-danger: #ff7b6b;
      --dtb-danger-bg: rgba(255, 123, 107, 0.16);
      --dtb-ok: #56d39a;
      --dtb-ok-bg: rgba(86, 211, 154, 0.16);
      --dtb-warn: #e5b455;
      --dtb-warn-bg: rgba(229, 180, 85, 0.18);
    }
  }

  [data-dev-toolbar][data-dtb-position="bottom"] {
    bottom: 0;
    flex-direction: column-reverse;
  }

  [data-dev-toolbar][data-dtb-position="top"] {
    top: 0;
    flex-direction: column;
  }

  [data-dev-toolbar][data-dtb-density="comfortable"] {
    --dtb-bar-height: 38px;
    --dtb-font-size: 12px;
    --dtb-item-padding-x: 9px;
    --dtb-item-gap: 24px;
    --dtb-panel-padding-x: 18px;
    --dtb-panel-padding-y: 14px;
    --dtb-control-height: 26px;
    --dtb-control-padding-x: 12px;
    --dtb-field-padding-y: 4px;
    --dtb-gap: 7px;
  }

  [data-dev-toolbar] [data-dtb-part="bar"] {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--dtb-item-gap);
    flex: 0 0 auto;
    min-height: var(--dtb-bar-height);
    height: var(--dtb-bar-height);
    padding: 0 var(--dtb-padding-x);
    background: var(--dtb-bg);
    /* Labels are monospace too: ui-sans-serif and ui-monospace have baselines a pixel apart
       at this size. */
    font-family: var(--dtb-font-mono);
    /* Digits must not change width as readouts tick. */
    font-variant-numeric: tabular-nums;
    overflow: hidden;
  }

  [data-dev-toolbar][data-dtb-position="bottom"] [data-dtb-part="bar"] {
    border-top: 1px solid var(--dtb-bar-border);
  }

  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="bar"] {
    border-bottom: 1px solid var(--dtb-bar-border);
  }

  /* display: contents keeps this wrapper out of the root's layout. */
  [data-dev-toolbar] [data-dtb-part="overlay"] {
    display: contents;
  }

  [data-dev-toolbar] [data-dtb-part="region"] {
    display: flex;
    align-items: center;
    gap: var(--dtb-item-gap);
    min-width: 0;
  }

  [data-dev-toolbar] [data-dtb-part="region"][data-dtb-align="end"] {
    justify-content: flex-end;
  }

  [data-dev-toolbar] [data-dtb-part="item"] {
    display: inline-flex;
    align-items: center;
    gap: var(--dtb-chip-gap);
    flex: 0 0 auto;
    max-width: 100%;
  }

  /* Absolutely positioned, not a border: the collapse math measures these hosts, and a
     border would widen each by a pixel. */
  [data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="item"],
  [data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="overflow-button"],
  [data-dev-toolbar] [data-dtb-part="region"] > [data-dtb-part="settings-button"] {
    position: relative;
  }

  [data-dev-toolbar]
    [data-dtb-part="region"]
    > [data-dtb-part="item"]:not(:first-child)::before,
  [data-dev-toolbar]
    [data-dtb-part="region"]
    > [data-dtb-part="overflow-button"]:not(:first-child)::before,
  [data-dev-toolbar]
    [data-dtb-part="region"]
    > [data-dtb-part="settings-button"]:not(:first-child)::before {
    content: "";
    position: absolute;
    inset-inline-start: calc(-0.5 * var(--dtb-item-gap));
    inset-block: 4px;
    width: 1px;
    background: var(--dtb-border);
    pointer-events: none;
  }

  [data-dev-toolbar] [data-dtb-part="trigger"],
  [data-dev-toolbar] [data-dtb-part="overflow-button"],
  [data-dev-toolbar] [data-dtb-part="settings-button"] {
    display: inline-flex;
    align-items: center;
    gap: var(--dtb-chip-gap);
    height: calc(var(--dtb-bar-height) - 10px);
    padding: 0 var(--dtb-item-padding-x);
    border: 0;
    border-radius: var(--dtb-radius);
    background: var(--dtb-item-bg);
    color: inherit;
    font: inherit;
    /* The root's 1.4 line-height would leave a chip's box shorter than its button. */
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 120ms ease;
  }

  @media (prefers-reduced-motion: reduce) {
    [data-dev-toolbar] [data-dtb-part="trigger"],
    [data-dev-toolbar] [data-dtb-part="overflow-button"],
    [data-dev-toolbar] [data-dtb-part="settings-button"] {
      transition: none;
    }
  }

  /* The collapse math reserves the width it measures, so a shrunk button would never be
     unsqueezed. */
  [data-dev-toolbar] [data-dtb-part="overflow-button"],
  [data-dev-toolbar] [data-dtb-part="settings-button"] {
    flex: 0 0 auto;
  }

  [data-dev-toolbar] [data-dtb-part="overflow-button"],
  [data-dev-toolbar] [data-dtb-part="settings-button"] {
    font-size: calc(1em + 3px);
  }

  [data-dev-toolbar] [data-dtb-part="trigger"]:hover,
  [data-dev-toolbar] [data-dtb-part="overflow-button"]:hover,
  [data-dev-toolbar] [data-dtb-part="settings-button"]:hover {
    background: var(--dtb-item-hover-bg);
  }

  [data-dev-toolbar] span[data-dtb-part="trigger"] {
    cursor: default;
  }

  [data-dev-toolbar] span[data-dtb-part="trigger"]:hover {
    background: var(--dtb-item-bg);
  }

  [data-dev-toolbar] [data-dtb-part="trigger"][aria-expanded="true"],
  [data-dev-toolbar] [data-dtb-part="overflow-button"][aria-expanded="true"],
  [data-dev-toolbar] [data-dtb-part="settings-button"][aria-expanded="true"] {
    background: var(--dtb-item-active-bg);
  }

  [data-dev-toolbar] [data-dtb-part="trigger"]:active,
  [data-dev-toolbar] [data-dtb-part="overflow-button"]:active,
  [data-dev-toolbar] [data-dtb-part="settings-button"]:active {
    background: var(--dtb-item-pressed-bg);
  }

  [data-dev-toolbar] [data-dtb-part="trigger"]:focus-visible,
  [data-dev-toolbar] [data-dtb-part="overflow-button"]:focus-visible,
  [data-dev-toolbar] [data-dtb-part="settings-button"]:focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -1px;
  }

  /* Flush on the two edges that meet the bar and the viewport, whose lines are already
     drawn. */
  [data-dev-toolbar] [data-dtb-part="overflow-menu"],
  [data-dev-toolbar] [data-dtb-part="settings-menu"] {
    position: absolute;
    /* Above the panel, a later sibling that can otherwise paint over the popup; below the
       modal command palette. */
    z-index: 1;
    inset-inline-end: 0;
    display: flex;
    flex-direction: column;
    gap: var(--dtb-gap);
    min-width: 210px;
    max-height: 50vh;
    padding: var(--dtb-menu-padding);
    border: 1px solid var(--dtb-border);
    border-inline-end: 0;
    background: var(--dtb-menu-bg);
    box-shadow: var(--dtb-menu-shadow);
    overflow: auto;
  }

  /* Only the corner that touches neither the bar nor the viewport is rounded. */
  [data-dev-toolbar][data-dtb-position="bottom"]
    [data-dtb-part="overflow-menu"],
  [data-dev-toolbar][data-dtb-position="bottom"]
    [data-dtb-part="settings-menu"] {
    border-start-start-radius: var(--dtb-radius);
  }

  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="overflow-menu"],
  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="settings-menu"] {
    border-end-start-radius: var(--dtb-radius);
  }

  [data-dev-toolbar][data-dtb-position="bottom"]
    [data-dtb-part="overflow-menu"],
  [data-dev-toolbar][data-dtb-position="bottom"]
    [data-dtb-part="settings-menu"] {
    bottom: var(--dtb-bar-height);
    border-bottom: 0;
  }

  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="overflow-menu"],
  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="settings-menu"] {
    top: var(--dtb-bar-height);
    border-top: 0;
  }

  [data-dev-toolbar] [data-dtb-part="overflow-menu-item"] {
    display: flex;
    align-items: center;
    gap: var(--dtb-chip-gap);
    /* Without this a list taller than 50vh squashes its rows instead of scrolling. */
    flex-shrink: 0;
    min-height: calc(var(--dtb-bar-height) - 8px);
    padding: 0 var(--dtb-control-padding-x);
    border-radius: var(--dtb-radius);
  }

  [data-dev-toolbar] [data-dtb-part="settings-menu"] {
    width: min(340px, 100vw);
    max-height: min(70vh, 560px);
    font-family: var(--dtb-font-family);
  }

  [data-dev-toolbar] [data-dtb-part="settings-section"] {
    display: flex;
    flex-direction: column;
    gap: var(--dtb-space-1);
    min-width: 0;
    margin: 0;
    padding: var(--dtb-space-2);
    border: 0;
    border-bottom: 1px solid var(--dtb-border);
  }

  [data-dev-toolbar] [data-dtb-part="settings-section"] > legend:where(:not([data-dtb-embed] *)) {
    padding: 0;
    color: var(--dtb-muted);
    font-weight: 600;
  }

  [data-dev-toolbar] [data-dtb-part="settings-options"] {
    display: flex;
    flex-wrap: wrap;
    gap: var(--dtb-space-2);
  }

  [data-dev-toolbar] [data-dtb-part="settings-options"] > label:where(:not([data-dtb-embed] *)),
  [data-dev-toolbar] [data-dtb-part="settings-extension"] > label:where(:not([data-dtb-embed] *)) {
    display: inline-flex;
    align-items: center;
    gap: var(--dtb-space-1);
  }

  [data-dev-toolbar] [data-dtb-part="settings-extensions"] {
    display: flex;
    flex-direction: column;
    gap: var(--dtb-space-2);
  }

  [data-dev-toolbar] [data-dtb-part="settings-extension"] {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--dtb-space-2);
  }

  /* Sticky so Reset stays in view however long the extension list grows. */
  [data-dev-toolbar] [data-dtb-part="settings-reset"] {
    position: sticky;
    bottom: 0;
    flex: 0 0 auto;
    min-height: var(--dtb-control-height);
    margin: var(--dtb-space-1);
    padding: 0 var(--dtb-control-padding-x);
    border: 1px solid var(--dtb-border);
    border-radius: var(--dtb-radius);
    background: var(--dtb-menu-bg);
    box-shadow: 0 0 0 var(--dtb-menu-padding) var(--dtb-menu-bg);
  }

  [data-dev-toolbar] [data-dtb-part="settings-reset"]:hover {
    background: var(--dtb-item-hover-bg);
  }

  [data-dev-toolbar] [data-dtb-part="panel"] {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    height: var(--dtb-panel-height, 320px);
    min-height: 0;
    background: var(--dtb-panel-bg);
    overflow: hidden;
  }

  [data-dev-toolbar][data-dtb-position="bottom"] [data-dtb-part="panel"] {
    border-top: 1px solid var(--dtb-border);
  }

  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="panel"] {
    border-bottom: 1px solid var(--dtb-border);
  }

  [data-dev-toolbar] [data-dtb-part="panel"][hidden] {
    display: none;
  }

  [data-dev-toolbar] [data-dtb-part="panel-body"] {
    flex: 1 1 auto;
    min-height: 0;
    /* Content that must reach the full width cancels the inline padding with data-dtb-bleed. */
    padding: var(--dtb-panel-padding-y) var(--dtb-panel-padding-x);
    overflow: auto;
  }

  /* The close button floats over the panel, so the first child of the extension's root keeps
     --dtb-panel-close-reserve clear. An extension whose top row sits deeper pads it itself. */
  [data-dev-toolbar] [data-dtb-part="panel"][data-dtb-close="true"] {
    --dtb-panel-close-inset: var(--dtb-space-1);
    --dtb-panel-close-reserve: calc(
      var(--dtb-panel-close-inset) + var(--dtb-control-height) + var(--dtb-space-2)
    );
  }

  [data-dev-toolbar] [data-dtb-part="panel"][data-dtb-close="true"] [data-dtb-part="panel-body"] > * > :first-child:where(:not([data-dtb-embed] *)) {
    padding-inline-end: max(0px, calc(var(--dtb-panel-close-reserve) - var(--dtb-panel-padding-x)));
  }

  /* A bled row reaches the panel edge, so it pads by the whole reserve. */
  [data-dev-toolbar] [data-dtb-part="panel"][data-dtb-close="true"] [data-dtb-part="panel-body"] > * > [data-dtb-bleed]:first-child:where(:not([data-dtb-embed] *)) {
    padding-inline-end: var(--dtb-panel-close-reserve);
  }

  [data-dev-toolbar] [data-dtb-part="panel-close"] {
    position: absolute;
    z-index: 1;
    inset-block-start: calc(5px + var(--dtb-panel-close-inset));
    inset-inline-end: var(--dtb-panel-close-inset);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    inline-size: var(--dtb-control-height);
    block-size: var(--dtb-control-height);
    border: 0;
    border-radius: var(--dtb-radius);
    background: var(--dtb-panel-bg);
    color: var(--dtb-muted);
    cursor: pointer;
  }

  /* At the top the resizer strip is at the panel's bottom edge instead. */
  [data-dev-toolbar][data-dtb-position="top"] [data-dtb-part="panel-close"] {
    inset-block-start: var(--dtb-panel-close-inset);
  }

  [data-dev-toolbar] [data-dtb-part="panel-close-icon"] {
    inline-size: calc(var(--dtb-control-height) - var(--dtb-space-2));
    block-size: calc(var(--dtb-control-height) - var(--dtb-space-2));
  }

  [data-dev-toolbar] [data-dtb-part="panel-close"]:hover {
    background: var(--dtb-item-hover-bg);
    color: var(--dtb-fg);
  }

  [data-dev-toolbar] [data-dtb-part="panel-close"]:focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -1px;
  }

  [data-dev-toolbar] [data-dtb-part="panel-resizer"] {
    flex: 0 0 auto;
    height: 5px;
    border: 0;
    padding: 0;
    background: transparent;
    cursor: ns-resize;
    touch-action: none;
  }

  [data-dev-toolbar] [data-dtb-part="panel-resizer"]:hover,
  [data-dev-toolbar] [data-dtb-part="panel-resizer"]:focus-visible {
    background: var(--dtb-accent);
    outline: none;
  }

  [data-dev-toolbar][data-dtb-position="bottom"]
    [data-dtb-part="panel-resizer"] {
    order: -1;
  }

  /* The element part is in :where(), so any [data-dtb-part="…"] rule outranks this whatever
     the injection order. The command palette's query line relies on that. */
  [data-dev-toolbar] :where(input:not([type="color"]):not([type="checkbox"])):where(:not([data-dtb-embed] *)),
  [data-dev-toolbar] :where(select):where(:not([data-dtb-embed] *)),
  [data-dev-toolbar] :where(textarea):where(:not([data-dtb-embed] *)) {
    padding: var(--dtb-field-padding-y) var(--dtb-field-padding-x);
    border: 1px solid var(--dtb-border);
    border-radius: var(--dtb-radius);
    background: var(--dtb-field-bg);
    color: var(--dtb-fg);
    font: inherit;
  }

  [data-dev-toolbar] :where(input:not([type="color"]):not([type="checkbox"])):where(:not([data-dtb-embed] *)),
  [data-dev-toolbar] :where(select):where(:not([data-dtb-embed] *)) {
    min-height: var(--dtb-control-height);
  }

  [data-dev-toolbar] :where(textarea):where(:not([data-dtb-embed] *)) {
    padding: var(--dtb-space-2) var(--dtb-field-padding-x);
    line-height: 1.5;
  }

  [data-dev-toolbar] :where(input, textarea):where(:not([data-dtb-embed] *))::placeholder {
    color: var(--dtb-muted);
  }

  [data-dev-toolbar] :where(input, select, textarea):where(:not([data-dtb-embed] *)):focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: -1px;
  }

  /* Reaches the panel's inline edges and re-applies the padding inside. Redefine
     --dtb-panel-padding-x only at or above the toolbar root, and never bleed inside a bled
     scroller, or it overflows.
     The attribute is repeated on purpose, to outrank an extension part's own margin: 0,
     which is injected later. */
  [data-dev-toolbar] [data-dtb-bleed][data-dtb-bleed] {
    margin-inline: calc(-1 * var(--dtb-panel-padding-x));
    padding-inline: var(--dtb-panel-padding-x);
  }

  /* A section heading with a rule beside it. Extensions opt in with data-dtb-legend. */
  [data-dev-toolbar] [data-dtb-legend] {
    display: flex;
    align-items: center;
    gap: var(--dtb-space-2);
    margin: 0 0 var(--dtb-space-2);
    color: var(--dtb-fg);
    font-family: var(--dtb-font-mono);
    font-size: calc(var(--dtb-font-size) - 1px);
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  [data-dev-toolbar] [data-dtb-legend]::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--dtb-border);
  }

  [data-dev-toolbar] [data-dtb-part="error-chip"] {
    display: inline-flex;
    align-items: center;
    gap: var(--dtb-chip-gap);
    height: calc(var(--dtb-bar-height) - 10px);
    padding: 0 var(--dtb-item-padding-x);
    border-radius: var(--dtb-radius);
    background: var(--dtb-danger-bg);
    color: var(--dtb-danger);
    font-family: var(--dtb-font-mono);
    line-height: 1;
    white-space: nowrap;
  }

  [data-dev-toolbar] [data-dtb-part="error-retry"] {
    border: 0;
    padding: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  [data-dev-toolbar] [data-dtb-part="error-retry"]:hover {
    text-decoration: underline;
  }

  [data-dev-toolbar] [data-dtb-part="error-retry"]:focus-visible {
    outline: 2px solid var(--dtb-accent);
    outline-offset: 2px;
  }

  [data-dev-toolbar] [data-dtb-part="error-chip"][data-dtb-slot="panel"] {
    margin: var(--dtb-space-2);
  }
}
`;
