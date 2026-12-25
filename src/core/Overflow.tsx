import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CollapseMachine } from "./collapse";
import type { CollapseItem, CollapseReading } from "./collapse";
import type { DevToolbarClassNames, DevToolbarExtension } from "./contract";
import { cx } from "./context";
import { ITEM_SELECTOR, REGION_SELECTOR, resolveMeasurer } from "./measurer";
import type { MeasurementObserver } from "./measurer";
import { useDisclosure } from "./useDisclosure";

export interface OverflowBarProps {
  startItems: readonly DevToolbarExtension[];
  endItems: readonly DevToolbarExtension[];
  renderItem: (extension: DevToolbarExtension, options: { isOverflowed: boolean }) => ReactNode;
  classNames?: DevToolbarClassNames | undefined;
  gap?: number;
  overflowLabel?: string;
  settingsMenu?: ReactNode;
}

const DEFAULT_GAP = 10;
const DEFAULT_OVERFLOW_BUTTON_WIDTH = 28;

export function OverflowBar({
  startItems,
  endItems,
  renderItem,
  classNames,
  gap = DEFAULT_GAP,
  overflowLabel = "More developer toolbar items",
  settingsMenu,
}: OverflowBarProps): ReactNode {
  const barRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const itemObserverRef = useRef<MeasurementObserver | null>(null);
  const { open: menuOpen, setOpen: setMenuOpen } = useDisclosure(buttonRef, menuRef);
  // Fed only from effects and observer callbacks, never render, so it always holds the committed
  // decision.
  const [machine] = useState(
    () => new CollapseMachine({ gap, buttonWidth: DEFAULT_OVERFLOW_BUTTON_WIDTH }),
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(machine.collapsed);
  // React follows the machine, never the reverse: an abandoned render cannot leave the two
  // disagreeing.
  const sync = useCallback(() => setCollapsed(machine.collapsed), [machine]);
  const menuId = `dtb-overflow-menu-${useId()}`;

  const roster: CollapseItem[] = [
    ...startItems.map((extension) => rosterItem(extension, "start")),
    ...endItems.map((extension) => rosterItem(extension, "end")),
  ];

  /** Also re-syncs the item `ResizeObserver` while walking the same `NodeList`. */
  const measureWidths = useCallback((bar: HTMLElement): [string, number][] => {
    const measurer = resolveMeasurer();
    const nodes = bar.querySelectorAll<HTMLElement>(ITEM_SELECTOR);
    const observer = itemObserverRef.current;
    observer?.sync(measuredBoxes(bar, nodes));

    const widths: [string, number][] = [];
    for (const node of nodes) {
      const id = node.dataset["dtbExtId"];
      if (id) widths.push([id, measurer.itemWidth(node)]);
    }
    return widths;
  }, []);

  const readBar = useCallback(
    (bar: HTMLElement): CollapseReading => {
      const measurer = resolveMeasurer();
      const measuredGap = measurer.regionGap(bar) ?? gap;
      const settingsButton = bar.querySelector<HTMLElement>('[data-dtb-part="settings-button"]');
      return {
        barWidth: measurer.barWidth(bar),
        gap: measuredGap,
        padding: measurer.padding(bar),
        buttonWidth: measurer.buttonWidth(buttonRef.current),
        chromeWidth: measurer.chromeWidth(settingsButton, measuredGap),
        widths: measureWidths(bar),
      };
    },
    [gap, measureWidths],
  );

  // Every commit re-measures; sticky widths inside the machine are what let a collapsed item come
  // back.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const reading = readBar(bar);
    machine.measure({
      items: roster,
      ...reading,
      // The prop is the fallback for a host whose computed style has no gap.
      gap: reading.gap ?? gap,
    });
    sync();
  });

  useEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    // Used only to subscribe. The callbacks resolve their own measurer: the slot can change between
    // deliveries.
    const measurer = resolveMeasurer();

    // The bar is full-width, so a new width means the viewport moved, never a chip. That makes it
    // the honest signal that forgets a cycle.
    const read = () => {
      if (machine.measure(readBar(bar))) sync();
    };

    read();

    // No polling fallback without ResizeObserver: the collapse stays as measured until the window
    // resizes.
    const barObserver = measurer.observe(read);
    if (!barObserver) {
      if (typeof window === "undefined") return;
      window.addEventListener("resize", read);
      return () => window.removeEventListener("resize", read);
    }

    barObserver.sync([bar]);

    // A full reading, not just widths: deciding from a stale gap clips chips with no `⋮`. Safe only
    // while the bar's width is viewport-driven (docs/architecture.md §5).
    const itemObserver = measurer.observe(() => {
      const node = barRef.current;
      if (!node) return;
      if (machine.measure(readBar(node))) sync();
    });
    itemObserverRef.current = itemObserver ?? null;
    itemObserver?.sync(measuredBoxes(bar, bar.querySelectorAll<HTMLElement>(ITEM_SELECTOR)));

    return () => {
      barObserver.disconnect();
      itemObserver?.disconnect();
      itemObserverRef.current = null;
    };
  }, [machine, readBar, measureWidths, sync]);

  // Deriving this during render would silently reopen the menu the next time the bar narrows.
  useEffect(() => {
    if (collapsed.size === 0) setMenuOpen(false);
  }, [collapsed, setMenuOpen]);

  const isOverflowed = (extension: DevToolbarExtension) => collapsed.has(extension.id);
  const overflowed = [...startItems, ...endItems].filter(isOverflowed);
  const visibleStart = startItems.filter((item) => !isOverflowed(item));
  const visibleEnd = endItems.filter((item) => !isOverflowed(item));

  return (
    <div
      ref={barRef}
      data-dtb-part="bar"
      className={cx(classNames?.bar)}
      role="toolbar"
      aria-label="Developer toolbar"
    >
      <div data-dtb-part="region" data-dtb-align="start" className={cx(classNames?.region)}>
        {visibleStart.map((extension) => renderItem(extension, { isOverflowed: false }))}
      </div>
      <div data-dtb-part="region" data-dtb-align="end" className={cx(classNames?.region)}>
        {visibleEnd.map((extension) => renderItem(extension, { isOverflowed: false }))}
        {overflowed.length > 0 ? (
          <button
            ref={buttonRef}
            type="button"
            data-dtb-part="overflow-button"
            className={cx(classNames?.overflowButton)}
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            aria-label={overflowLabel}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {"⋮"}
          </button>
        ) : null}
        {settingsMenu}
      </div>
      {/* A disclosure, not an ARIA menu: a `menuitem` may not contain the interactive content
         entries render. */}
      {menuOpen && overflowed.length > 0 ? (
        <div
          ref={menuRef}
          id={menuId}
          data-dtb-part="overflow-menu"
          className={cx(classNames?.overflowMenu)}
          role="group"
          aria-label={overflowLabel}
          tabIndex={-1}
        >
          {overflowed.map((extension) => (
            <div
              key={extension.id}
              data-dtb-part="overflow-menu-item"
              data-dtb-ext-id={extension.id}
              className={cx(classNames?.overflowMenuItem)}
            >
              {renderItem(extension, { isOverflowed: true })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The regions are observed too: with several hosts in one region a gap-only change resizes no host.
 */
function measuredBoxes(bar: HTMLElement, items: Iterable<Element>): Element[] {
  return [...items, ...bar.querySelectorAll<HTMLElement>(REGION_SELECTOR)];
}

function rosterItem(extension: DevToolbarExtension, region: CollapseItem["region"]): CollapseItem {
  return { id: extension.id, priority: extension.priority ?? 0, region };
}
