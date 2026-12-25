import { memo } from "react";
import type { ReactNode } from "react";
import type {
  DevToolbarClassNames,
  DevToolbarExtension,
  OverlaySlotProps,
  ToolbarDensity,
  ToolbarPosition,
} from "./contract";
import { cx } from "./context";
import { ExtensionBoundary } from "./ExtensionBoundary";
import { Slot } from "./Bar";

export interface OverlayHostProps {
  extensions: readonly DevToolbarExtension[];
  density: ToolbarDensity;
  position: ToolbarPosition;
  classNames?: DevToolbarClassNames | undefined;
  styleNonce?: string | undefined;
}

/**
 * Inside the root so tokens and `@layer` scoping reach overlays. Memoized so a panel-height drag
 * does not re-invoke every overlay slot.
 */
function OverlayHostImpl({
  extensions,
  density,
  position,
  classNames,
  styleNonce,
}: OverlayHostProps): ReactNode {
  const hosted = extensions.filter(
    (extension) => extension.hidden !== true && typeof extension.overlay === "function",
  );
  if (hosted.length === 0) return null;

  const props: OverlaySlotProps = {
    density,
    position,
    ...(styleNonce ? { styleNonce } : {}),
  };

  return (
    <>
      {hosted.map((extension) => (
        <div
          key={extension.id}
          data-dtb-part="overlay"
          data-dtb-ext-id={extension.id}
          className={cx(classNames?.overlay)}
        >
          <ExtensionBoundary
            extensionId={extension.id}
            label={extension.label}
            slot="overlay"
            classNames={classNames}
          >
            <Slot
              render={extension.overlay as (props: OverlaySlotProps) => ReactNode}
              props={props}
            />
          </ExtensionBoundary>
        </div>
      ))}
    </>
  );
}

export const OverlayHost = memo(OverlayHostImpl);
