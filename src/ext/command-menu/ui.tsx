import { Fragment, useEffect, useId, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import {
  EmptyState,
  Glyph,
  hasPaintableIcon,
  resolveAccessibleName,
  resolveIcon,
  useExtensionSurface,
} from "@nejcm/dev-toolbar/kit";
import type { ResolvedCompactPresentation } from "@nejcm/dev-toolbar/kit";
import { ensureCommandMenuStyles } from "./css";
import { describeHotkey, ariaKeyshortcuts } from "./runtime";
import type { CommandMenuRuntime, CommandMenuSnapshot } from "./runtime";
import { sectionsOf } from "./types";

/**
 * The ARIA combobox pattern: focus never leaves the text field, and `aria-activedescendant` names
 * the active row.
 */

export interface TriggerProps {
  runtime: CommandMenuRuntime;
  label: string;
  presentation: ResolvedCompactPresentation<CommandMenuSnapshot>;
  isOverflowed: boolean;
  injectStyles: boolean;
  styleNonce?: string;
  apple: boolean;
}

export function CommandMenuTrigger({
  runtime,
  label,
  presentation,
  isOverflowed,
  injectStyles,
  styleNonce,
  apple,
}: TriggerProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureCommandMenuStyles,
    styleNonce,
  );
  const hint = describeHotkey(runtime.shortcut, apple);
  const keyshortcuts = ariaKeyshortcuts(runtime.shortcut, apple);
  const icon = resolveIcon(presentation.icon, snapshot);
  // A function `icon` that returns nothing falls back to `⌘`, not a gap.
  const hasIcon = hasPaintableIcon(icon);

  return (
    <button
      type="button"
      data-dtb-part="trigger"
      aria-haspopup="dialog"
      aria-expanded={snapshot.open}
      aria-label={resolveAccessibleName(
        presentation.name,
        snapshot,
        `${label}${hint === "" ? "" : ` (${hint})`}`,
      )}
      {...(keyshortcuts === undefined ? {} : { "aria-keyshortcuts": keyshortcuts })}
      title={
        hint === "" ? `${label} — search and run every registered command` : `${label} — ${hint}`
      }
      onClick={() => runtime.toggle()}
    >
      {/* Its own part: `cmd-glyph` type-sets modifier symbols, and would scale a consumer's
         `<svg>` by a ratio meant for a font. */}
      {hasIcon ? (
        <Glyph data-dtb-part="cmd-icon">{icon}</Glyph>
      ) : (
        <span aria-hidden="true" data-dtb-part="cmd-glyph">
          {"⌘"}
        </span>
      )}
      {isOverflowed || hint === "" ? (
        <span>{label}</span>
      ) : (
        <span data-dtb-part="cmd-trigger">
          <HotkeyHint hint={hint} />
        </span>
      )}
    </button>
  );
}

/** What `describeHotkey()` can emit. */
const MODIFIER_GLYPHS = /([⌘⌃⌥⇧])/;

function HotkeyHint({ hint }: { hint: string }): ReactNode {
  return hint
    .split(MODIFIER_GLYPHS)
    .filter((part) => part !== "")
    .map((part, index) =>
      MODIFIER_GLYPHS.test(part) ? (
        <span key={index} data-dtb-part="cmd-glyph">
          {part}
        </span>
      ) : (
        <Fragment key={index}>{part}</Fragment>
      ),
    );
}

export interface OverlayProps {
  runtime: CommandMenuRuntime;
  label: string;
  placeholder: string;
  emptyMessage: string;
  injectStyles: boolean;
  styleNonce?: string;
}

export function CommandMenuOverlay(props: OverlayProps): ReactNode {
  const snapshot = useExtensionSurface(
    props.runtime.store,
    props.injectStyles,
    ensureCommandMenuStyles,
    props.styleNonce,
  );
  if (!snapshot.open) return null;
  return <Dialog {...props} snapshot={snapshot} />;
}

/**
 * Mounted only while open, so it cannot open without taking focus or close without restoring it.
 */
function Dialog({
  runtime,
  label,
  placeholder,
  emptyMessage,
  snapshot,
}: OverlayProps & { snapshot: CommandMenuSnapshot }): ReactNode {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (index: number) => `${baseId}-option-${index}`;

  useEffect(() => {
    const previous =
      typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null);
    const field = inputRef.current;
    field?.focus();
    return () => {
      // Not if a command has unmounted the element or moved focus itself.
      const current = document.activeElement;
      const unclaimed = current === null || current === document.body || current === field;
      if (unclaimed && previous && previous.isConnected && typeof previous.focus === "function") {
        previous.focus();
      }
    };
  }, []);

  // jsdom has no scrollIntoView.
  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(
      '[data-dtb-part="cmd-option"][aria-selected="true"]',
    );
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [snapshot.activeIndex, snapshot.results]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // A modified key may be the configured shortcut; leave it for the window listener.
    const chord = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    switch (event.key) {
      case "Escape":
        // Escape also cancels an IME composition.
        if (event.nativeEvent.isComposing) return;
        event.preventDefault();
        // Core's overflow menu also closes on Escape, from a document listener.
        event.stopPropagation();
        runtime.close();
        return;
      case "ArrowDown":
        if (event.nativeEvent.isComposing || chord) return;
        event.preventDefault();
        runtime.move(1);
        return;
      case "ArrowUp":
        if (event.nativeEvent.isComposing || chord) return;
        event.preventDefault();
        runtime.move(-1);
        return;
      case "Home":
        if (event.nativeEvent.isComposing || chord) return;
        event.preventDefault();
        runtime.setActiveIndex(0);
        return;
      case "End":
        if (event.nativeEvent.isComposing || chord) return;
        event.preventDefault();
        runtime.setActiveIndex(snapshot.results.length - 1);
        return;
      case "Enter":
        // Enter also commits an IME candidate.
        if (event.nativeEvent.isComposing || chord) return;
        event.preventDefault();
        void runtime.run();
        return;
      case "Tab":
        // `aria-modal` claims focus is trapped, and the input is the only focusable element.
        event.preventDefault();
        return;
      default:
    }
  };

  const sections = sectionsOf(snapshot.results);
  const active = snapshot.results[snapshot.activeIndex];

  return (
    <>
      <div
        data-dtb-part="cmd-scrim"
        // `> 0`, not `!== 0`: jsdom's pointer events carry no `button`.
        onPointerDown={(event) => {
          if (event.button > 0) return;
          runtime.close();
        }}
        aria-hidden="true"
      />
      {/* Focus stays in the input, so the dialog owns the keys. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        data-dtb-part="cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={onKeyDown}
      >
        <input
          ref={inputRef}
          data-dtb-part="cmd-input"
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-label={placeholder}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          {...(active === undefined
            ? {}
            : { "aria-activedescendant": optionId(snapshot.activeIndex) })}
          placeholder={placeholder}
          value={snapshot.query}
          onChange={(event) => runtime.setQuery(event.target.value)}
        />
        <div ref={listRef} id={listId} data-dtb-part="cmd-list" role="listbox" aria-label={label}>
          {snapshot.results.length === 0 ? (
            <EmptyState data-dtb-part="cmd-empty" role="status">
              {emptyMessage}
            </EmptyState>
          ) : (
            sections.map((section) => (
              <div
                key={`${section.section}-${section.from}`}
                {...(section.section === ""
                  ? { role: "presentation" }
                  : { role: "group", "aria-label": section.section })}
              >
                {section.section === "" ? null : (
                  <div data-dtb-part="cmd-section" aria-hidden="true">
                    {section.section}
                  </div>
                )}
                {snapshot.results.slice(section.from, section.to + 1).map((match, offset) => {
                  const index = section.from + offset;
                  const selected = index === snapshot.activeIndex;
                  return (
                    // Keyboard run is Enter on the dialog; pointer run is click, not pointerdown.
                    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
                    <div
                      key={match.command.id}
                      id={optionId(index)}
                      data-dtb-part="cmd-option"
                      data-dtb-command-id={match.command.id}
                      role="option"
                      aria-selected={selected}
                      aria-busy={snapshot.pending.includes(match.command.id) ? true : undefined}
                      // Before mousedown blurs the input.
                      onPointerDown={(event) => {
                        event.preventDefault();
                        runtime.setActiveIndex(index);
                      }}
                      onClick={() => {
                        void runtime.run(match.command.id);
                      }}
                      onPointerMove={() => runtime.setActiveIndex(index)}
                    >
                      <span data-dtb-part="cmd-option-label">{match.command.label}</span>
                      {match.command.group === undefined || section.section !== "" ? null : (
                        <span data-dtb-part="cmd-option-group">{match.command.group}</span>
                      )}
                      {match.command.shortcut === undefined ? null : (
                        <kbd data-dtb-part="cmd-option-hint">
                          <HotkeyHint hint={match.command.shortcut} />
                        </kbd>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
        {snapshot.error === null ? null : (
          <div data-dtb-part="cmd-error" role="alert">
            {snapshot.error}
          </div>
        )}
        <div data-dtb-part="cmd-footer" aria-hidden="true">
          <span>
            <kbd>{"↑↓"}</kbd> navigate
          </span>
          <span>
            <kbd>{"↵"}</kbd> run
          </span>
          <span>
            <kbd>esc</kbd> dismiss
          </span>
          <span style={{ marginLeft: "auto" }}>
            {snapshot.results.length}/{snapshot.commands.length}
          </span>
        </div>
      </div>
    </>
  );
}
