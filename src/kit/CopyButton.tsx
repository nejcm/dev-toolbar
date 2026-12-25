import { forwardRef, useCallback, useRef, useState } from "react";
import type { ButtonHTMLAttributes, HTMLAttributes } from "react";
import { writeClipboardText } from "../runtime";

type DataAttributes = { [name: `data-${string}`]: string | undefined };

export type CopyStatus = "idle" | "ok" | "failed";

export interface CopyButtonStatusText {
  idle: string;
  ok: string;
  failed: string;
}

export interface UseCopyStatusResult {
  status: CopyStatus;
  copy(text: string | null): void;
}

/** Owns the clipboard outcome state without owning any DOM. */
export function useCopyStatus(): UseCopyStatusResult {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const latest = useRef(0);
  const copy = useCallback((text: string | null) => {
    const attempt = ++latest.current;
    if (text === null) {
      setStatus("failed");
      return;
    }
    // Leave the last outcome so an identical one still changes the live region.
    setStatus("idle");
    void writeClipboardText(text).then((ok) => {
      if (attempt === latest.current) setStatus(ok ? "ok" : "failed");
    });
  }, []);
  return { status, copy };
}

export interface CopyButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** The text to copy, resolved on activation when supplied as a function. */
  text: string | (() => string);
  statusText: CopyButtonStatusText;
  statusProps?: HTMLAttributes<HTMLSpanElement> & DataAttributes;
}

export const CopyButton = forwardRef<HTMLButtonElement, CopyButtonProps>(function CopyButton(
  { children, onClick, statusProps, statusText, text, type = "button", ...rest },
  ref,
) {
  const { status, copy } = useCopyStatus();
  const { role = "status", ...statusRest } = statusProps ?? {};

  return (
    <>
      <button
        {...rest}
        ref={ref}
        type={type}
        data-dtb-kind="action"
        onClick={(event) => {
          onClick?.(event);
          copy(typeof text === "function" ? text() : text);
        }}
      >
        {children}
      </button>
      <span {...statusRest} data-dtb-kind="note" role={role}>
        {statusText[status]}
      </span>
    </>
  );
});
