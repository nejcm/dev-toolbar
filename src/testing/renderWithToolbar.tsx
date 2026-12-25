import type { RenderOptions, RenderResult } from "@testing-library/react";
import { useEffect, useLayoutEffect } from "react";
import type { ReactNode } from "react";
import {
  DevToolbar,
  HEIGHT_VARIABLE,
  ITEM_SELECTOR,
  createMemoryStorage,
  useDevToolbar,
} from "@nejcm/dev-toolbar";
import { DEFAULT_INSTANCE_ID, instanceHeightVariable } from "./heightVariable";
import type { DevToolbarProps } from "../core/DevToolbar";
import type { DevToolbarContextValue } from "../core/context";
import type {
  AnyToolbarCommand,
  CommandInvocation,
  DevToolbarExtension,
  ToolbarPosition,
} from "../core/contract";
import { installToolbarLayout, reinstallToolbarLayout } from "./layout";
import type { InstallToolbarLayoutOptions, ToolbarLayoutHandle } from "./layout";
import { requireTestingLibrary } from "./reactTestingLibrary";

export interface RenderWithToolbarOptions extends Omit<DevToolbarProps, "children"> {
  /**
   * Install the fake layout, so overflow collapse and `--dev-toolbar-height` work under jsdom.
   * `true` uses the defaults. It is torn down with the rendered tree.
   */
  layout?: boolean | InstallToolbarLayoutOptions;
  renderOptions?: RenderOptions;
}

/** Handle onto the mounted toolbar. Every mutator is `act()`-wrapped; await `runCommand()`. */
export interface ToolbarHandle {
  /**
   * The live context value. Throws after this handle's own `unmount()`, but goes stale after
   * Testing Library's `cleanup()`.
   */
  context(): DevToolbarContextValue;
  /** The mounted toolbar's root, or `null` when hidden or disabled. */
  root(): HTMLElement | null;
  bar(): HTMLElement | null;
  /**
   * First element with this `data-dtb-part` inside the toolbar's root. Your own `children` are
   * outside it.
   */
  part(part: string): HTMLElement | null;
  /** All elements with this `data-dtb-part` inside the toolbar's root. */
  parts(part: string): HTMLElement[];
  /**
   * The bar item for an extension, or `null` while it is collapsed and the `⋮` menu is closed. Ask
   * `isOverflowed()` whether it collapsed.
   */
  item(extensionId: string): HTMLElement | null;
  /**
   * The panel element for an extension. A `keepMounted` panel stays in the DOM while closed, with
   * `hidden`: use `activePanelId()` to check openness.
   */
  panel(extensionId: string): HTMLElement | null;
  /** The overlay slot's wrapper for an extension. Never collapsed, so always here. */
  overlay(extensionId: string): HTMLElement | null;
  /** The error chip an extension degraded to, if any. */
  errorChip(extensionId?: string): HTMLElement | null;
  overflowButton(): HTMLButtonElement | null;
  overflowMenu(): HTMLElement | null;
  settingsButton(): HTMLButtonElement | null;
  /** Ids currently collapsed into the `⋮` menu, whether or not it is open. */
  overflowedIds(): string[];
  /** True when this extension has been collapsed into the `⋮` menu. */
  isOverflowed(extensionId: string): boolean;
  /** Ids currently rendered in the bar itself. */
  barIds(): string[];
  /** Clicks the `⋮` button. Throws when there is nothing collapsed. */
  openOverflow(): void;
  /** Opens the settings menu. Throws when viewer settings are disabled. */
  openSettings(): void;
  /** The height this instance publishes, e.g. `"30px"`. */
  height(): string;
  /** Layout handle, when `layout` was requested. */
  layout: ToolbarLayoutHandle | null;
  /** Sets the measured bar width and lets the collapse recompute. */
  resize(width: number): void;
  visible(): boolean;
  position(): ToolbarPosition;
  activePanelId(): string | null;
  panelHeight(): number;
  setVisible(visible: boolean): void;
  toggleVisible(): void;
  setPosition(position: ToolbarPosition): void;
  openPanel(id: string): void;
  closePanel(id?: string): void;
  togglePanel(id: string): void;
  setPanelHeight(height: number): void;
  /** Dynamic registration, the `useDevToolbar().register()` path. */
  register(extension: DevToolbarExtension): () => void;
  runCommand(id: string, input?: unknown): Promise<boolean>;
  /** `runCommand` that resolves what the command returned (contract v2). */
  invokeCommand<Out = unknown>(id: string, input?: unknown): Promise<CommandInvocation<Out>>;
  /** Re-enumerates every extension's commands, as a palette does on open. */
  getCommands(): readonly AnyToolbarCommand[];
}

export interface RenderWithToolbarResult extends RenderResult {
  toolbar: ToolbarHandle;
  /** Re-renders `ui` inside the same mounted toolbar, which keeps its preferences and layout. */
  rerender: (ui?: ReactNode) => void;
}

/**
 * Ties the fake layout to the React tree, since Testing Library has no hook into `cleanup()`.
 *
 * Must render first, and install in a layout effect: StrictMode re-runs those before any passive
 * effect that may construct a `ResizeObserver`. It restores in a passive cleanup because a Suspense
 * hide runs layout cleanups.
 */
function LayoutOwner({ handle }: { handle: ToolbarLayoutHandle }): null {
  useLayoutEffect(() => {
    reinstallToolbarLayout(handle);
  }, [handle]);
  useEffect(
    () => () => {
      handle.restore();
    },
    [handle],
  );
  return null;
}

function Probe({ onRender }: { onRender: (value: DevToolbarContextValue) => void }): null {
  // During render, not in an effect, so the handle sees the most recent commit.
  onRender(useDevToolbar());
  return null;
}

/**
 * Renders `ui` inside a `<DevToolbar>`. Unlike production, `storage` defaults to a fresh in-memory
 * adapter and `instanceId` to `"test"`.
 */
export function renderWithToolbar(
  ui?: ReactNode,
  options: RenderWithToolbarOptions = {},
): RenderWithToolbarResult {
  // First, so a missing optional peer fails with an actionable message.
  const { act, render } = requireTestingLibrary();

  const { layout, renderOptions, ...toolbarProps } = options;

  const layoutHandle =
    layout === undefined || layout === false
      ? null
      : installToolbarLayout(layout === true ? {} : layout);

  const props: RenderWithToolbarProps = {
    instanceId: "test",
    ...toolbarProps,
    storage: "storage" in toolbarProps ? toolbarProps.storage : createMemoryStorage(),
  };
  const extensionSettingsEnabled =
    props.settings === undefined ||
    (props.settings !== false && props.settings.extensions === true);

  let latest: DevToolbarContextValue | null = null;
  const captured = (value: DevToolbarContextValue) => {
    latest = value;
  };

  // Shared with `rerender()`, so `LayoutOwner` stays first.
  const tree = (children: ReactNode) => (
    <>
      {layoutHandle ? <LayoutOwner handle={layoutHandle} /> : null}
      <DevToolbar {...props}>
        <Probe onRender={captured} />
        {children}
      </DevToolbar>
    </>
  );

  let result: RenderResult;
  try {
    result = render(tree(ui), renderOptions);
  } catch (error) {
    layoutHandle?.restore();
    throw error;
  }

  const context = (): DevToolbarContextValue => {
    if (!latest) {
      throw new Error(
        "[dev-toolbar/testing] the toolbar is not mounted — did render() throw, " +
          "or has unmount() already run?",
      );
    }
    return latest;
  };

  // `CSS.escape` is called as a method: jsdom's implementation throws otherwise.
  const escape = (value: string): string =>
    typeof globalThis.CSS?.escape === "function"
      ? globalThis.CSS.escape(value)
      : value.replaceAll(/["\\\n\r\f]/g, (char) =>
          char === '"' || char === "\\"
            ? `\\${char}`
            : `\\${(char.codePointAt(0) ?? 0).toString(16)} `,
        );

  const target = props.container ?? document.body;
  const rootSelector = `[data-dtb-part="root"][data-dtb-instance="${escape(props.instanceId ?? DEFAULT_INSTANCE_ID)}"]`;
  const root = () => target.querySelector<HTMLElement>(rootSelector);
  const query = <T extends HTMLElement = HTMLElement>(selector: string): T | null =>
    root()?.querySelector<T>(selector) ?? null;
  const part = (name: string) =>
    name === "root" ? root() : query(`[data-dtb-part="${escape(name)}"]`);
  const parts = (name: string) => {
    const element = root();
    if (!element) return [];
    return name === "root"
      ? [element]
      : [...element.querySelectorAll<HTMLElement>(`[data-dtb-part="${escape(name)}"]`)];
  };
  const idsOf = (nodes: HTMLElement[]) =>
    nodes
      .map((node) => node.dataset["dtbExtId"])
      .filter((id): id is string => typeof id === "string");

  const run = (fn: () => void) => {
    act(() => {
      fn();
    });
  };

  const toolbar: ToolbarHandle = {
    context,
    root,
    bar: () => part("bar"),
    part,
    parts,
    item: (id) => query(`[data-dtb-part="item"][data-dtb-ext-id="${escape(id)}"]`),
    panel: (id) => query(`[data-dtb-part="panel"][data-dtb-ext-id="${escape(id)}"]`),
    overlay: (id) => query(`[data-dtb-part="overlay"][data-dtb-ext-id="${escape(id)}"]`),
    errorChip: (id) =>
      query(
        id === undefined
          ? '[data-dtb-part="error-chip"]'
          : `[data-dtb-part="error-chip"][data-dtb-ext-id="${escape(id)}"]`,
      ),
    overflowButton: () => query<HTMLButtonElement>('[data-dtb-part="overflow-button"]'),
    overflowMenu: () => part("overflow-menu"),
    settingsButton: () => query<HTMLButtonElement>('[data-dtb-part="settings-button"]'),
    overflowedIds() {
      // The menu's items exist only while it is open.
      if (!root()) return [];
      const inBar = new Set(toolbar.barIds());
      return context()
        .extensions.filter(
          (extension) =>
            extension.hidden !== true &&
            (!extensionSettingsEnabled ||
              context().store.getSnapshot().extensionSettings[extension.id]?.shown !== false),
        )
        .map((extension) => extension.id)
        .filter((id) => !inBar.has(id));
    },
    isOverflowed: (id) => toolbar.overflowedIds().includes(id),
    barIds: () => idsOf([...(root()?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])]),
    openOverflow() {
      const button = toolbar.overflowButton();
      if (!button) {
        throw new Error(
          "[dev-toolbar/testing] nothing has collapsed — there is no ⋮ button to open.",
        );
      }
      run(() => button.click());
    },
    openSettings() {
      const button = toolbar.settingsButton();
      if (!button) {
        throw new Error(
          "[dev-toolbar/testing] viewer settings are disabled; there is no settings button to open.",
        );
      }
      run(() => button.click());
    },
    height: () => {
      const style = document.documentElement.style;
      return (
        style.getPropertyValue(instanceHeightVariable(props.instanceId ?? DEFAULT_INSTANCE_ID)) ||
        style.getPropertyValue(HEIGHT_VARIABLE)
      );
    },
    layout: layoutHandle,
    resize(width) {
      if (!layoutHandle) {
        throw new Error(
          "[dev-toolbar/testing] resize() needs renderWithToolbar({ layout: true }).",
        );
      }
      run(() => layoutHandle.resize(width));
    },
    visible: () => context().visible,
    position: () => context().position,
    activePanelId: () => context().activePanelId,
    panelHeight: () => context().panelHeight,
    setVisible: (visible) => run(() => context().setVisible(visible)),
    toggleVisible: () => run(() => context().toggleVisible()),
    setPosition: (position) => run(() => context().setPosition(position)),
    openPanel: (id) => run(() => context().openPanel(id)),
    closePanel: (id) => run(() => context().closePanel(id)),
    togglePanel: (id) => run(() => context().togglePanel(id)),
    setPanelHeight: (height) => run(() => context().setPanelHeight(height)),
    register(extension) {
      let unregister: () => void = () => {};
      run(() => {
        unregister = context().register(extension);
      });
      return () => run(() => unregister());
    },
    async runCommand(id, input) {
      // Async `act`: a command's `run` may set state after awaiting.
      let ran = false;
      await act(async () => {
        ran = await context().runCommand(id, input);
      });
      return ran;
    },
    async invokeCommand<Out = unknown>(id: string, input?: unknown) {
      let outcome: CommandInvocation<Out> = { ok: false, reason: "unknown-command" };
      await act(async () => {
        outcome = await context().invokeCommand<Out>(id, input);
      });
      return outcome;
    },
    getCommands: () => context().getCommands(),
  };

  const rerender = (next?: ReactNode) => {
    result.rerender(tree(next));
  };

  const unmount = () => {
    result.unmount();
    // Not in `Probe`'s effect cleanup, which StrictMode's remount would also fire.
    latest = null;
    layoutHandle?.restore();
  };

  return { ...result, rerender, unmount, toolbar };
}

type RenderWithToolbarProps = Omit<DevToolbarProps, "children">;
