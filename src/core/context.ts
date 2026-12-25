import { createContext, useContext } from "react";
import type {
  AnyToolbarCommand,
  CommandInvocation,
  DevToolbarClassNames,
  DevToolbarExtension,
  ExtensionErrorInfo,
  ToolbarDensity,
  ToolbarPosition,
  ToolbarStorage,
} from "./contract";
import type { PublicToolbarStore } from "./store";

export interface DevToolbarContextValue {
  instanceId: string;
  enabled: boolean;
  /**
   * False on the server and on the first client render. Gate anything derived from persisted state
   * on it.
   */
  mounted: boolean;
  store: PublicToolbarStore;
  /** Props plus dynamically registered, de-duplicated by id. Includes hidden ones. */
  extensions: readonly DevToolbarExtension[];
  /**
   * Recomputed only when the extension list changes, so it is stable as a dependency. Call
   * `getCommands()` when it must be current.
   */
  commands: readonly AnyToolbarCommand[];
  getCommands(): readonly AnyToolbarCommand[];
  /** `input` is handed to the command's `run()` unchanged (contract v2). */
  runCommand(id: string, input?: unknown): Promise<boolean>;
  invokeCommand<Out = unknown>(id: string, input?: unknown): Promise<CommandInvocation<Out>>;
  density: ToolbarDensity;
  classNames: DevToolbarClassNames;
  onExtensionError?: (error: Error, info: ExtensionErrorInfo) => void;
  storage: ToolbarStorage;
  /** Effective visibility; controlled `visible` can differ from the store snapshot. */
  visible: boolean;
  /** Effective position; controlled `position` can differ from the store snapshot. */
  position: ToolbarPosition;
  activePanelId: string | null;
  panelHeight: number;
  setVisible(visible: boolean): void;
  toggleVisible(): void;
  setPosition(position: ToolbarPosition): void;
  openPanel(id: string): void;
  closePanel(id?: string): void;
  togglePanel(id: string): void;
  setPanelHeight(height: number): void;
  /** Dynamic registration. Returns an unregister function. */
  register(extension: DevToolbarExtension): () => void;
}

export const DevToolbarContext = createContext<DevToolbarContextValue | null>(null);

/** Does not throw, for parts that must degrade outside a provider. */
export function useOptionalDevToolbar(): DevToolbarContextValue | null {
  return useContext(DevToolbarContext);
}

export function useDevToolbar(): DevToolbarContextValue {
  const value = useContext(DevToolbarContext);
  if (!value) {
    throw new Error("[dev-toolbar] useDevToolbar() must be called inside <DevToolbar>.");
  }
  return value;
}

/**
 * Commands aggregated from every extension, recomputed when the extension list changes. A palette
 * should call `useDevToolbar().getCommands()` when it opens instead.
 */
export function useToolbarCommands(): readonly AnyToolbarCommand[] {
  return useDevToolbar().commands;
}

export function cx(...values: (string | false | null | undefined)[]): string | undefined {
  const joined = values.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}
