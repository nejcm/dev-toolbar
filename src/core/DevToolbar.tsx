import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  type DevToolbarClassNames,
  type DevToolbarExtension,
  type ExtensionErrorInfo,
  type ToolbarColorScheme,
  type ToolbarDensity,
  type ToolbarPosition,
  type ToolbarStorage,
} from "./contract";
import { Bar } from "./Bar";
import { OverlayHost } from "./OverlayHost";
import { PanelHost } from "./PanelHost";
import { DevToolbarContext, cx } from "./context";
import type { DevToolbarContextValue } from "./context";
import { createInstanceStorage, resolveStorage } from "./storage";
import { createToolbarStore } from "./store";
import { DEFAULT_SHORTCUT } from "./shortcut";
import { ensureStyles } from "./styles";
import { useStableClassNames } from "./classNames";
import { useLatestRef } from "./latest";
import { useControlledToolbarState } from "./useControlledToolbarState";
import { useCommandHost } from "./useCommandHost";
import { useExtensionLifecycle } from "./useExtensionLifecycle";
import { DEFAULT_INSTANCE_ID, useHeightVariables } from "./useHeightVariables";
import { useToolbarShortcuts } from "./useToolbarShortcuts";
import {
  ViewerSettingsContext,
  createViewerSettingActions,
  resolveSections,
  resolveViewerSettings,
} from "./viewerSettings";
import type { ViewerSettingsContextValue } from "./viewerSettings";
import { SettingsMenu } from "./SettingsMenu";
export { DEFAULT_INSTANCE_ID, HEIGHT_VARIABLE, instanceHeightVariable } from "./useHeightVariables";

interface DevToolbarSettings {
  position?: boolean;
  density?: boolean;
  colorScheme?: boolean;
  extensions?: boolean;
}

export interface DevToolbarProps {
  children?: ReactNode;
  extensions?: readonly DevToolbarExtension[];
  /** `false` renders children only — no portal, no lifecycle. Default `true`. */
  enabled?: boolean;
  /**
   * Namespaces persisted preferences. Default `"default"`; read once, on mount. Use
   * `[A-Za-z0-9_-]`: `:` is not escaped, so it can alias another scope.
   */
  instanceId?: string;
  density?: ToolbarDensity;
  colorScheme?: ToolbarColorScheme;
  /** Viewer settings sections. `false` disables settings; an object allowlists sections. */
  settings?: false | DevToolbarSettings;
  /** Initial values, used only when nothing is persisted yet. */
  defaultVisible?: boolean;
  defaultPosition?: ToolbarPosition;
  defaultPanelHeight?: number;
  /** Controlled visibility. Requires `onVisibleChange` for internal controls. */
  visible?: boolean;
  /** Controlled position. Requires `onPositionChange` for internal controls. */
  position?: ToolbarPosition;
  onVisibleChange?: (visible: boolean) => void;
  onPositionChange?: (position: ToolbarPosition) => void;
  onPanelChange?: (activePanelId: string | null) => void;
  /**
   * `undefined` → localStorage, `null` → persistence disabled. Read once, on mount; remount to swap
   * adapters.
   */
  storage?: ToolbarStorage | null;
  /** `false` skips runtime CSS injection; import `./styles.css` instead. */
  injectStyles?: boolean;
  /** Called after core logs a slot failure. */
  onExtensionError?: (error: Error, info: ExtensionErrorInfo) => void;
  /**
   * CSP nonce for injected stylesheets, forwarded to every slot as `styleNonce`. Read when a sheet
   * is created, so a later change has no effect; an extension's own `styleNonce` option wins.
   */
  styleNonce?: string;
  /**
   * Class names merged onto core's own parts. Compared field by field, so an inline object is fine.
   */
  classNames?: DevToolbarClassNames;
  /**
   * e.g. `"Mod+Shift+."`. `null` disables the toggle. Ignores events that are `defaultPrevented`,
   * repeats or mid-IME-composition; focus does not matter.
   */
  shortcut?: string | null;
  /**
   * Bind every aggregated command that declares a `shortcut`. Default `false`, because a `shortcut`
   * may only describe a listener the host already has. Precedence rules: docs/api.md.
   */
  bindCommandShortcuts?: boolean;
  /** Portal target. Defaults to `document.body`. */
  container?: HTMLElement | null;
  className?: string;
  style?: CSSProperties;
}

const EMPTY_EXTENSIONS: readonly DevToolbarExtension[] = [];

export function DevToolbar(props: DevToolbarProps): ReactNode {
  const { children, ...rest } = props;
  return (
    <DevToolbarRoot {...rest}>
      <>{children}</>
    </DevToolbarRoot>
  );
}

function DevToolbarRoot({
  children,
  extensions: extensionsProp = EMPTY_EXTENSIONS,
  enabled = true,
  instanceId: instanceIdProp = DEFAULT_INSTANCE_ID,
  density = "compact",
  colorScheme = "system",
  settings: settingsProp,
  defaultVisible = true,
  defaultPosition = "bottom",
  defaultPanelHeight,
  visible: visibleProp,
  position: positionProp,
  onVisibleChange,
  onPositionChange,
  onPanelChange,
  storage: storageProp,
  injectStyles = true,
  onExtensionError,
  styleNonce,
  classNames: classNamesProp,
  shortcut = DEFAULT_SHORTCUT,
  bindCommandShortcuts = false,
  container,
  className,
  style,
}: DevToolbarProps): ReactNode {
  const classNames = useStableClassNames(classNamesProp);
  const onExtensionErrorRef = useLatestRef(onExtensionError);

  // Captured once, on mount, so everything derived from it agrees about where preferences live.
  const [{ raw: rawStorage, base: baseStorage, instance: instanceId }] = useState(() => {
    const raw = resolveStorage(storageProp);
    return { raw, base: createInstanceStorage(raw, instanceIdProp), instance: instanceIdProp };
  });

  const [store] = useState(() =>
    createToolbarStore({
      storage: baseStorage,
      defaultVisible,
      defaultPosition,
      ...(defaultPanelHeight === undefined ? {} : { defaultPanelHeight }),
    }),
  );

  // Not `getSnapshot`: hydration's first client render must see the defaults the server saw.
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);

  const extensionInput = useMemo(
    () => [...extensionsProp, ...state.registered],
    [extensionsProp, state.registered],
  );
  const {
    extensions,
    commands,
    getCommands,
    runCommand: scopedRunCommand,
    invokeCommand: scopedInvokeCommand,
    getDiagnostics,
  } = useCommandHost(extensionInput, enabled);

  const reportExtensionError = useCallback(
    (error: Error, info: ExtensionErrorInfo): void => {
      onExtensionErrorRef.current?.(error, info);
    },
    [onExtensionErrorRef],
  );
  const sections = resolveSections(settingsProp);
  const defaultPositionOption = store.getServerSnapshot().position;
  /* oxlint-disable react/use-memo, react-hooks/exhaustive-deps -- keyed on the sections' booleans, not a fresh object. */
  const viewerSettings = useMemo(
    () =>
      resolveViewerSettings(
        {
          sections,
          position: positionProp,
          defaultPosition: defaultPositionOption,
          density,
          colorScheme,
        },
        state,
      ),
    [
      sections.position,
      sections.density,
      sections.colorScheme,
      sections.extensions,
      positionProp,
      defaultPositionOption,
      density,
      colorScheme,
      state.position,
      state.density,
      state.colorScheme,
      state.extensionSettings,
    ],
  );
  /* oxlint-enable react/use-memo, react-hooks/exhaustive-deps */
  const {
    position: effectivePosition,
    density: effectiveDensity,
    colorScheme: effectiveColorScheme,
    extensionSettings,
  } = viewerSettings;
  const {
    visible: effectiveVisible,
    setVisible,
    toggleVisible,
    setPosition,
    visibleRef,
    subscribeVisibility,
  } = useControlledToolbarState(store, state, viewerSettings, {
    visible: visibleProp,
    position: positionProp,
    onVisibleChange,
    onPositionChange,
    onPanelChange,
  });
  const viewerSettingActions = useMemo(
    () =>
      createViewerSettingActions(
        store,
        { position: positionProp, defaultPosition: defaultPositionOption, density, colorScheme },
        setPosition,
      ),
    [store, positionProp, defaultPositionOption, density, colorScheme, setPosition],
  );

  // The bar is never part of server HTML, so there is nothing to mismatch.
  const [mounted, setMounted] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => setMounted(true), []);

  useExtensionLifecycle({
    enabled,
    extensions,
    activePanelId: state.activePanelId,
    store,
    rawStorage,
    instanceId,
    visibleRef,
    subscribeVisibility,
    getCommands,
    runCommand: scopedRunCommand,
    invokeCommand: scopedInvokeCommand,
    getDiagnostics,
  });

  // First-writer-wins: a nonce that arrives after the first injection never reaches
  // the sheet, so an async nonce needs `injectStyles={false}` until it resolves.
  useEffect(() => {
    if (!enabled || !injectStyles) return;
    ensureStyles(undefined, undefined, undefined, styleNonce);
  }, [enabled, injectStyles, styleNonce]);

  // Declared after the `start(api)` effect and keyed on `extensions`, so a
  // listener from `start()` wins a shared chord, even after mount (docs/api.md).
  useToolbarShortcuts({
    enabled,
    shortcut,
    bindCommandShortcuts,
    toggleVisible,
    getCommands,
    extensions,
  });

  const shouldRender = enabled && mounted && effectiveVisible;
  const rootRef = useHeightVariables({
    enabled,
    shouldRender,
    instanceId,
    position: effectivePosition,
    panelHeight: state.panelHeight,
    activePanelId: state.activePanelId,
    container: container ?? null,
  });

  /* oxlint-disable react/use-memo, react-hooks/exhaustive-deps -- reporter is stable; handler presence is the only context dependency. */
  const contextValue = useMemo<DevToolbarContextValue>(
    () => ({
      instanceId,
      enabled,
      mounted,
      store,
      extensions,
      commands,
      getCommands,
      runCommand: scopedRunCommand,
      invokeCommand: scopedInvokeCommand,
      density: effectiveDensity,
      classNames,
      onExtensionError: onExtensionError ? reportExtensionError : undefined,
      storage: baseStorage,
      visible: effectiveVisible,
      position: effectivePosition,
      activePanelId: state.activePanelId,
      panelHeight: state.panelHeight,
      setVisible,
      toggleVisible,
      setPosition,
      openPanel: store.openPanel,
      closePanel: store.closePanel,
      togglePanel: store.togglePanel,
      setPanelHeight: store.setPanelHeight,
      register: store.register,
    }),
    [
      instanceId,
      enabled,
      mounted,
      store,
      extensions,
      commands,
      getCommands,
      scopedRunCommand,
      scopedInvokeCommand,
      effectiveDensity,
      classNames,
      onExtensionError !== undefined,
      baseStorage,
      effectiveVisible,
      effectivePosition,
      setVisible,
      toggleVisible,
      setPosition,
      state,
    ],
  );
  /* oxlint-enable react/use-memo, react-hooks/exhaustive-deps */

  const viewerSettingsValue = useMemo<ViewerSettingsContextValue>(
    () => ({ ...viewerSettings, ...viewerSettingActions }),
    [viewerSettings, viewerSettingActions],
  );

  const target = container ?? (typeof document === "undefined" ? null : document.body);

  return (
    <DevToolbarContext.Provider value={contextValue}>
      <ViewerSettingsContext.Provider value={viewerSettingsValue}>
        {children}
        {shouldRender && target
          ? createPortal(
              <div
                ref={rootRef}
                data-dev-toolbar=""
                data-dtb-part="root"
                data-dtb-instance={instanceId}
                data-dtb-position={effectivePosition}
                data-dtb-density={effectiveDensity}
                data-dtb-color-scheme={effectiveColorScheme}
                className={cx(classNames?.root, className)}
                {...(style ? { style } : {})}
              >
                <Bar
                  extensions={extensions}
                  extensionSettings={extensionSettings}
                  density={effectiveDensity}
                  activePanelId={state.activePanelId}
                  openPanel={store.openPanel}
                  closePanel={store.closePanel}
                  togglePanel={store.togglePanel}
                  classNames={classNames}
                  styleNonce={styleNonce}
                  settingsMenu={viewerSettings.enabled ? <SettingsMenu /> : null}
                />
                <OverlayHost
                  extensions={extensions}
                  density={effectiveDensity}
                  position={effectivePosition}
                  classNames={classNames}
                  styleNonce={styleNonce}
                />
                <PanelHost
                  extensions={extensions}
                  activePanelId={state.activePanelId}
                  position={effectivePosition}
                  density={effectiveDensity}
                  panelHeight={state.panelHeight}
                  setPanelHeight={store.setPanelHeight}
                  closePanel={store.closePanel}
                  classNames={classNames}
                  styleNonce={styleNonce}
                />
              </div>,
              target,
            )
          : null}
      </ViewerSettingsContext.Provider>
    </DevToolbarContext.Provider>
  );
}
