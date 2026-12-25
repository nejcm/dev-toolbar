import type { ReactNode } from "react";
import type {
  CompactSlotProps,
  DevToolbarClassNames,
  DevToolbarExtension,
  ToolbarDensity,
} from "./contract";
import { cx } from "./context";
import { ExtensionBoundary } from "./ExtensionBoundary";
import { OverflowBar } from "./Overflow";
import type { ExtensionSettings } from "./store";
import { acceptedPreset, isShownInBar } from "./viewerSettings";

/**
 * Runs a slot in a child component, so a throw reaches the error boundary instead of the bar's
 * render.
 */
export function Slot<T>({
  render,
  props,
}: {
  render: (props: T) => ReactNode;
  props: T;
}): ReactNode {
  return <>{render(props)}</>;
}

export function sortExtensions(
  extensions: readonly DevToolbarExtension[],
  extensionSettings: ExtensionSettings = {},
): {
  start: DevToolbarExtension[];
  end: DevToolbarExtension[];
} {
  const visible = extensions.filter((extension) => isShownInBar(extension, extensionSettings));
  const byOrder = (a: DevToolbarExtension, b: DevToolbarExtension) =>
    (a.order ?? 0) - (b.order ?? 0);
  return {
    start: visible.filter((extension) => (extension.align ?? "start") === "start").sort(byOrder),
    end: visible.filter((extension) => extension.align === "end").sort(byOrder),
  };
}

export interface BarProps {
  extensions: readonly DevToolbarExtension[];
  extensionSettings?: ExtensionSettings | undefined;
  density: ToolbarDensity;
  activePanelId: string | null;
  openPanel: (id: string) => void;
  closePanel: (id?: string) => void;
  togglePanel: (id: string) => void;
  classNames?: DevToolbarClassNames | undefined;
  styleNonce?: string | undefined;
  settingsMenu?: ReactNode;
}

export function Bar({
  extensions,
  extensionSettings = {},
  density,
  activePanelId,
  openPanel,
  closePanel,
  togglePanel,
  classNames,
  styleNonce,
  settingsMenu,
}: BarProps): ReactNode {
  const { start, end } = sortExtensions(extensions, extensionSettings);

  const renderItem = (
    extension: DevToolbarExtension,
    { isOverflowed }: { isOverflowed: boolean },
  ): ReactNode => {
    const isPanelOpen = activePanelId === extension.id;
    const hasPanel = typeof extension.panel === "function";
    const preset = acceptedPreset(extension, extensionSettings);
    const slotProps: CompactSlotProps = {
      isOverflowed,
      isPanelOpen,
      density,
      openPanel: () => openPanel(extension.id),
      closePanel: () => closePanel(extension.id),
      togglePanel: () => togglePanel(extension.id),
      ...(preset ? { preset } : {}),
      ...(styleNonce ? { styleNonce } : {}),
    };

    return (
      <div
        key={extension.id}
        data-dtb-part="item"
        data-dtb-ext-id={extension.id}
        data-dtb-align={extension.align ?? "start"}
        data-dtb-overflowed={isOverflowed ? "true" : undefined}
        data-dtb-panel-open={isPanelOpen ? "true" : undefined}
        className={cx(classNames?.item)}
      >
        <ExtensionBoundary
          extensionId={extension.id}
          label={extension.label}
          slot="compact"
          classNames={classNames}
        >
          {extension.compact ? (
            <Slot render={extension.compact} props={slotProps} />
          ) : hasPanel ? (
            <button
              type="button"
              data-dtb-part="trigger"
              aria-expanded={isPanelOpen}
              onClick={() => togglePanel(extension.id)}
            >
              {extension.label}
            </button>
          ) : (
            <span data-dtb-part="trigger">{extension.label}</span>
          )}
        </ExtensionBoundary>
      </div>
    );
  };

  return (
    <OverflowBar
      startItems={start}
      endItems={end}
      renderItem={renderItem}
      classNames={classNames}
      settingsMenu={settingsMenu}
    />
  );
}
