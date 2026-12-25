/**
 * `@nejcm/dev-toolbar/ext/agent`: exposes core's command and diagnostics aggregations to an in-page
 * agent, through a registry keyed by `instanceId`.
 */
import { useEffect } from "react";
import {
  ensureKitStyles,
  hasPaintableIcon,
  renderCompactParts,
  resolveAccessibleName,
  resolveIcon,
  resolvePresentation,
  resolveStyleNonce,
} from "@nejcm/dev-toolbar/kit";
import { installAgentBridge } from "./runtime";
import type { ReactNode } from "react";
import type { CompactPresentation, ResolvedCompactPresentation } from "@nejcm/dev-toolbar/kit";
import type { AgentReportOptions } from "./report";
import { DEFAULT_GLOBAL_NAME } from "./types";
import type { DevToolbarExtension, ExtensionRuntimeApi, ToolbarAlign } from "../../core/contract";

/**
 * What a presentation callback is handed. This extension has no store, so it gets the facts the
 * chip is built from.
 */
export interface AgentChipView {
  label: string;
  /** Mirrors `AgentBridgeOptions.allowRun`. */
  allowRun: boolean;
  /** The global the bridge publishes on. */
  globalName: string;
  /** The `instanceId` this bridge's handle is keyed under. */
  instanceId: string;
}

/**
 * The agent chip's `icon` and `name`. No `preset` or `render`: the chip has one text and no value
 * (ADR-004).
 */
export type AgentPresentation = Pick<CompactPresentation<AgentChipView>, "icon" | "name">;

export interface AgentBridgeOptions {
  /** Global name. Default `"__DEV_TOOLBAR__"`. Renaming it does not hide the surface. */
  globalName?: string;
  /**
   * Default `false`: reads only, and the published handle has no `runCommand`. Any script on the
   * page can reach the handle.
   */
  allowRun?: boolean;
  /** Extra `redact()` keys for diagnostics. */
  extraKeys?: readonly string[];
  /**
   * Off-page transport. Absent by default, so the bridge opens no connection. When set, the page
   * POSTs its redacted snapshot to `report.url` and picks up queued commands; `allowRun` still
   * gates running. Point it at a dev-server route on the same origin (see the README).
   */
  report?: AgentReportOptions;
  /**
   * The `instanceId` you pass to `<DevToolbar>`, repeated here because `start(api)` is not told it.
   * Default `"default"`.
   */
  instanceId?: string;
  /** Extension id. Default `"agent"`. */
  id?: string;
  /** Bar label, used by the error chip and the label chip. Default `"Agent"`. */
  label?: string;
  /**
   * Your own icon for the bar chip, and an accessible name. The icon replaces the label in the bar
   * and precedes it in the `⋮` menu, and the chip becomes `role="img"` with an `aria-label`.
   */
  presentation?: AgentPresentation;
  /**
   * Inject `KIT_CSS` while an icon is on the bar. Default `true`. Turn it off if you ship the
   * toolbar's CSS yourself.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for that stylesheet. Wins over the `styleNonce` slot prop core
   * forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  align?: ToolbarAlign;
  order?: number;
  /**
   * Overflow collapse order, lowest first. Default `-1`, below core's `0`, so this chip collapses
   * early.
   */
  priority?: number;
  hidden?: boolean;
}

interface AgentIconChipProps {
  view: AgentChipView;
  presentation: ResolvedCompactPresentation<AgentChipView>;
  icon: ReactNode;
  agentMode: string;
  title: string;
  isOverflowed: boolean;
  injectStyles: boolean;
  styleNonce?: string;
}

/** A component, because injecting `KIT_CSS` needs an effect. */
function AgentIconChip({
  view,
  presentation,
  icon,
  agentMode,
  title,
  isOverflowed,
  injectStyles,
  styleNonce,
}: AgentIconChipProps): ReactNode {
  useEffect(() => {
    if (injectStyles) ensureKitStyles(undefined, styleNonce);
    // Injectors deduplicate in the document, so re-running on a new nonce is harmless.
  }, [injectStyles, styleNonce]);

  return (
    <span
      data-dtb-part="trigger"
      data-dtb-agent-mode={agentMode}
      // A role-less span names nothing, so `aria-label` needs the role.
      role="img"
      aria-label={resolveAccessibleName(presentation.name, view, view.label)}
      title={title}
    >
      {/* `icon: true` is safe: the caller already proved the icon paintable. */}
      {renderCompactParts({
        parts: { icon: true, text: isOverflowed ? "full" : "none", value: false },
        icon,
        iconProps: { "data-dtb-part": "agent-icon" },
        short: view.label,
        full: view.label,
        textProps: { "data-dtb-part": "agent-label" },
      })}
    </span>
  );
}

/**
 * Builds the extension. Call it once, outside render.
 *
 * For development builds: any script on the page can reach the handle.
 */
export function agentBridge(options: AgentBridgeOptions = {}): DevToolbarExtension {
  const {
    globalName = DEFAULT_GLOBAL_NAME,
    allowRun = false,
    extraKeys,
    report,
    instanceId = "default",
    id = "agent",
    label = "Agent",
    presentation: presentationOption,
    injectStyles = true,
    styleNonce: optionNonce,
    align = "end",
    order = 90,
    priority = -1,
    hidden,
  } = options;

  const presentation = resolvePresentation<AgentChipView>(presentationOption);
  const view: AgentChipView = { label, allowRun, globalName, instanceId };
  const agentMode = allowRun ? "run-enabled" : "read-only";
  const title =
    `Agent bridge on ${globalName}.instances[${JSON.stringify(instanceId)}] — ` +
    (allowRun
      ? "reads state and can run commands (allowRun)"
      : "reads state only (allowRun is off)");

  return {
    id,
    label,
    contractVersion: 2,
    align,
    order,
    priority,
    ...(hidden === undefined ? {} : { hidden }),

    compact: ({ isOverflowed, styleNonce }) => {
      const icon = resolveIcon(presentation.icon, view);
      // With no icon the chip stays the plain span: no role, no `aria-label`.
      if (!hasPaintableIcon(icon)) {
        return (
          <span data-dtb-part="trigger" data-dtb-agent-mode={agentMode} title={title}>
            {label}
          </span>
        );
      }
      return (
        <AgentIconChip
          view={view}
          presentation={presentation}
          icon={icon}
          agentMode={agentMode}
          title={title}
          isOverflowed={isOverflowed}
          injectStyles={injectStyles}
          styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
        />
      );
    },

    start(api: ExtensionRuntimeApi) {
      return installAgentBridge(api, {
        instanceId,
        globalName,
        allowRun,
        contractVersion: 2,
        ...(extraKeys === undefined ? {} : { extraKeys }),
        ...(report === undefined ? {} : { report }),
      });
    },
  };
}

export { createAgentReporter, startAgentReporter } from "./report";
export type {
  AgentCommandResult,
  AgentPendingCommand,
  AgentReportBody,
  AgentReportOptions,
  AgentReportResponse,
  AgentReportRunOutcome,
  AgentReporter,
} from "./report";
export {
  createAgentHandle,
  createAgentRegistry,
  installAgentBridge,
  readShell,
  toCommandView,
} from "./runtime";
export type { AgentRuntimeOptions } from "./runtime";
export { AGENT_MARKER, AGENT_PROTOCOL_VERSION, DEFAULT_GLOBAL_NAME } from "./types";
export type {
  AgentBarItemView,
  AgentCommandView,
  AgentHandle,
  AgentOverflowView,
  AgentRegistry,
  AgentRunResult,
  AgentSettingsView,
  AgentShellView,
  AgentSnapshot,
} from "./types";
