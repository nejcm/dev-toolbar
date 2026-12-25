/**
 * `@nejcm/dev-toolbar/ext/command-menu`: a command palette over core's command aggregation, opened
 * with `Mod+K`. It contributes no commands of its own.
 *
 * It re-enumerates on every open, runs commands by `id` through core, and stays open to show a
 * failure. It lives in the `overlay` slot, which never collapses, so the shortcut works even when
 * the chip is in `⋮`.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [commandMenu(), metrics()];
 * ```
 */
import { createCommandMenuRuntime, isApplePlatform } from "./runtime";
import { CommandMenuOverlay, CommandMenuTrigger } from "./ui";
import { resolvePresentation, resolveStyleNonce } from "@nejcm/dev-toolbar/kit";
import type { CompactPresentation } from "@nejcm/dev-toolbar/kit";
import type { CommandMenuRuntimeOptions, CommandMenuSnapshot } from "./runtime";
import type { DevToolbarExtension, ExtensionRuntimeApi, ToolbarAlign } from "../../core/contract";

/**
 * The bar trigger's `icon` and `name`. No `preset` or `render`: the trigger has a symbol and a
 * hotkey hint, not a value (ADR-004).
 */
export type CommandMenuPresentation = Pick<
  CompactPresentation<CommandMenuSnapshot>,
  "icon" | "name"
>;

export interface CommandMenuOptions extends CommandMenuRuntimeOptions {
  /** Extension id. Default `"command-menu"`. */
  id?: string;
  /** Bar label and the dialog's accessible name. Default `"Commands"`. */
  label?: string;
  /** Default `"end"`. */
  align?: ToolbarAlign;
  /** Default `-100`, so it leads its region. */
  order?: number;
  /**
   * Overflow collapse order. Default `90`, among the last to collapse: it is how people discover
   * the palette.
   */
  priority?: number;
  hidden?: boolean;
  /** Search field placeholder and its accessible name. */
  placeholder?: string;
  /** Shown when nothing matches. */
  emptyMessage?: string;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `COMMAND_MENU_CSS` yourself.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheet. Wins over the `styleNonce`
   * slot prop core forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * Your own icon for the bar trigger, and an accessible name. The icon replaces only the `⌘`; the
   * hotkey hint or label still follows it.
   */
  presentation?: CommandMenuPresentation;
}

/** Builds the extension. Call it once: the result owns the palette's state and the key binding. */
export function commandMenu(options: CommandMenuOptions = {}): DevToolbarExtension {
  const {
    id = "command-menu",
    label = "Commands",
    align = "end",
    order = -100,
    priority = 90,
    hidden,
    placeholder = "Search commands…",
    emptyMessage = "No matching command.",
    injectStyles = true,
    styleNonce: optionNonce,
    presentation: presentationOption,
    shortcut,
    apple = isApplePlatform(),
    rememberRecent,
  } = options;

  const presentation = resolvePresentation<CommandMenuSnapshot>(presentationOption);

  // Not in start(api): slot functions run before any effect fires.
  const runtime = createCommandMenuRuntime({
    ...(shortcut === undefined ? {} : { shortcut }),
    apple,
    ...(rememberRecent === undefined ? {} : { rememberRecent }),
  });

  return {
    id,
    label,
    contractVersion: 2,
    align,
    order,
    priority,
    ...(hidden === undefined ? {} : { hidden }),

    start(api: ExtensionRuntimeApi) {
      return runtime.start(api);
    },

    /** Whether the palette is open, and the current query. */
    diagnostics: () => runtime.diagnostics(),

    compact: ({ isOverflowed, styleNonce }) => (
      <CommandMenuTrigger
        runtime={runtime}
        label={label}
        presentation={presentation}
        isOverflowed={isOverflowed}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
        apple={apple}
      />
    ),

    overlay: ({ styleNonce }) => (
      <CommandMenuOverlay
        runtime={runtime}
        label={label}
        placeholder={placeholder}
        emptyMessage={emptyMessage}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),
  };
}

export { COMMAND_MENU_CSS, ensureCommandMenuStyles } from "./css";
export {
  ariaKeyshortcuts,
  createCommandMenuRuntime,
  describeHotkey,
  DEFAULT_SHORTCUT,
  isApplePlatform,
  matchesHotkey,
  parseHotkey,
  RECENT_KEY,
  RECENT_LIMIT,
} from "./runtime";
export type {
  CommandMenuRuntime,
  CommandMenuRuntimeOptions,
  CommandMenuSnapshot,
  ParsedHotkey,
} from "./runtime";
export { filterCommands, OTHER_SECTION, RECENT_SECTION, scoreCommand, sectionsOf } from "./types";
export type { CommandMatch } from "./types";
