import type {
  AnyToolbarCommand,
  CommandInvocation,
  DevToolbarExtension,
  ToolbarCommandsInput,
} from "./contract";
import { matchesShortcut, parseShortcut } from "./shortcut";

/** Keyed by `<id>:<reason>` so a throw and a wrong-shape return each log once. */
const warned = new Set<string>();

/**
 * Stops an extension that calls `getCommands()` from inside its own `commands()` recursing forever.
 */
let aggregating = false;

function isCommand(value: unknown): value is AnyToolbarCommand {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AnyToolbarCommand>;
  return (
    typeof candidate.id === "string" && candidate.id !== "" && typeof candidate.run === "function"
  );
}

function warnOnce(key: string, message: string, error?: unknown): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.error(`[dev-toolbar] ${message}`, ...(error === undefined ? [] : [error]));
}

/** Test seam: `warnOnce` is per process, which would leak between test cases. */
export function resetCommandWarnings(): void {
  warned.clear();
}

/** A throwing function form contributes nothing and logs once, because it runs during render. */
export function resolveExtensionCommands(
  extension: DevToolbarExtension,
): readonly AnyToolbarCommand[] {
  const input: ToolbarCommandsInput | undefined = extension.commands;
  if (input === undefined) return [];
  if (typeof input !== "function") {
    return Array.isArray(input) ? input.filter(isCommand) : [];
  }
  let produced: unknown;
  try {
    produced = input();
  } catch (error) {
    warnOnce(
      `${extension.id}:throw`,
      `extension "${extension.id}" threw from commands(). It contributes no ` +
        "commands. commands() must be a pure, cheap enumeration — it runs " +
        "during render.",
      error,
    );
    return [];
  }
  if (!Array.isArray(produced)) {
    warnOnce(
      `${extension.id}:shape`,
      `extension "${extension.id}" returned ${typeof produced} from commands(); ` +
        "an array was expected. It contributes no commands.",
    );
    return [];
  }
  return produced.filter(isCommand);
}

/** Drops later duplicates and everything a hidden extension declares. */
export function collectCommands(extensions: readonly DevToolbarExtension[]): AnyToolbarCommand[] {
  if (aggregating) {
    warnOnce(
      "*:reentrant",
      "getCommands() was called from inside a commands() enumeration. The " +
        "nested call returns nothing rather than recursing.",
    );
    return [];
  }
  aggregating = true;
  try {
    const seen = new Set<string>();
    const commands: AnyToolbarCommand[] = [];
    for (const extension of extensions) {
      if (extension.hidden === true) continue;
      for (const command of resolveExtensionCommands(extension)) {
        if (seen.has(command.id)) continue;
        seen.add(command.id);
        commands.push(command);
      }
    }
    return commands;
  } finally {
    aggregating = false;
  }
}

/**
 * Skips commands that declare `input`: a keypress has nowhere to put a value. Parsed on every call,
 * so a shortcut declared after mount works without a re-render.
 */
export function findShortcutCommand(
  event: KeyboardEvent,
  commands: readonly AnyToolbarCommand[],
): AnyToolbarCommand | undefined {
  let winner: AnyToolbarCommand | undefined;
  for (const command of commands) {
    if (command.input !== undefined) continue;
    const chord = command.shortcut;
    if (typeof chord !== "string") continue;
    const parsed = parseShortcut(chord);
    if (parsed === null) continue;
    if (!matchesShortcut(event, parsed)) continue;
    if (winner === undefined) {
      winner = command;
      continue;
    }
    warnShortcutConflict(winner.id, command.id);
  }
  return winner;
}

function warnShortcutConflict(winnerId: string, shadowedId: string): void {
  const key = `shortcut-conflict:${winnerId}\0${shadowedId}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[dev-toolbar] command "${shadowedId}" shortcut is shadowed by "${winnerId}".`);
}

/** Once per command id: the toggle chord always wins. */
export function warnShortcutYieldsToToggle(commandId: string): void {
  const key = `shortcut-toggle:${commandId}`;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[dev-toolbar] command "${commandId}" shortcut is shadowed by the toolbar toggle.`);
}

export interface CommandHost {
  getCommands(): readonly AnyToolbarCommand[];
}

const hosts = new Set<CommandHost>();

export function registerCommandHost(host: CommandHost): () => void {
  hosts.add(host);
  return () => {
    hosts.delete(host);
  };
}

function findCommand(
  id: string,
  scope?: readonly AnyToolbarCommand[],
): AnyToolbarCommand | undefined {
  if (scope) return scope.find((command) => command.id === id);
  for (const host of [...hosts].reverse()) {
    const found = host.getCommands().find((command) => command.id === id);
    if (found) return found;
  }
  return undefined;
}

export interface InvokeCommandOptions {
  input?: unknown;
  /** Resolved at call time: a list captured a render ago may be stale. */
  scope?: readonly AnyToolbarCommand[];
}

/**
 * Runs an aggregated command by id and resolves what it returned, or `{ ok: false, reason:
 * "unknown-command" }`. Rejects with whatever `run()` threw.
 *
 * Takes an options bag because `runCommand(id, scope)` already uses the second position.
 */
export async function invokeCommand<Out = unknown>(
  id: string,
  options: InvokeCommandOptions = {},
): Promise<CommandInvocation<Out>> {
  const command = findCommand(id, options.scope);
  if (!command) {
    console.warn(`[dev-toolbar] no command registered with id "${id}".`);
    return { ok: false, reason: "unknown-command" };
  }
  // Restores the signature the roster erased. `Out` is unchecked by construction.
  const run = command.run as (this: AnyToolbarCommand, input: unknown) => Out | Promise<Out>;
  return { ok: true, result: await run.call(command, options.input) };
}

/**
 * Runs an aggregated command by id, without needing React context. Resolves `false` when no mounted
 * toolbar declares it and rejects with whatever `run()` threw.
 *
 * Stays boolean: resolving an object would make every `if (await runCommand(id))` pass silently.
 * Use `invokeCommand` for the result.
 */
export async function runCommand(
  id: string,
  scope?: readonly AnyToolbarCommand[],
): Promise<boolean> {
  const outcome = await invokeCommand(id, scope === undefined ? {} : { scope });
  return outcome.ok;
}
