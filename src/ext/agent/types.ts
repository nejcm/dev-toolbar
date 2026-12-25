import type { CommandInputSchema, ExtensionDiagnostics } from "../../core/contract";

/** One aggregated command, as data. */
export interface AgentCommandView {
  id: string;
  label: string;
  /**
   * What the command does, for a reader deciding whether to call it. Absent when it declares none.
   */
  description?: string;
  group?: string;
  keywords?: readonly string[];
  /** Display-only hint, e.g. `"Mod+Shift+F"`. Core does not bind it. */
  shortcut?: string;
  /** What to pass as `runCommand`'s second argument. */
  input?: CommandInputSchema;
}

/** One item currently rendered in a bar region. */
export interface AgentBarItemView {
  /** `data-dtb-ext-id`. */
  id: string;
  align: string | null;
  /** True when this extension's panel is the open one. */
  panelOpen: boolean;
}

/** Facts about the toolbar itself rather than an extension, read off its root node. */
export interface AgentShellView {
  /**
   * False when no root with this `instanceId` is in the document. A hidden bar looks the same: read
   * `AgentSnapshot.visible` to tell them apart.
   */
  mounted: boolean;
  position: string | null;
  density: string | null;
  colorScheme: string | null;
  /** The per-instance CSS custom property on `document.documentElement`. */
  heightVariable: { name: string; value: string | null };
  /** What is still in the bar. An id missing here has collapsed or has no bar item. */
  bar: readonly AgentBarItemView[];
  overflow: AgentOverflowView;
  settings: AgentSettingsView;
  /** `data-dtb-ext-id` of the open panel, or `null`. */
  activePanel: string | null;
}

export interface AgentOverflowView {
  /** True when the `···` button is rendered, i.e. at least one item collapsed. */
  present: boolean;
  /** True while the `···` menu is open. */
  open: boolean;
  /**
   * Collapsed extensions, only while the menu is open. Read `present` to ask whether anything
   * collapsed.
   */
  items: readonly string[];
}

export interface AgentSettingsView {
  /** True when the viewer Settings button is rendered; `settings={false}` removes it. */
  present: boolean;
  /** True while the Settings menu is open. */
  open: boolean;
}

/** The agent-visible state of one mounted toolbar. */
export interface AgentSnapshot {
  /** The `instanceId` of the `<DevToolbar>` this handle belongs to. */
  instanceId: string;
  /** The extension contract this bridge was built against. */
  contractVersion: number;
  /** `api.isVisible()` — whether the bar is currently shown. */
  visible: boolean;
  /** Mirrors `AgentBridgeOptions.allowRun`, to explain a missing `runCommand`. */
  allowRun: boolean;
  commands: readonly AgentCommandView[];
  shell: AgentShellView;
  /**
   * One entry per present, non-hidden extension. `status: "absent"` means it had nothing to say,
   * not that it failed.
   */
  diagnostics: readonly ExtensionDiagnostics[];
}

/** Result of `runCommand`. Failures are values, so an agent can branch on them. */
export type AgentRunResult =
  /** Whatever `run()` returned, redacted. Must survive `structuredClone` for `page.evaluate`. */
  | { ok: true; result?: unknown }
  | { ok: false; reason: "unknown-command" }
  /** The toolbar has unmounted; nothing was run. */
  | { ok: false; reason: "torn-down" }
  | { ok: false; reason: "threw"; error: string; errorName?: string };

/**
 * One mounted toolbar, as an agent sees it.
 *
 * After its toolbar unmounts, `read()` and `listCommands()` throw, and `runCommand()` resolves `{
 * ok: false, reason: "torn-down" }`.
 */
export interface AgentHandle {
  readonly instanceId: string;
  readonly contractVersion: number;
  readonly allowRun: boolean;
  listCommands(): readonly AgentCommandView[];
  read(): AgentSnapshot;
  /** Present only when `allowRun` is `true`. `input` reaches the command's `run()` unchanged. */
  runCommand?(id: string, input?: unknown): Promise<AgentRunResult>;
}

/** The object installed at `globalName`, keyed by `instanceId`. */
export interface AgentRegistry {
  /** Shape version of this object, independent of `CONTRACT_VERSION`. */
  readonly protocolVersion: number;
  /** Live map; a handle is deleted from it when its toolbar unmounts. */
  readonly instances: Record<string, AgentHandle>;
  /** The only mounted instance. Throws, naming the ids, when there is not exactly one. */
  readonly default: AgentHandle;
}

/**
 * Bumped when the shape of `AgentRegistry` or `AgentHandle` changes.
 *
 * `2` added `input` and `result` to `runCommand`, and `description` and `input` to
 * `AgentCommandView`. A reader written against `1` keeps working.
 */
export const AGENT_PROTOCOL_VERSION = 2;

/** Default global name. */
export const DEFAULT_GLOBAL_NAME = "__DEV_TOOLBAR__";

/** Prefix for everything this extension logs. Also the bundle's marker. */
export const AGENT_MARKER = "[dev-toolbar/ext/agent]";
