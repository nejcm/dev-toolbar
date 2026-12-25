import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Sparkline } from "./Sparkline";
import {
  Action,
  Chip,
  CopyButton,
  Note,
  Row,
  Rows,
  renderCompact,
  renderCompactParts,
  resolveAccessibleName,
  resolveCompactControl,
  resolveNameOverride,
  useExtensionSurface,
} from "@nejcm/dev-toolbar/kit";
import type {
  CompactDefaults,
  CompactParts,
  ResolvedCompactPresentation,
} from "@nejcm/dev-toolbar/kit";
import { ensureMetricsStyles } from "./css";
import { formatBytes, formatMs, shortenUrl } from "./format";
import type { MetricsRuntime } from "./runtime";
import { metricView } from "./types";
import type { CollectorId, MetricView, MetricsSnapshot } from "./types";

/**
 * In a `⋮` row the value sits outside the chip, but `render` still owns it: the row drops the span
 * when a callback painted.
 */

const DEFAULTS: CompactDefaults = {
  bar: { icon: false, text: "short", value: true },
  overflow: { icon: false, text: "full", value: true },
};

function iconAndText(
  view: MetricView,
  parts: CompactParts,
  icon: ReactNode,
  labelId?: string,
): ReactNode {
  return renderCompactParts({
    parts,
    icon,
    iconProps: { "data-dtb-part": "metrics-icon" },
    short: view.label,
    full: view.title,
    textProps: {
      "data-dtb-part": "metrics-label",
      "data-dtb-kind": "label",
      // Last, so the pinned attribute order holds.
      ...(labelId === undefined ? {} : { id: labelId }),
    },
  });
}

export interface ChipsProps {
  runtime: MetricsRuntime;
  label: string;
  presentation: ResolvedCompactPresentation<MetricView>;
  isOverflowed: boolean;
  isPanelOpen: boolean;
  injectStyles: boolean;
  styleNonce?: string;
  onToggle(): void;
}

export function MetricsChips({
  runtime,
  label,
  presentation,
  isOverflowed,
  isPanelOpen,
  injectStyles,
  styleNonce,
  onToggle,
}: ChipsProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureMetricsStyles,
    styleNonce,
  );

  // From `useId()`, not the extension id: two toolbars on one page would share ids.
  const idPrefix = `dtb-metrics-${useId().replace(/:/g, "")}`;
  const valueId = (id: CollectorId) => `${idPrefix}-value-${id}`;
  const labelId = (id: CollectorId) => `${idPrefix}-label-${id}`;

  const named = snapshot.order[0];
  // Contains the bar's visible words (WCAG 2.5.3), not the numbers, which would re-speak on every
  // focus. `aria-describedby` carries those.
  const triggerName =
    named === undefined
      ? label
      : resolveAccessibleName(
          presentation.name,
          metricView(snapshot, named),
          `${label}: ${snapshot.order.map((id) => metricView(snapshot, id).label).join(", ")}`,
        );

  if (isOverflowed) {
    return (
      <div data-dtb-part="metrics-overflow-list">
        {snapshot.order.map((id) => {
          const view = metricView(snapshot, id);
          const control = resolveCompactControl(presentation, view, {
            isOverflowed: true,
            defaults: DEFAULTS,
          });
          // A row is named by its content, so the attribute is written only for a consumer's name.
          const rowName = resolveNameOverride(presentation.name, view);
          const fallback = iconAndText(view, control.parts, control.icon);
          // `=== fallback` below means the consumer did not paint here, or returned `ctx.fallback`.
          const rendered = renderCompact(
            presentation,
            view,
            { icon: control.icon, isOverflowed: true, isPanelOpen },
            fallback,
          );
          return (
            <button
              key={id}
              type="button"
              data-dtb-part="metrics-overflow-row"
              data-dtb-metric={id}
              data-dtb-severity={view.severity}
              {...(rowName === undefined ? {} : { "aria-label": rowName })}
              onClick={onToggle}
              title={view.hint}
            >
              <Chip
                severity={view.severity}
                data-dtb-part="metrics-chip"
                dotProps={{ "data-dtb-part": "metrics-dot" }}
              >
                {rendered}
              </Chip>
              {/* Outside the chip, and painted only on the fallback, or a callback would repeat
                 the value. */}
              {control.parts.value && rendered === fallback ? (
                <span
                  data-dtb-part="metrics-value"
                  data-dtb-kind="value"
                  data-dtb-severity={view.severity}
                >
                  {view.display}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    );
  }

  // Built first, because the button points at whichever value spans were painted.
  const chips = snapshot.order.map((id) => {
    const view = metricView(snapshot, id);
    const control = resolveCompactControl(presentation, view, {
      isOverflowed: false,
      defaults: DEFAULTS,
    });
    const fallback = (
      <>
        {iconAndText(view, control.parts, control.icon, labelId(id))}
        {control.parts.value ? (
          <span
            data-dtb-kind="value"
            data-dtb-severity={view.severity}
            data-dtb-part="metrics-value"
            id={valueId(id)}
          >
            {view.display}
          </span>
        ) : null}
      </>
    );
    const rendered = renderCompact(
      presentation,
      view,
      { icon: control.icon, isOverflowed: false, isPanelOpen },
      fallback,
    );
    return { id, view, control, fallback, rendered };
  });

  // Each label id with its value id: values alone would ask the listener to match numbers by
  // position, and an unsupported collector has none.
  const describedBy = chips
    .flatMap((chip) => {
      if (chip.rendered !== chip.fallback || !chip.control.parts.value) return [];
      const value = valueId(chip.id);
      return chip.control.parts.text === "none" ? [value] : [labelId(chip.id), value];
    })
    .join(" ");

  return (
    <button
      type="button"
      data-dtb-part="trigger"
      aria-expanded={isPanelOpen}
      aria-label={triggerName}
      {...(describedBy === "" ? {} : { "aria-describedby": describedBy })}
      onClick={onToggle}
      title="Runtime performance — click for details"
    >
      <span data-dtb-part="metrics-chips">
        {chips.map(({ id, view, rendered }) => (
          <Chip
            key={id}
            severity={view.severity}
            data-dtb-part="metrics-chip"
            data-dtb-metric={id}
            data-dtb-severity={view.severity}
            dotProps={{ "data-dtb-part": "metrics-dot" }}
          >
            {rendered}
          </Chip>
        ))}
      </span>
    </button>
  );
}

export interface PanelProps {
  runtime: MetricsRuntime;
  injectStyles: boolean;
  styleNonce?: string;
}

export function MetricsPanel({ runtime, injectStyles, styleNonce }: PanelProps): ReactNode {
  const snapshot = useExtensionSurface(
    runtime.store,
    injectStyles,
    ensureMetricsStyles,
    styleNonce,
  );
  const first = snapshot.order[0] ?? "memory";
  const idPrefix = `dtb-metrics-${useId().replace(/:/g, "")}`;
  const tabRefs = useRef<Partial<Record<CollectorId, HTMLButtonElement | null>>>(
    Object.create(null),
  );
  // start(api) has run by the time a panel can open.
  const [active, setActive] = useState<CollectorId>(() => runtime.readTab() ?? first);

  const select = (id: CollectorId) => {
    setActive(id);
    runtime.writeTab(id);
  };

  const view = metricView(snapshot, snapshot.order.includes(active) ? active : first);
  const collector = runtime.collectors.find((entry) => entry.id === view.id);
  const tabId = (id: CollectorId) => `${idPrefix}-tab-${id}`;
  const metricsPanelId = `${idPrefix}-panel`;
  const focusTab = (id: CollectorId | undefined) => {
    if (id === undefined) return;
    select(id);
    tabRefs.current[id]?.focus();
  };

  const moveTab = (id: CollectorId, offset: number) => {
    const index = snapshot.order.indexOf(id);
    const nextIndex = (index + offset + snapshot.order.length) % snapshot.order.length;
    focusTab(snapshot.order[nextIndex]);
  };

  return (
    <div data-dtb-part="metrics-panel" data-dtb-severity={view.severity}>
      <div data-dtb-part="metrics-tabs" data-dtb-bleed="" role="tablist" aria-label="Metrics">
        {snapshot.order.map((id) => {
          const tab = metricView(snapshot, id);
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabId(id)}
              data-dtb-part="metrics-tab"
              data-dtb-metric={id}
              data-dtb-severity={tab.severity}
              aria-selected={tab.id === view.id}
              aria-controls={metricsPanelId}
              tabIndex={tab.id === view.id ? 0 : -1}
              ref={(node) => {
                tabRefs.current[id] = node;
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                  event.preventDefault();
                  moveTab(id, 1);
                } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                  event.preventDefault();
                  moveTab(id, -1);
                } else if (event.key === "Home") {
                  event.preventDefault();
                  focusTab(snapshot.order[0]);
                } else if (event.key === "End") {
                  event.preventDefault();
                  focusTab(snapshot.order[snapshot.order.length - 1]);
                }
              }}
              onClick={() => select(id)}
            >
              <span
                data-dtb-part="metrics-dot"
                data-dtb-kind="dot"
                data-dtb-severity={tab.severity}
                aria-hidden="true"
              />
              {tab.title}
            </button>
          );
        })}
      </div>

      <div
        id={metricsPanelId}
        data-dtb-part="metrics-section"
        data-dtb-bleed=""
        data-dtb-metric={view.id}
        role="tabpanel"
        aria-labelledby={tabId(view.id)}
      >
        <div data-dtb-part="metrics-headline">
          <span data-dtb-part="metrics-headline-value" data-dtb-kind="value">
            {view.display}
          </span>
          <Note as="span" data-dtb-part="metrics-note">
            {view.unit}
          </Note>
          {view.status === "unsupported" ? (
            <Note as="span" data-dtb-part="metrics-note">
              — unsupported here
            </Note>
          ) : null}
        </div>

        <p data-dtb-part="metrics-hint">{view.hint}</p>

        {collector && view.status === "ok" ? (
          <Sparkline series={collector.series} revision={snapshot.revision} label={view.title} />
        ) : null}

        {view.detail.length > 0 ? (
          <Rows data-dtb-part="metrics-rows">
            {view.detail.map(([label, value]) => (
              <Row key={label} label={label}>
                {value}
              </Row>
            ))}
          </Rows>
        ) : null}

        {view.id === "network" ? <RequestTable requests={snapshot.requests} /> : null}

        {collector ? (
          <Note data-dtb-part="metrics-note">Collector cost: {collector.estimatedCost}.</Note>
        ) : null}
      </div>

      <div data-dtb-part="metrics-actions" data-dtb-bleed="">
        <Action
          data-dtb-part="metrics-action"
          data-dtb-action="reset"
          onClick={() => runtime.reset()}
        >
          Reset
        </Action>
        <CopyButton
          text={() => JSON.stringify(runtime.diagnostics(), null, 2)}
          statusText={{
            ok: "Copied — URLs and credential-shaped values are masked.",
            failed: "Clipboard unavailable.",
            idle: "URLs and credential-shaped values are masked before this leaves the page. Read it before you paste it.",
          }}
          statusProps={{ "data-dtb-part": "metrics-note" }}
          data-dtb-part="metrics-action"
          data-dtb-action="copy"
        >
          Copy diagnostic data
        </CopyButton>
      </div>
    </div>
  );
}

function RequestTable({ requests }: { requests: MetricsSnapshot["requests"] }): ReactNode {
  if (requests.length === 0) {
    return <Note data-dtb-part="metrics-note">No requests observed yet.</Note>;
  }
  return (
    <table data-dtb-part="metrics-requests">
      <thead>
        <tr>
          <th scope="col">Method</th>
          <th scope="col">Status</th>
          <th scope="col">Time</th>
          <th scope="col">Size</th>
          <th scope="col">URL</th>
        </tr>
      </thead>
      <tbody>
        {requests.slice(0, 30).map((request) => (
          <tr key={request.id} data-dtb-state={request.state}>
            <td>{request.method}</td>
            <td>{request.status ?? request.state}</td>
            <td>{formatMs(request.duration)}</td>
            <td>{request.bytes === undefined ? "—" : formatBytes(request.bytes, 1)}</td>
            <td data-dtb-url="">{shortenUrl(request.url, 96)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
