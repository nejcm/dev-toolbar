import { useEffect, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import type { DevToolbarExtension } from "@nejcm/dev-toolbar";
import { Chip, ensureKitStyles } from "@nejcm/dev-toolbar/kit";
import { devtoolsEventClient } from "@tanstack/devtools-client";
import { TanStackDevtools } from "@tanstack/react-devtools";
import type { TanStackDevtoolsReactPlugin } from "@tanstack/react-devtools";
import { ReactQueryDevtoolsPanel } from "@tanstack/react-query-devtools";
import { queryClient } from "./embedDemo";

/**
 * One chip that opens TanStack's own devtools shell, over the shell's global event bus. Recipe in
 * docs/embedding.md.
 */

/**
 * The shell restores its open state from this record on load and announces nothing, so the chip's
 * first value comes from here too. The key is TanStack's.
 */
const SHELL_STATE_KEY = "tanstack_devtools_state";

function readPersistedOpen(): boolean {
  try {
    const raw = window.localStorage.getItem(SHELL_STATE_KEY);
    if (raw === null) return false;
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { persistOpen?: unknown }).persistOpen === true
    );
  } catch {
    return false;
  }
}

/** Mirrored from the bus, so a collapsed chip can't miss a toggle. */
let shellOpen = typeof window === "undefined" ? false : readPersistedOpen();
const listeners = new Set<() => void>();

devtoolsEventClient.on("trigger-toggled", ({ payload }) => {
  shellOpen = payload.isOpen;
  for (const notify of listeners) notify();
});

function subscribe(notify: () => void): () => void {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

const readOpen = () => shellOpen;
const readServerOpen = () => false;

/** The shell answers on the same event, which updates `shellOpen`. */
export function toggleTanStackShell(open = !shellOpen): void {
  devtoolsEventClient.emit("trigger-toggled", { isOpen: open });
}

/**
 * At module scope: `TanStackDevtools` re-registers its plugins whenever the array identity changes.
 */
const plugins: TanStackDevtoolsReactPlugin[] = [
  {
    id: "tanstack-query",
    name: "TanStack Query",
    render: <ReactQueryDevtoolsPanel client={queryClient} style={{ height: "100%" }} />,
    defaultOpen: true,
  },
];

/**
 * `triggerHidden` removes TanStack's floating button. These settings are persisted after the first
 * run, so a later change here only affects a fresh browser profile.
 */
export function TanStackShell(): ReactNode {
  return (
    <TanStackDevtools config={{ triggerHidden: true, panelLocation: "bottom" }} plugins={plugins} />
  );
}

function ShellChip({ styleNonce }: { styleNonce: string | undefined }): ReactNode {
  const open = useSyncExternalStore(subscribe, readOpen, readServerOpen);
  useEffect(() => {
    ensureKitStyles(undefined, styleNonce);
  }, [styleNonce]);

  return (
    <button
      type="button"
      data-dtb-part="trigger"
      data-testid="tanstack-chip"
      aria-expanded={open}
      title="Open TanStack Devtools"
      onClick={() => toggleTanStackShell()}
    >
      <Chip label="tanstack" value={open ? "open" : "closed"} severity={open ? "ok" : undefined} />
    </button>
  );
}

/** No `panel` slot: the surface it opens is outside the toolbar. */
export const tanstackDevtools: DevToolbarExtension = {
  id: "tanstack",
  label: "TanStack Devtools",
  order: 46,
  priority: 66,
  compact: ({ styleNonce }) => <ShellChip styleNonce={styleNonce} />,
};

export function TanStackShellCard(): ReactNode {
  return (
    <section className="pg-card">
      <h2>Open TanStack's own devtools</h2>
      <p>
        The <code>tanstack</code> chip is a remote control, not a panel. It emits the shell's own{" "}
        <code>trigger-toggled</code> event on <code>@tanstack/devtools-client</code>, and TanStack
        Devtools — mounted beside the toolbar with <code>triggerHidden</code> — opens docked to the
        top of the viewport with every TanStack tool it hosts, here the Query panel. The toolbar
        renders none of that UI. The chip mirrors the shell's state, so closing it from inside or
        with the hotkey flips the chip back to <code>closed</code>.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="pg-button"
          data-testid="tanstack-open"
          onClick={() => toggleTanStackShell(true)}
        >
          Open the shell
        </button>
        <button
          type="button"
          className="pg-button"
          data-testid="tanstack-close"
          onClick={() => toggleTanStackShell(false)}
        >
          Close the shell
        </button>
      </div>
    </section>
  );
}
