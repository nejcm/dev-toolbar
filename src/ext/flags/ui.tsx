import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Action,
  Banner,
  CopyButton,
  EmptyState,
  Note,
  SearchField,
  Select,
  Tag,
  TextInput,
  hasPaintableIcon,
  renderCompact,
  renderCompactParts,
  resolveAccessibleName,
  resetUrl,
  resolveCompactControl,
  resolveIcon,
  useExtensionSurface,
} from "@nejcm/dev-toolbar/kit";
import type {
  CompactDefaults,
  CompactParts,
  ResolvedCompactPresentation,
} from "@nejcm/dev-toolbar/kit";
import { ensureFlagsStyles } from "./css";
import { matchesQuery, parseValue, severityFor } from "./types";
import type { FlagValue, FlagView, FlagsSnapshot } from "./types";
import type { FlagsRuntime } from "./runtime";

/** `"flags"` in the `⋮` menu too, unlike the other extensions. */
const CHIP_DEFAULTS: CompactDefaults = {
  bar: { icon: false, text: "short", value: true },
  overflow: { icon: false, text: "short", value: true },
};

/** `icon: true`, so the string {@link PromotedFlag.icon} keeps working under `"default"`. */
const PROMOTED_DEFAULTS: CompactDefaults = {
  bar: { icon: true, text: "short", value: true },
  overflow: { icon: true, text: "short", value: true },
};

const NO_PRESENTATION: ResolvedCompactPresentation<FlagView> = { preset: "default" };

/**
 * The legacy string icon keeps its own bare `<span aria-hidden="true">`; `presentation.icon` gets
 * kit's `Glyph`.
 */
function promotedParts(
  label: string,
  parts: CompactParts,
  icon: ReactNode,
  legacy: string | undefined,
): ReactNode {
  const paintsLegacy = parts.icon && legacy !== undefined;
  return (
    <>
      {paintsLegacy ? <span aria-hidden="true">{legacy}</span> : null}
      {renderCompactParts({
        parts: { ...parts, icon: parts.icon && !paintsLegacy },
        icon,
        iconProps: { "data-dtb-part": "flag-promoted-icon" },
        short: label,
        full: label,
      })}
    </>
  );
}

function PromotedControl({
  view,
  presentation,
  writable,
  isOverflowed,
  isPanelOpen,
  onToggle,
  onOpen,
}: {
  view: FlagView;
  presentation: ResolvedCompactPresentation<FlagView>;
  writable: boolean;
  isOverflowed: boolean;
  isPanelOpen: boolean;
  onToggle(): void;
  onOpen(): void;
}): ReactNode {
  const label = view.promotedLabel ?? view.label;
  const on = view.effective === true;
  const toggleable = writable && view.type === "boolean";

  const title = [
    `${view.key} = ${view.effectiveText}`,
    view.overridden
      ? `locally overridden — the app's own value is ${view.baseText}`
      : `from ${view.source}`,
    toggleable ? "click to toggle" : "click to open the flags panel",
    view.reloadBehavior === "live" ? null : `changing it needs a ${view.reloadBehavior}`,
  ]
    .filter(Boolean)
    .join(" · ");

  // Only the label names this control. A switch announces its own state; a non-boolean adds its
  // value.
  const accessibleLabel = view.type === "boolean" ? label : `${label}, ${view.effectiveText}`;

  // Resolved first, because a function icon may decline, and the legacy glyph then fills the slot.
  const rich = resolveIcon(presentation.icon, view);
  // `""` and `false` are not icons.
  const legacy =
    !hasPaintableIcon(rich) && hasPaintableIcon(view.promotedIcon) ? view.promotedIcon : undefined;
  const control = resolveCompactControl({ ...presentation, icon: legacy ?? rich }, view, {
    isOverflowed,
    defaults: PROMOTED_DEFAULTS,
  });

  const paintsValue = control.parts.value && view.type !== "boolean";
  // Otherwise a promoted boolean under `"value"`, or an iconless `"icon-value"`, would paint only a
  // dot.
  const parts =
    control.parts.icon || control.parts.text !== "none" || paintsValue
      ? control.parts
      : { ...control.parts, text: "short" as const };

  const fallback = (
    <>
      {promotedParts(label, parts, control.icon, legacy)}
      {paintsValue ? (
        <span data-dtb-part="flag-promoted-value" data-dtb-kind="value">
          {view.effectiveText}
        </span>
      ) : null}
    </>
  );

  return (
    <button
      type="button"
      data-dtb-part="flag-promoted"
      data-dtb-flag={view.key}
      data-dtb-overridden={view.overridden ? "true" : "false"}
      aria-label={resolveAccessibleName(presentation.name, view, accessibleLabel)}
      {...(toggleable ? { role: "switch", "aria-checked": on } : {})}
      onClick={toggleable ? onToggle : onOpen}
      title={title}
    >
      {/* State, not text, so it stays outside the preset and `render`. */}
      <span data-dtb-part="flag-promoted-dot" data-dtb-kind="dot" aria-hidden="true" />
      {renderCompact(
        presentation,
        view,
        { icon: control.icon, isOverflowed, isPanelOpen },
        fallback,
      )}
    </button>
  );
}

export interface ChipProps {
  runtime: FlagsRuntime;
  label: string;
  presentation: ResolvedCompactPresentation<FlagsSnapshot>;
  promotedPresentations: ReadonlyMap<number, ResolvedCompactPresentation<FlagView>>;
  isOverflowed: boolean;
  isPanelOpen: boolean;
  injectStyles: boolean;
  styleNonce?: string;
  onToggle(): void;
  onOpen(): void;
}

export function FlagsChip({
  runtime,
  label,
  presentation,
  promotedPresentations,
  isOverflowed,
  isPanelOpen,
  injectStyles,
  styleNonce,
  onToggle,
  onOpen,
}: ChipProps): ReactNode {
  const snapshot = useExtensionSurface(runtime.store, injectStyles, ensureFlagsStyles, styleNonce);

  const count = snapshot.supplied ? snapshot.flags.length : 0;
  const summary =
    snapshot.overriddenCount > 0 ? `${snapshot.overriddenCount} overridden` : `${count}`;
  const title = snapshot.supplied
    ? `Feature flags: ${count} · ${snapshot.overriddenCount} locally overridden${snapshot.writable ? "" : " · read-only"}`
    : "Feature flags: none supplied to flags()";

  const control = resolveCompactControl(presentation, snapshot, {
    isOverflowed,
    defaults: CHIP_DEFAULTS,
  });
  const contents = (
    <>
      {renderCompactParts({
        parts: control.parts,
        icon: control.icon,
        iconProps: { "data-dtb-part": "flag-icon" },
        short: "flags",
        full: label,
        textProps: { "data-dtb-part": "flag-label", "data-dtb-kind": "label" },
      })}
      {control.parts.value ? <span data-dtb-part="flag-count">{summary}</span> : null}
    </>
  );

  const trigger = (
    <button
      type="button"
      data-dtb-part={isOverflowed ? "flag-overflow-trigger" : "trigger"}
      aria-expanded={isPanelOpen}
      aria-label={resolveAccessibleName(presentation.name, snapshot, label)}
      onClick={onToggle}
      title={title}
    >
      {/* Not the kit's <Chip>, which always renders a dot and would shift the summary. */}
      <span
        data-dtb-part="flag-chip"
        data-dtb-kind="chip"
        data-dtb-overridden={snapshot.overriddenCount > 0 ? "true" : "false"}
      >
        {renderCompact(
          presentation,
          snapshot,
          { icon: control.icon, isOverflowed, isPanelOpen },
          contents,
        )}
      </span>
    </button>
  );

  // A collapsed extension takes its promoted flags with it, so they render here too.
  const promoted = snapshot.promoted.map((view) => (
    <PromotedControl
      key={view.key}
      view={view}
      presentation={promotedPresentations.get(view.promotedIndex ?? -1) ?? NO_PRESENTATION}
      writable={snapshot.writable}
      isOverflowed={isOverflowed}
      isPanelOpen={isPanelOpen}
      onToggle={() => runtime.toggle(view.key)}
      onOpen={onOpen}
    />
  ));

  if (isOverflowed) {
    return (
      <div data-dtb-part="flag-overflow">
        {promoted}
        {trigger}
      </div>
    );
  }

  return (
    <>
      {promoted}
      {trigger}
    </>
  );
}

function Editor({
  view,
  writable,
  runtime,
}: {
  view: FlagView;
  writable: boolean;
  runtime: FlagsRuntime;
}): ReactNode {
  // Uncontrolled between commits: the store republishes while you type and would fight the caret.
  const [draft, setDraft] = useState("");
  const [rejected, setRejected] = useState(false);

  if (!writable) {
    return (
      <Note as="span" data-dtb-part="flag-note" data-dtb-role="read-only">
        read-only
      </Note>
    );
  }

  const commit = (value: FlagValue) => runtime.setOverride(view.key, value);

  // An orphan has no definition to edit against.
  if (view.orphaned) {
    return <ClearButton view={view} runtime={runtime} />;
  }

  if (view.type === "boolean") {
    return (
      <>
        <button
          type="button"
          role="switch"
          aria-checked={view.effective === true}
          aria-label={`Toggle ${view.key}`}
          data-dtb-part="flag-switch"
          data-dtb-flag={view.key}
          onClick={() => runtime.toggle(view.key)}
        >
          {view.effectiveText}
        </button>
        <ClearButton view={view} runtime={runtime} />
      </>
    );
  }

  if (view.type === "variant" && view.variants && view.variants.length > 0) {
    // Options carry the index: an `<option value>` is DOM text, so a credential variant would sit
    // unmasked in the page.
    const variants = view.variants;
    const texts = view.variantTexts;
    const selected = variants.findIndex((variant) => Object.is(variant, view.effective));
    return (
      <>
        <Select
          data-dtb-part="flag-input"
          data-dtb-flag={view.key}
          aria-label={`Override ${view.key}`}
          value={view.masked || selected < 0 ? "" : String(selected)}
          onChange={(next) => {
            // The placeholder is a real option.
            if (next === "") return;
            const chosen = variants[Number(next)];
            if (chosen !== undefined) commit(chosen);
          }}
        >
          {view.masked || selected < 0 ? (
            <option value="">{view.masked ? "(masked)" : "—"}</option>
          ) : null}
          {variants.map((_variant, index) => (
            <option key={index} value={String(index)}>
              {texts?.[index] ?? `variant ${index + 1}`}
            </option>
          ))}
        </Select>
        <ClearButton view={view} runtime={runtime} />
      </>
    );
  }

  // A refused edit keeps the draft, so it can be fixed.
  const tryCommit = () => {
    if (draft === "") return;
    const parsed = parseValue(view.type, draft);
    if (parsed === undefined) {
      setRejected(true);
      return;
    }
    setRejected(false);
    commit(parsed);
    setDraft("");
  };

  return (
    <>
      <TextInput
        data-dtb-part="flag-input"
        data-dtb-flag={view.key}
        aria-label={`Override ${view.key}`}
        aria-invalid={rejected}
        data-dtb-invalid={rejected ? "true" : "false"}
        // `type="number"` silently discards unparseable text, which would pin the flag to zero.
        type="text"
        {...(view.type === "number" ? { inputMode: "decimal" as const } : {})}
        // A masked value must not leak back out through the editor.
        placeholder={view.masked ? "masked — type a new value" : view.effectiveText}
        title={rejected ? `Not a ${view.type} — nothing was applied.` : `Override ${view.key}`}
        value={draft}
        onChange={(next) => {
          setDraft(next);
          setRejected(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          tryCommit();
        }}
        onBlur={tryCommit}
      />
      {rejected ? (
        <Tag data-dtb-part="flag-tag" data-dtb-tag="rejected" role="alert">
          not a {view.type}
        </Tag>
      ) : null}
      <ClearButton view={view} runtime={runtime} />
    </>
  );
}

function ClearButton({ view, runtime }: { view: FlagView; runtime: FlagsRuntime }): ReactNode {
  return (
    <Action
      data-dtb-part="flag-action"
      data-dtb-action="clear"
      data-dtb-flag={view.key}
      disabled={!view.overridden && view.applyError === undefined}
      title={`Drop the local override on ${view.key} and go back to the application's own value`}
      onClick={() => runtime.clearOverride(view.key)}
    >
      clear
    </Action>
  );
}

function Row({
  view,
  writable,
  runtime,
  reloadPending,
}: {
  view: FlagView;
  writable: boolean;
  runtime: FlagsRuntime;
  reloadPending: boolean;
}): ReactNode {
  return (
    <li
      data-dtb-part="flag-row"
      data-dtb-kind="row"
      data-dtb-flag={view.key}
      data-dtb-overridden={view.overridden ? "true" : "false"}
      data-dtb-orphaned={view.orphaned ? "true" : "false"}
      data-dtb-severity={severityFor(view)}
      data-dtb-type={view.type}
      data-dtb-source={view.source}
    >
      <div data-dtb-part="flag-name">
        <span>{view.label}</span>
        <code data-dtb-part="flag-key">{view.key}</code>
        {view.overridden ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="override">
            overridden
          </Tag>
        ) : null}
        {view.applyError ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="not-applied" title={view.applyError}>
            {/* This slot also records a failed clear. */}
            {view.overridden ? "override not applied" : "clear not applied"}
          </Tag>
        ) : null}
        {view.typeMismatch ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="type-mismatch" title={view.typeMismatch}>
            not a {view.type}
          </Tag>
        ) : null}
        {view.orphaned ? (
          <Tag
            data-dtb-part="flag-tag"
            data-dtb-tag="orphaned"
            title="Your application still receives this override, but no flag in the current catalogue has this key — usually a renamed or deleted flag."
          >
            no longer in the catalogue
          </Tag>
        ) : null}
        {view.promoted ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="promoted">
            promoted
          </Tag>
        ) : null}
        {view.masked ? (
          <Tag
            data-dtb-part="flag-tag"
            data-dtb-tag="masked"
            title="This value was masked before it was rendered or copied."
          >
            masked
          </Tag>
        ) : null}
        {view.expired ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="expired">
            expired {view.expiresAt}
          </Tag>
        ) : null}
        {reloadPending ? (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="reload">
            reload required
          </Tag>
        ) : view.reloadBehavior === "live" ? null : (
          <Tag data-dtb-part="flag-tag" data-dtb-tag="reload-behavior">
            {view.reloadBehavior}
          </Tag>
        )}
      </div>

      <div data-dtb-part="flag-editor">
        <Editor view={view} writable={writable} runtime={runtime} />
      </div>

      <div data-dtb-part="flag-values">
        <span>
          now{" "}
          <span
            data-dtb-part="flag-value"
            data-dtb-kind="value"
            data-dtb-role="effective"
            data-dtb-overridden={view.overridden ? "true" : "false"}
          >
            {view.effectiveText}
          </span>
        </span>
        {/* Stays visible beside the override, so nobody debugs against a value the server never
           sent. */}
        <span>
          app{" "}
          <span data-dtb-part="flag-value" data-dtb-kind="value" data-dtb-role="base">
            {view.baseText}
          </span>
        </span>
        <span>
          default{" "}
          <span data-dtb-part="flag-value" data-dtb-kind="value" data-dtb-role="default">
            {view.defaultText}
          </span>
        </span>
        <span data-dtb-part="flag-source">source {view.source}</span>
      </div>

      {view.description || view.owner || view.projectUrl ? (
        <p data-dtb-part="flag-meta">
          {view.description}
          {view.owner ? ` · owner ${view.owner}` : ""}
          {view.projectUrl ? (
            <>
              {" · "}
              <a href={view.projectUrl} target="_blank" rel="noreferrer noopener">
                project
              </a>
            </>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}

export interface PanelProps {
  runtime: FlagsRuntime;
  label: string;
  injectStyles: boolean;
  styleNonce?: string;
  /** `null` hides the reset link. */
  resetParam: string | null;
}

export function FlagsPanel({
  runtime,
  label,
  injectStyles,
  styleNonce,
  resetParam,
}: PanelProps): ReactNode {
  const snapshot = useExtensionSurface(runtime.store, injectStyles, ensureFlagsStyles, styleNonce);
  const [query, setQuery] = useState("");

  const visible = useMemo(
    () => snapshot.flags.filter((view) => matchesQuery(view, query)),
    [snapshot.flags, query],
  );
  const pending = new Set(snapshot.reloadPending);
  const failed = Object.keys(snapshot.adapterErrors);

  return (
    <div
      data-dtb-part="flag-panel"
      data-dtb-writable={snapshot.writable ? "true" : "false"}
      aria-label={label}
    >
      <div data-dtb-part="flag-toolbar" data-dtb-kind="toolbar" data-dtb-bleed="">
        <SearchField
          data-dtb-part="flag-search"
          label="Search flags"
          placeholder={`Search ${snapshot.flags.length} flags`}
          value={query}
          onChange={setQuery}
        />
        <Action
          data-dtb-part="flag-action"
          data-dtb-action="clear-all"
          disabled={
            !snapshot.writable ||
            (snapshot.overriddenCount === 0 && failed.length === 0 && snapshot.bulkError === null)
          }
          onClick={() => runtime.clearAll()}
          title="Drop every local override and go back to what the application resolves on its own"
        >
          Clear all overrides ({snapshot.overriddenCount})
        </Action>
        <CopyButton
          text={() => runtime.recipeText()}
          statusText={{
            failed: "Clipboard unavailable.",
            ok: `Copied — ${snapshot.maskedCount} value${snapshot.maskedCount === 1 ? "" : "s"} masked.`,
            idle: `Credential-shaped keys and values are masked before anything is copied${snapshot.maskedCount > 0 ? ` (${snapshot.maskedCount} here)` : ""}.`,
          }}
          statusProps={{ "data-dtb-part": "flag-note" }}
          data-dtb-part="flag-action"
          data-dtb-action="copy-recipe"
        >
          Copy recipe
        </CopyButton>
      </div>

      {snapshot.readError ? (
        <Banner data-dtb-part="flag-banner" data-dtb-tone="error" severity="bad" role="alert">
          {snapshot.readError}
        </Banner>
      ) : null}

      {failed.length > 0 ? (
        <Banner data-dtb-part="flag-banner" data-dtb-tone="error" severity="bad" role="alert">
          {failed.length} override{failed.length === 1 ? "" : "s"} could not be applied:{" "}
          {failed.join(", ")}. Those rows are marked; your application did not pick them up.
        </Banner>
      ) : null}

      {snapshot.bulkError === null ? null : (
        <Banner
          data-dtb-part="flag-banner"
          data-dtb-tone="error"
          data-dtb-role="bulk-error"
          severity="bad"
          role="alert"
        >
          The override map could not be handed to your application — <code>onOverridesChange</code>{" "}
          threw: {snapshot.bulkError}
        </Banner>
      )}

      {snapshot.notice ? (
        <Banner
          data-dtb-part="flag-banner"
          data-dtb-tone={snapshot.noticeError ? "error" : "info"}
          data-dtb-role="reset-notice"
          role={snapshot.noticeError ? "alert" : "status"}
        >
          {snapshot.notice}
        </Banner>
      ) : null}

      {pending.size > 0 ? (
        <Banner data-dtb-part="flag-banner" data-dtb-tone="warn" severity="warn" role="status">
          {pending.size} override{pending.size === 1 ? " needs" : "s need"} a reload to take effect:{" "}
          {[...pending].join(", ")}.{" "}
          <Action
            data-dtb-part="flag-action"
            data-dtb-action="reload"
            onClick={() => globalThis.location?.reload?.()}
          >
            Reload
          </Action>{" "}
          <Action
            data-dtb-part="flag-action"
            data-dtb-action="acknowledge"
            onClick={() => runtime.acknowledgeReload()}
          >
            Dismiss
          </Action>
        </Banner>
      ) : null}

      {snapshot.writable ? null : (
        <Note data-dtb-part="flag-note" data-dtb-role="read-only-note">
          Read-only: no <code>onOverride</code> or <code>onOverridesChange</code> adapter was
          supplied to <code>flags()</code>, so this panel lists and copies but changes nothing.
        </Note>
      )}

      {snapshot.supplied ? null : (
        <EmptyState data-dtb-part="flag-empty">
          <Note data-dtb-part="flag-note">
            No flags were supplied. This extension owns no flag store and integrates no provider —
            pass what your application resolved:{" "}
            <code>{"flags({ flags: () => myFlags, onOverride: (k, v) => …  })"}</code>.
          </Note>
        </EmptyState>
      )}

      <ul data-dtb-part="flag-list" data-dtb-kind="list" data-dtb-bleed="">
        {visible.map((view) => (
          <Row
            key={view.key}
            view={view}
            writable={snapshot.writable}
            runtime={runtime}
            reloadPending={pending.has(view.key)}
          />
        ))}
      </ul>

      <ResetLink resetParam={resetParam} writable={snapshot.writable} />
    </div>
  );
}

function ResetLink({
  resetParam,
  writable,
}: {
  resetParam: string | null;
  writable: boolean;
}): ReactNode {
  const href = resetUrl(resetParam);
  if (!writable && href === null) return null;
  return (
    <Note
      as="span"
      data-dtb-part="flag-note"
      data-dtb-role={href === null ? "escape-hatch" : "reset-link"}
      data-dtb-bleed=""
    >
      {writable ? "Overrides persist across reloads in this browser. Clear them all above." : null}
      {writable && href !== null ? " " : null}
      {href === null ? null : (
        <>
          Load <code>{href}</code> to drop every stored override.{" "}
          <CopyButton
            text={href}
            statusText={{
              idle: "Copy the reset link.",
              ok: "Copied.",
              failed: "Clipboard unavailable.",
            }}
            statusProps={{ "data-dtb-part": "flag-note" }}
            data-dtb-part="flag-action"
            data-dtb-action="copy-reset-link"
          >
            Copy
          </CopyButton>
        </>
      )}
    </Note>
  );
}
