import { useEffect, useMemo } from "react";
import type { AnyToolbarCommand, DevToolbarExtension } from "./contract";
import { findShortcutCommand, warnShortcutYieldsToToggle } from "./commands";
import { matchesShortcut, parseShortcut } from "./shortcut";

export function useToolbarShortcuts(options: {
  enabled: boolean;
  shortcut: string | null;
  bindCommandShortcuts: boolean;
  toggleVisible(): void;
  getCommands(): readonly AnyToolbarCommand[];
  // Not read: a changed roster re-adds the listener after any new `start()` listener.
  extensions: readonly DevToolbarExtension[];
}): void {
  const { enabled, shortcut, bindCommandShortcuts, toggleVisible, getCommands, extensions } =
    options;

  const parsedShortcut = useMemo(
    () =>
      shortcut === null
        ? null
        : parseShortcut(
            shortcut,
            "Pass `shortcut={null}` to disable the toggle shortcut deliberately.",
          ),
    [shortcut],
  );
  // One listener for both paths, so the toggle always wins and a command it shadows can still warn.
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    if (!parsedShortcut && !bindCommandShortcuts) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isIgnoredShortcutEvent(event)) return;
      if (parsedShortcut !== null && matchesShortcut(event, parsedShortcut)) {
        // Still enumerate: a command that declared this chord is otherwise
        // silently unbound, which is the failure mode rule 3 exists to
        // surface. Warn before toggling, so the report does not depend on
        // what the visibility change does.
        if (bindCommandShortcuts) {
          const shadowed = findShortcutCommand(event, getCommands());
          if (shadowed !== undefined) warnShortcutYieldsToToggle(shadowed.id);
        }
        event.preventDefault();
        toggleVisible();
        return;
      }
      // `parsedShortcut === null` (or unparseable) disables the toggle only;
      // command bindings stay live.
      if (!bindCommandShortcuts) return;
      const command = findShortcutCommand(event, getCommands());
      if (command === undefined) return;
      event.preventDefault();
      try {
        void Promise.resolve(command.run()).catch((error: unknown) => {
          reportShortcutCommandError(command.id, error);
        });
      } catch (error) {
        reportShortcutCommandError(command.id, error);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [bindCommandShortcuts, enabled, extensions, getCommands, parsedShortcut, toggleVisible]);
}

/**
 * A `window` listener, so a host claims the chord by calling `preventDefault()` on `document`. The
 * focused element is deliberately not consulted.
 */
function isIgnoredShortcutEvent(event: KeyboardEvent): boolean {
  return event.defaultPrevented || event.isComposing || event.repeat;
}

function reportShortcutCommandError(id: string, error: unknown): void {
  console.error(`[dev-toolbar] command "${id}" failed from its shortcut.`, error);
}
