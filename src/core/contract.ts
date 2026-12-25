import type { ReactNode } from "react";

/**
 * Contract version implemented by core. Core warns once per extension id when `contractVersion`
 * differs. See [ADR-003](../../docs/adr/ADR-003-contract-version-policy.md).
 */
export const CONTRACT_VERSION = 2;

export type ToolbarAlign = "start" | "end";
export type ToolbarPosition = "bottom" | "top";
export type ToolbarDensity = "compact" | "comfortable";
export type ToolbarColorScheme = "light" | "dark" | "system";

export type CompactPreset =
  | "default"
  /** The icon alone. Falls back to text when no icon is supplied. */
  | "icon"
  /** The icon and the extension's value. */
  | "icon-value"
  /** The icon and the extension's text. */
  | "icon-label"
  /** The extension's text alone. */
  | "label"
  /** The extension's value alone. */
  | "value";

/** Minimal synchronous key/value store; `localStorage` satisfies this shape and is the default. */
export interface ToolbarStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Primitives only: a command input is a flat form. */
export type CommandInputValue = boolean | string | number | null;

/** Primitive field kinds; `"enum"` is separate because it carries `values`. */
export type CommandInputType = "boolean" | "string" | "number";

interface CommandInputFieldBase {
  /** One line of prose for whoever is choosing what to pass. */
  description?: string;
  /** Default `false`. An omitted optional field means "unset", never a coerced zero value. */
  required?: boolean;
  /** What a form should prefill, and what a reader should assume an omitted field means. */
  default?: CommandInputValue;
  /* No `nullable`: `null` is a `CommandInputValue`, so an `enum` can list it. */
}

export interface CommandInputPrimitiveField extends CommandInputFieldBase {
  /** The array form is for a genuinely polymorphic value, such as `flags.set`'s. */
  type: CommandInputType | readonly CommandInputType[];
}

export interface CommandInputEnumField extends CommandInputFieldBase {
  type: "enum";
  values: readonly CommandInputValue[];
}

export type CommandInputField = CommandInputPrimitiveField | CommandInputEnumField;

/**
 * Describes a command's input for a palette or agent. It is not a validation gate: `run()` refuses
 * bad input by throwing. Not JSON Schema or Zod, because command inputs are flat and the package
 * has no runtime dependencies.
 */
export interface CommandInputSchema {
  /** Named fields. Flat: a value here is a primitive or an enum, never another object. */
  fields: Readonly<Record<string, CommandInputField>>;
}

/**
 * A command an extension contributes. Core aggregates commands but renders no palette.
 *
 * `In` and `Out` default to `void` so a v1 command is a valid v2 command. A list of commands is
 * typed `AnyToolbarCommand`.
 */
export interface ToolbarCommand<In = void, Out = void> {
  id: string;
  label: string;
  /**
   * Prose for a reader deciding whether to call this, such as an agent. `label` stays short, for a
   * palette row.
   */
  description?: string;
  group?: string;
  keywords?: string[];
  /**
   * Keyboard chord, e.g. `"Mod+Shift+F"`. A hint, unless `<DevToolbar bindCommandShortcuts>` is
   * set: then it also fires while the bar is hidden, is skipped when the command declares `input`,
   * and loses to core's toggle shortcut.
   */
  shortcut?: string;
  /**
   * Absent means the command takes no input. When present, a palette needs a form or must skip it,
   * as `/ext/command-menu` does.
   */
  input?: CommandInputSchema;
  run(input: In): Out | Promise<Out>;
}

/**
 * The element type of every command list. `any` is load-bearing: `<void, void>` rejects commands
 * with input, and `<never, unknown>` is not assignable to the `readonly ToolbarCommand[]` v1
 * consumers wrote. See docs/architecture.md §7.1.
 */
export interface AnyToolbarCommand extends Omit<ToolbarCommand<any, any>, "run"> {
  /** Optional for v1 compatibility, so aggregated `command.run()` calls still compile. */
  run(input?: any): any;
}

/**
 * `ok: false` only ever means no command declares that id. A command that ran and threw rejects.
 */
export type CommandInvocation<Out = unknown> =
  | { ok: true; result: Out }
  | { ok: false; reason: "unknown-command" };

/**
 * A static array, or a function core calls on every aggregation pass. The function must be pure and
 * cheap and return a stable order; if it throws, core logs once and treats it as contributing
 * nothing.
 */
export type ToolbarCommandsInput =
  | readonly AnyToolbarCommand[]
  | (() => readonly AnyToolbarCommand[]);

/**
 * Core emits one entry per present, non-hidden extension, so a snapshot can tell "absent" from
 * "failed".
 */
export type DiagnosticStatus =
  | "ok"
  | "absent"
  /** `diagnostics()` threw; `error` says what. */
  | "failed";

export interface ExtensionDiagnostics {
  id: string;
  label: string;
  status: DiagnosticStatus;
  /** Only present when `status` is `"ok"`. Not redacted: core has no `redact()`. */
  data?: unknown;
  /**
   * The thrown error's message, unredacted and kept apart from `errorName` so a reader can mask
   * each half before joining them.
   */
  error?: string;
  /**
   * The thrown error's `name`, e.g. `"TypeError"`; absent for a non-`Error` throw. Writable, so
   * mask it like `error`.
   */
  errorName?: string;
}

export interface ExtensionErrorInfo {
  extensionId: string;
  label: string;
  slot: "compact" | "panel" | "overlay";
  /** React's component stack, or `null` when React supplies none. */
  componentStack: string | null;
}

export interface CompactSlotProps {
  /** True when this item is rendered inside the overflow menu rather than the bar. */
  isOverflowed: boolean;
  isPanelOpen: boolean;
  density: ToolbarDensity;
  /** The viewer's presentation override. */
  preset?: CompactPreset;
  openPanel(): void;
  closePanel(): void;
  /** Open this extension's panel when closed, close it when open. */
  togglePanel(): void;
  /** CSP nonce for a stylesheet this slot injects. Supplied by core. */
  styleNonce?: string;
}

export interface PanelSlotProps {
  /** False only for a `keepMounted` panel that is mounted but not the active one. */
  isActive: boolean;
  density: ToolbarDensity;
  height: number;
  close(): void;
  /** CSP nonce for a stylesheet this slot injects. Supplied by core. */
  styleNonce?: string;
}

/**
 * Unlike `compact`, the overlay never collapses into the `⋮` menu, so modal surfaces belong here.
 */
export interface OverlaySlotProps {
  density: ToolbarDensity;
  position: ToolbarPosition;
  /** CSP nonce for a stylesheet this slot injects. Supplied by core. */
  styleNonce?: string;
}

/** Handed to `start(api)`. */
export interface ExtensionRuntimeApi {
  /** Aborted when the extension is unregistered or the toolbar unmounts. */
  signal: AbortSignal;
  /**
   * The effective visibility, honouring a controlled `visible` prop. Core reports it and never
   * pauses an extension.
   */
  isVisible(): boolean;
  /**
   * Reports later changes to {@link isVisible}, after React has committed them. Never fires on
   * subscribe, and flips that cancel out within one batch deliver nothing.
   *
   * Released when `signal` aborts; the returned function releases it earlier and is safe to call
   * twice.
   */
  subscribeVisibility(cb: (visible: boolean) => void): () => void;
  /** Storage namespaced to this extension id. No-op when persistence is disabled. */
  storage: ToolbarStorage;
  /** Every command from every extension, re-enumerated on each call. */
  getCommands(): readonly AnyToolbarCommand[];
  /**
   * Resolves `true` once `run()` completes and `false` if no command declares that id; rejects with
   * whatever `run()` threw. `input` is handed over unchanged.
   */
  runCommand(id: string, input?: unknown): Promise<boolean>;
  /** `runCommand` that resolves what `run()` returned. Rejects with whatever `run()` threw. */
  invokeCommand<Out = unknown>(id: string, input?: unknown): Promise<CommandInvocation<Out>>;
  /** One entry per present, non-hidden extension, including those with no `diagnostics()`. */
  getDiagnostics(): readonly ExtensionDiagnostics[];
}

export interface DevToolbarExtension {
  /**
   * Identity, and the namespace for persisted storage. Use `[A-Za-z0-9_-]`: `:` is not escaped, so
   * it can alias another scope.
   */
  id: string;
  label: string;
  /** Core warns when this does not equal `CONTRACT_VERSION`. */
  contractVersion?: number;
  /** Bar region. Default `"start"`. */
  align?: ToolbarAlign;
  /** Ascending sort within a region. Default `0`. */
  order?: number;
  /** Overflow collapse order — lowest collapses first. Default `0`. */
  priority?: number;
  /**
   * Consumer-computed: this extension does not exist for this actor. Core never starts it, tears it
   * down if it becomes hidden while running, and drops its panel, commands and diagnostics. To
   * collapse it out of sight use `priority`.
   */
  hidden?: boolean;
  /** Keep the panel mounted after it closes. */
  keepMounted?: boolean;
  /** Show core's panel close button. Default `true`; Escape still closes when `false`. */
  closeButton?: boolean;
  /** Presentation presets the viewer may choose for this extension. */
  presets?: readonly CompactPreset[];
  compact?: (props: CompactSlotProps) => ReactNode;
  panel?: (props: PanelSlotProps) => ReactNode;
  /**
   * Rendered while the extension is present and the bar is visible, never collapsed. For modal
   * surfaces.
   */
  overlay?: (props: OverlaySlotProps) => ReactNode;
  /** A static array, or a function core calls on each pass. See `ToolbarCommandsInput`. */
  commands?: ToolbarCommandsInput;
  /**
   * What this extension knows that belongs in a bug report. Must be pure, cheap and
   * JSON-serialisable, and already safe to leave the machine: the reader redacts again only as
   * defence in depth. A throw is reported as `status: "failed"`.
   */
  diagnostics?: () => unknown;
  start?(api: ExtensionRuntimeApi): void | (() => void);
}

/** Narrow class-name map. Prefer `--dtb-*` tokens and the stable `data-dtb-part` attributes. */
export interface DevToolbarClassNames {
  root?: string;
  bar?: string;
  region?: string;
  item?: string;
  overflowButton?: string;
  overflowMenu?: string;
  overflowMenuItem?: string;
  settingsButton?: string;
  settingsMenu?: string;
  overlay?: string;
  panel?: string;
  panelClose?: string;
  panelResizer?: string;
  errorChip?: string;
}
