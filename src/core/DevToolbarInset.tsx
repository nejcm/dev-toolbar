import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import { useOptionalDevToolbar } from "./context";
import { HEIGHT_VARIABLE, instanceHeightVariable } from "./DevToolbar";

export interface DevToolbarInsetProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

/**
 * Opt-in inset: pads its content clear of the bar, which overlays the app by default. No padding
 * while the toolbar is disabled or hidden.
 */
export function DevToolbarInset({ children, style, ...rest }: DevToolbarInsetProps): ReactNode {
  const toolbar = useOptionalDevToolbar();
  // Keep defaults until mount so server HTML and the first client render agree.
  const settled = toolbar !== null && toolbar.mounted;
  const position = settled ? toolbar.position : "bottom";
  const active = settled && toolbar.enabled && toolbar.visible;
  // Falls back to the unsuffixed name so a host that sets it by hand still drives the inset.
  const padding = active
    ? `var(${instanceHeightVariable(toolbar.instanceId)}, var(${HEIGHT_VARIABLE}, 0px))`
    : "0px";

  const insetStyle: CSSProperties = {
    ...(position === "bottom" ? { paddingBottom: padding } : { paddingTop: padding }),
    ...style,
  };

  return (
    <div data-dtb-part="inset" data-dtb-position={position} style={insetStyle} {...rest}>
      {children}
    </div>
  );
}
