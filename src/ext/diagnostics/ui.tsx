import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Action,
  Banner,
  Chip,
  EmptyState,
  Note,
  renderCompact,
  renderCompactParts,
  resolveAccessibleName,
  resolveCompactControl,
  useExtensionSurface,
} from "@nejcm/dev-toolbar/kit";
import type {
  CompactDefaults,
  CompactParts,
  ResolvedCompactPresentation,
} from "@nejcm/dev-toolbar/kit";
import { ensureDiagnosticsStyles } from "./css";
import { SNAPSHOT_FORMATS } from "./types";
import type { DiagnosticsBarView, SnapshotFormat } from "./types";
import type { DiagnosticsRuntime } from "./runtime";

const FORMAT_LABEL: Record<SnapshotFormat, string> = {
  markdown: "Markdown",
  json: "JSON",
};

const SHORT_LABEL = "diagnostics";

const DEFAULTS: CompactDefaults = {
  bar: { icon: false, text: "short", value: true },
  overflow: { icon: false, text: "full", value: true },
};

function iconAndText(label: string, parts: CompactParts, icon: ReactNode): ReactNode {
  return renderCompactParts({
    parts,
    icon,
    iconProps: { "data-dtb-part": "diag-icon" },
    short: SHORT_LABEL,
    full: label,
    // No kind: the kit would tint a chip that has never been tinted.
    textProps: { "data-dtb-part": "diag-label" },
  });
}

export interface ChipProps {
  runtime: DiagnosticsRuntime;
  label: string;
  presentation: ResolvedCompactPresentation<DiagnosticsBarView>;
  isOverflowed: boolean;
  isPanelOpen: boolean;
  injectStyles: boolean;
  styleNonce?: string;
  onToggle(): void;
}

/**
 * Does not capture: walking every extension's `diagnostics()` on a timer would charge everyone for
 * a rarely used feature.
 */
export function DiagnosticsChip({
  runtime,
  label,
  presentation,
  isOverflowed,
  isPanelOpen,
  injectStyles,
  styleNonce,
  onToggle,
}: ChipProps): ReactNode {
  const state = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureDiagnosticsStyles,
    styleNonce,
  );
  const omissions = state.snapshot?.omissions.length ?? 0;
  const captured = state.snapshot !== null;
  const { errors, warnings } = state;
  const caught = errors + warnings;
  const caughtText =
    errors > 0
      ? `${errors} error${errors === 1 ? "" : "s"}${warnings > 0 ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}`
      : `${warnings} warning${warnings === 1 ? "" : "s"}`;
  const accessibleLabel = [
    label,
    omissions > 0 ? `${omissions} missing` : null,
    caught > 0 ? caughtText : null,
  ]
    .filter((part) => part !== null)
    .join(", ");

  const view: DiagnosticsBarView = { captured, omissions, errors, warnings };
  const control = resolveCompactControl(presentation, view, { isOverflowed, defaults: DEFAULTS });
  const fallback = (
    <>
      {iconAndText(label, control.parts, control.icon)}
      {control.parts.value ? (
        <span data-dtb-kind="value" data-dtb-part="diag-value">
          {captured ? (omissions === 0 ? "ready" : `${omissions} missing`) : "capture"}
        </span>
      ) : null}
    </>
  );

  return (
    <button
      type="button"
      data-dtb-part="trigger"
      aria-expanded={isPanelOpen}
      aria-label={resolveAccessibleName(presentation.name, view, accessibleLabel)}
      onClick={onToggle}
      title={
        (captured
          ? `${label}: snapshot taken${omissions === 0 ? ", complete" : `, ${omissions} omission${omissions === 1 ? "" : "s"}`} — click to review, copy or download it`
          : `${label}: click to capture a snapshot for a bug report`) +
        (caught > 0 ? `\n${caughtText} captured since load; the snapshot lists them.` : "")
      }
    >
      <Chip
        data-dtb-part="diag-chip"
        data-dtb-incomplete={omissions > 0 ? "true" : "false"}
        dotProps={{ "data-dtb-part": "diag-dot" }}
      >
        {renderCompact(
          presentation,
          view,
          { icon: control.icon, isOverflowed, isPanelOpen },
          fallback,
        )}
        {caught > 0 ? (
          <span
            data-dtb-part="diag-errors"
            data-dtb-tone={errors > 0 ? "error" : "warn"}
            data-dtb-errors={String(errors)}
            data-dtb-warnings={String(warnings)}
            // The accessible name already says it.
            aria-hidden="true"
          >
            {caught}
          </span>
        ) : null}
      </Chip>
    </button>
  );
}

export interface PanelProps {
  runtime: DiagnosticsRuntime;
  label: string;
  injectStyles: boolean;
  styleNonce?: string;
}

export function DiagnosticsPanel({
  runtime,
  label,
  injectStyles,
  styleNonce,
}: PanelProps): ReactNode {
  const state = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureDiagnosticsStyles,
    styleNonce,
  );
  const [format, setFormat] = useState<SnapshotFormat>(() => runtime.readFormat());
  const [status, setStatus] = useState<string | null>(null);

  // During render it would run twice under StrictMode.
  useEffect(() => {
    if (runtime.latest() === null) runtime.capture();
  }, [runtime]);

  const snapshot = state.snapshot;
  const isEmpty = snapshot === null;
  // From the snapshot: the Markdown footer mentions the mask and would count itself.
  const view = useMemo(
    () =>
      isEmpty
        ? { text: "", masked: 0 }
        : { text: runtime.render(format), masked: runtime.maskedCount() },
    // `state.revision` is the capture identity; `snapshot` is derived from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runtime, format, state.revision, isEmpty],
  );
  const { text, masked } = view;

  const choose = (next: SnapshotFormat) => {
    setFormat(next);
    runtime.writeFormat(next);
    setStatus(null);
  };

  const recapture = () => {
    runtime.capture();
    setStatus(null);
  };

  const copy = () => {
    void runtime.copy(format).then((ok) => {
      setStatus(
        ok
          ? `Copied ${FORMAT_LABEL[format]} to the clipboard.`
          : "Clipboard unavailable — select the text below and copy it by hand.",
      );
    });
  };

  const download = () => {
    const started = runtime.download(format);
    setStatus(
      started
        ? `Downloading ${runtime.filename(format)}.`
        : "Downloads are unavailable here — copy the text below instead.",
    );
  };

  return (
    <div data-dtb-part="diag-panel" aria-label={label}>
      <div data-dtb-part="diag-toolbar" data-dtb-kind="toolbar" data-dtb-bleed="">
        <div data-dtb-part="diag-formats" role="group" aria-label="Snapshot format">
          {SNAPSHOT_FORMATS.map((id) => (
            <button
              key={id}
              type="button"
              data-dtb-part="diag-format"
              data-dtb-format={id}
              aria-pressed={format === id}
              onClick={() => choose(id)}
            >
              {FORMAT_LABEL[id]}
            </button>
          ))}
        </div>
        <Action data-dtb-part="diag-action" data-dtb-action="capture" onClick={recapture}>
          Capture again
        </Action>
        <Action
          data-dtb-part="diag-action"
          data-dtb-action="copy"
          disabled={snapshot === null}
          onClick={copy}
        >
          Copy
        </Action>
        <Action
          data-dtb-part="diag-action"
          data-dtb-action="download"
          disabled={snapshot === null}
          onClick={download}
        >
          Download
        </Action>
        <Note as="span" data-dtb-part="diag-note" role="status">
          {status ??
            (snapshot === null
              ? "Capturing…"
              : `Nothing has been sent anywhere. Read this, then copy or download it. ${
                  masked === 0
                    ? "No values matched the mask."
                    : `${masked} value${masked === 1 ? "" : "s"} masked.`
                }`)}
        </Note>
      </div>

      {snapshot !== null && snapshot.omissions.length > 0 ? (
        <Banner as="div" data-dtb-part="diag-omissions" role="alert">
          <strong>
            Incomplete — {snapshot.omissions.length} thing
            {snapshot.omissions.length === 1 ? "" : "s"} could not be included.
          </strong>{" "}
          They are listed in the snapshot itself as well, so whoever reads the ticket sees them too.
          <ul data-dtb-part="diag-omission-list">
            {snapshot.omissions.map((omission) => (
              <li key={omission.id} data-dtb-omission={omission.id}>
                <code>{omission.id}</code> ({omission.label}): {omission.reason}
              </li>
            ))}
          </ul>
        </Banner>
      ) : null}

      {snapshot === null ? (
        <EmptyState as="p" data-dtb-part="diag-empty">
          No snapshot yet.
        </EmptyState>
      ) : (
        <pre
          data-dtb-part="diag-preview"
          data-dtb-format={format}
          // Scrollable, so it must be keyboard-reachable.
          role="region"
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          aria-label={`${label} snapshot, ${FORMAT_LABEL[format]}`}
        >
          {text}
        </pre>
      )}
    </div>
  );
}
