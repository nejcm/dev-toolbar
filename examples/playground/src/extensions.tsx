import { useState } from "react";
import type { DevToolbarExtension } from "@nejcm/dev-toolbar";
import { useDevToolbar, useToolbarCommands } from "@nejcm/dev-toolbar";
import { Chip } from "@nejcm/dev-toolbar/kit";
import { metrics } from "@nejcm/dev-toolbar/ext/metrics";
import { environment } from "@nejcm/dev-toolbar/ext/environment";
import { flags, readStoredOverrides } from "@nejcm/dev-toolbar/ext/flags";
import { commandMenu } from "@nejcm/dev-toolbar/ext/command-menu";
import { overlays } from "@nejcm/dev-toolbar/ext/overlays";
import { diagnostics } from "@nejcm/dev-toolbar/ext/diagnostics";
import { themeEditor } from "@nejcm/dev-toolbar/ext/theme-editor";
import { agentBridge } from "@nejcm/dev-toolbar/ext/agent";
import { a11y } from "@nejcm/dev-toolbar/ext/a11y";
import type { DesignTokenDefinition } from "@nejcm/dev-toolbar/ext/theme-editor";
import type { FlagReading, FlagValue } from "@nejcm/dev-toolbar/ext/flags";
import { createReactProfilerCollector } from "./collectors/reactProfiler";
import { createWebVitalsCollector } from "./collectors/webVitals";
import {
  A11Y_ICON,
  AGENT_ICON,
  DIAGNOSTICS_ICON,
  ENVIRONMENT_ICON,
  FLAGS_ICON,
  METRIC_ICONS,
  OVERLAYS_ICON,
  PROMOTED_FLAG_ICON,
  THEME_ICON,
} from "./barIcons";
import { kitDemo } from "./kitDemo";
import { tanstackQuery } from "./embedDemo";
import { tanstackDevtools } from "./tanstackDemo";

/** Not a first-party extension: the worked example docs/kit.md points at. */
const runtimeKitDemo = kitDemo({ order: 40, priority: 60, pollMs: 1000 });

/**
 * The factory `preset` the header toggle uses. Every extension gets its icon in every mode, so the
 * viewer's Settings menu can switch any of them; the icon alone changes nothing.
 */
export type BarPresentationMode = "default" | "icon-value" | "icon";

/** In cycle order. */
export const BAR_PRESENTATION_MODES: readonly BarPresentationMode[] = [
  "default",
  "icon-value",
  "icon",
];

const presetFor = (mode: BarPresentationMode) => (mode === "default" ? {} : { preset: mode });

/**
 * `priority` varies so that narrowing the window collapses extensions into `⋮` in a visible order.
 * `agent` (-1) goes first: it is a transport, so nothing is lost with its chip.
 */

/**
 * The kit owns what is inside the trigger; the extension owns the `<button>` and its
 * `data-dtb-part`.
 */
function placeholderChip(label: string, value: string) {
  return (
    <Chip
      label={label}
      labelProps={{ "data-dtb-kind": "label" }}
      value={value}
      severity="unknown"
    />
  );
}

function PlaceholderReadout({ label, value }: { label: string; value: string }) {
  return (
    <span data-dtb-part="trigger" title={`${label} — playground placeholder`}>
      {placeholderChip(label, value)}
    </span>
  );
}

function Definition({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 6, maxWidth: 640 }}>{children}</div>
  );
}

/**
 * Carries four things that must never reach the screen or clipboard as typed: an email, a token in
 * a query string, `extra.authToken`, and a nested `refreshToken`.
 */
export const playgroundContext = {
  impersonating: false,
  syncStatus: "connected",
  supply: true,
};

const runtimeEnvironment = environment({
  order: 0,
  priority: 90,
  presentation: { icon: ENVIRONMENT_ICON },
  pollMs: 500,
  context: () =>
    playgroundContext.supply
      ? {
          environment: "staging",
          release: "web-2026.08.28.4",
          commit: "a84c7e1",
          branch: "feat/shell-architecture",
          deployment: "dpl_9f2c1",
          region: "ap-southeast-1",
          apiEndpoint: "https://api.example.com/v2?access_token=super-secret",
          builtAt: "2026-08-28T10:04:00.000Z",
          userId: "nejc.mursic@example.com",
          workspaceId: "ws_456",
          internal: true,
          impersonating: playgroundContext.impersonating
            ? { actor: "staff_1", subject: "usr_123" }
            : false,
          roles: ["admin", "support"],
          syncStatus: playgroundContext.syncStatus,
          // Only a redactor that walks the object finds this one.
          extra: {
            authToken: "abcdef123456",
            bundler: "vite",
            identity: {
              email: "nejc.mursic@example.com",
              refreshToken: "rt-nested-secret",
            },
          },
        }
      : {},
});

const commands: DevToolbarExtension = {
  id: "cmds",
  label: "Commands",
  order: 5,
  priority: 85,
  compact: ({ isPanelOpen, togglePanel }) => (
    // Not the kit's `Action`: that is a panel control.
    <button
      type="button"
      data-dtb-part="trigger"
      aria-expanded={isPanelOpen}
      onClick={togglePanel}
      title="cmds — playground placeholder"
    >
      {placeholderChip("cmds", "aggregated")}
    </button>
  ),
  panel: () => <CommandsPanel />,
};

function CommandsPanel() {
  const commandList = useToolbarCommands();
  const { getCommands } = useDevToolbar();
  const [live, setLive] = useState<number | null>(null);
  return (
    <Definition>
      <strong>Commands core has aggregated ({commandList.length})</strong>
      <p style={{ margin: 0, color: "var(--dtb-muted)" }}>
        Core aggregates every extension's commands and renders no palette —{" "}
        <code>⌘K</code> is <code>/ext/command-menu</code>, an ordinary
        extension. This list is the declarative snapshot, recomputed when the
        extension list changes. <code>getCommands()</code> re-enumerates now,
        which is how the palette sees a flag that was added after mount.
      </p>
      <button
        type="button"
        data-dtb-part="trigger"
        onClick={() => setLive(getCommands().length)}
      >
        Re-enumerate{live === null ? "" : ` — ${live} right now`}
      </button>
      <p style={{ margin: 0, color: "var(--dtb-muted)" }}>
        A command that declares <code>input</code> (contract v2) needs a form
        this panel does not have, so it is listed and disabled rather than
        offered — pressing it with no input is a guaranteed throw, and{" "}
        <code>void command.run()</code> would swallow that into an unhandled
        rejection. <code>/ext/command-menu</code> skips these for the same
        reason; <code>/ext/agent</code> is the one that can supply input.
      </p>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {commandList.map((command) => (
          <li key={command.id}>
            <button
              type="button"
              data-dtb-part="trigger"
              disabled={command.input !== undefined}
              title={
                command.input === undefined
                  ? command.description
                  : `Takes input (${Object.keys(command.input.fields).join(", ")}) — run it through /ext/agent`
              }
              onClick={() => {
                // Inside the `try`, so a synchronous throw and a rejection land in the same place.
                try {
                  Promise.resolve(command.run()).catch((error: unknown) => {
                    console.error(`[playground] ${command.id} rejected`, error);
                  });
                } catch (error) {
                  console.error(`[playground] ${command.id} threw`, error);
                }
              }}
            >
              {command.label}
              {command.input === undefined ? "" : " (needs input)"}
            </button>
          </li>
        ))}
      </ul>
    </Definition>
  );
}

/** Stands in for a real provider: the app reads `overrides ?? base`, and the panel shows both. */
const flagBase: Record<string, FlagValue> = {
  "ui-facelift": false,
  "new-header": true,
  "checkout.copy": "classic",
  "search.rank": 2,
  "billing.tier": "standard",
  // Credential-shaped key on purpose: must never render or copy as typed.
  "checkout.apiToken": "tok-live-abcdef123456",
};

/** Read before first paint, so the app doesn't flash un-overridden values. */
const flagOverrides: Record<string, FlagValue> = readStoredOverrides({
  instanceId: "playground",
});

const flagListeners = new Set<() => void>();

export const playgroundFlags = {
  read: (key: string): FlagValue =>
    Object.prototype.hasOwnProperty.call(flagOverrides, key)
      ? (flagOverrides[key] as FlagValue)
      : (flagBase[key] as FlagValue),
  base: (key: string): FlagValue => flagBase[key] as FlagValue,
  keys: () => Object.keys(flagBase),
  overridden: (key: string) =>
    Object.prototype.hasOwnProperty.call(flagOverrides, key),
  subscribe(listener: () => void) {
    flagListeners.add(listener);
    return () => flagListeners.delete(listener);
  },
  /** So you can watch a server change under an override. */
  flipBase(key: string) {
    flagBase[key] = !(flagBase[key] === true);
    flagListeners.forEach((listener) => listener());
  },
  /** Its toggle command shows up in the palette without a reload. */
  addFlag(key: string) {
    if (Object.prototype.hasOwnProperty.call(flagBase, key)) return;
    flagBase[key] = false;
    CATALOGUE.push({
      key,
      label: `Runtime flag: ${key}`,
      description: "Added after mount, from the page.",
      type: "boolean",
      defaultValue: false,
    });
    flagListeners.forEach((listener) => listener());
  },
  /** Makes the adapter throw on demand. */
  breakAdapter: false,
  /** The same for the whole-map mirror, which drives the panel's `bulkError` banner. */
  breakMirror: false,
  /** Kept, never applied. */
  mirrored: {} as Readonly<Record<string, FlagValue>>,
};

const CATALOGUE: Omit<FlagReading, "value">[] = [
  {
    key: "ui-facelift",
    label: "UI Facelift 2026",
    description: "The 2026 shell redesign, behind a migration flag.",
    owner: "design-systems",
    type: "boolean",
    defaultValue: false,
    projectUrl: "https://example.com/projects/facelift",
  },
  {
    key: "new-header",
    label: "New header",
    owner: "growth",
    type: "boolean",
    defaultValue: false,
    expiresAt: "2026-01-01",
  },
  {
    key: "checkout.copy",
    label: "Checkout copy",
    type: "variant",
    variants: ["classic", "urgent", "friendly"],
    defaultValue: "classic",
  },
  {
    key: "search.rank",
    label: "Search ranking version",
    type: "number",
    defaultValue: 1,
    reloadBehavior: "full-reload", // read once at boot
  },
  { key: "billing.tier", label: "Billing tier", type: "string", defaultValue: "standard" },
  { key: "checkout.apiToken", label: "Checkout API token", type: "string" },
];

const buildFlags = (mode: BarPresentationMode) =>
  flags({
  order: 10,
  priority: 80,
  pollMs: 400,
  flags: () =>
    CATALOGUE.map((definition) => ({
      ...definition,
      value: flagBase[definition.key],
      source: "server-rule" as const,
    })),
  onOverride: (key, value) => {
    if (playgroundFlags.breakAdapter) {
      throw new Error("playground: the flag provider is offline");
    }
    if (value === undefined) delete flagOverrides[key];
    else flagOverrides[key] = value;
    flagListeners.forEach((listener) => listener());
  },
  // Records only, so `flag-break-adapter` keeps meaning "accepted but not applied".
  onOverridesChange: (overrides) => {
    if (playgroundFlags.breakMirror) {
      throw new Error("playground: the override mirror is offline");
    }
    playgroundFlags.mirrored = overrides;
  },
  promoted: {
    flagKey: "ui-facelift",
    label: "UI Facelift 2026",
    icon: "\u25c8",
    presentation: { ...presetFor(mode), icon: PROMOTED_FLAG_ICON },
  },
  presentation: { ...presetFor(mode), icon: FLAGS_ICON },
});

const hydration: DevToolbarExtension = {
  id: "hydr",
  label: "Hydration",
  order: 50,
  priority: 20,
  compact: () => <PlaceholderReadout label="hydr" value="NA" />,
};

/** Shadow DOM regression test: classes come from the Tailwind Play CDN in `document.head`, which only applies because the bar renders in the light DOM. */
const tailwind: DevToolbarExtension = {
  id: "tw",
  label: "Tailwind",
  order: 60,
  priority: 70,
  compact: ({ isPanelOpen, openPanel, closePanel }) => (
    <button
      type="button"
      data-testid="tw-chip"
      onClick={() => (isPanelOpen ? closePanel() : openPanel())}
      className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-indigo-500 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-sm ring-1 ring-inset ring-white/20 transition hover:from-sky-400 hover:to-indigo-400"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-white/90" />
      tailwind
    </button>
  ),
  panel: () => (
    <div className="max-w-xl space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-slate-800">
      <h3 className="text-sm font-semibold tracking-tight">
        Tailwind renders inside the bar
      </h3>
      <p className="text-xs leading-relaxed text-slate-600">
        Utility classes resolve from the document stylesheet. This is exactly
        what a Shadow DOM boundary would break, which is why the shell is light
        DOM with its own <code className="font-mono">@layer</code>.
      </p>
      <div className="flex gap-2">
        <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">
          ok
        </span>
        <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">
          warn
        </span>
        <span className="rounded bg-rose-100 px-2 py-0.5 text-xs text-rose-800">
          error
        </span>
      </div>
    </div>
  ),
};

const broken: DevToolbarExtension = {
  id: "boom",
  label: "Boom",
  order: 70,
  priority: 5,
  compact: () => {
    throw new Error("playground: this extension is deliberately broken");
  },
  panel: () => {
    throw new Error("playground: and its panel throws too");
  },
};

const user: DevToolbarExtension = {
  id: "user",
  label: "User",
  align: "end",
  order: 0,
  priority: 100,
  compact: () => <PlaceholderReadout label="user" value="internal" />,
};

/**
 * Contributes no commands of its own, and its `overlay` slot keeps `⌘K` working when the chip
 * collapses.
 */
const runtimeCommandMenu = commandMenu();

const buildOverlays = (mode: BarPresentationMode) =>
  overlays({
    order: 20,
    priority: 55,
    grid: { columns: 12, gutter: 24, maxWidth: 1100, baseline: 8 },
    // The one chip with its icon at rest, so the feature is visible without finding the toggle.
    presentation: {
      preset: mode === "icon" ? "icon" : ("icon-value" as const),
      icon: OVERLAYS_ICON,
    },
  });

/**
 * `app` and `source` carry credentials three ways: a matched key, a matched value under an innocent
 * key, and a nested token. None may leak.
 */
const runtimeDiagnostics = diagnostics({
  order: 5,
  priority: 10,
  presentation: { icon: DIAGNOSTICS_ICON },
  app: () => ({
    release: "web-2026.08.28.4",
    commit: "a84c7e1",
    environment: "staging",
    sessionToken: "sess-playground-secret",
    note: "Bearer playground-bearer-secret",
    workspaceId: "ws_456",
  }),
  sources: [
    {
      id: "router",
      label: "Router",
      read: () => ({
        route: "/playground",
        billing: { identity: { refreshToken: "rt-playground-secret" } },
      }),
    },
    {
      id: "broken-source",
      label: "A source that cannot be read",
      read: () => {
        throw new Error("playground: this source is deliberately broken");
      },
    },
  ],
});

/**
 * Every name is declared and consumed in `playground.css`. Four exercise a rule: `--dtb-accent` is
 * refused, `--pg-session-panel-bg` stays readable because it is a colour, `--pg-font-license-token`
 * is masked, and `--pg-font-scale` refuses a non-number.
 */
const PLAYGROUND_TOKENS: DesignTokenDefinition[] = [
  {
    name: "--pg-brand",
    label: "Brand",
    group: "Colour",
    type: "color",
    defaultValue: "#5e6ad2",
    description: "Light-mode links, tile gradients, button focus.",
  },
  {
    name: "--pg-brand-contrast",
    label: "Brand contrast",
    group: "Colour",
    type: "color",
    defaultValue: "#ffffff",
  },
  { name: "--pg-bg", label: "Page background", group: "Colour", type: "color" },
  { name: "--pg-card", label: "Card surface", group: "Colour", type: "color" },
  { name: "--pg-fg", label: "Text", group: "Colour", type: "color" },
  { name: "--pg-muted", label: "Muted text", group: "Colour", type: "color" },
  { name: "--pg-border", label: "Border", group: "Colour", type: "color" },
  {
    name: "--pg-tile-accent",
    label: "Tile accent",
    group: "Colour",
    type: "color",
  },
  {
    name: "--pg-session-panel-bg",
    label: "Session panel",
    group: "Colour",
    type: "color",
    description:
      "Key-matched by redact() and left readable anyway — a colour cannot carry a credential.",
  },
  {
    name: "--pg-radius",
    label: "Corner radius",
    group: "Shape",
    type: "length",
    defaultValue: "10px",
  },
  {
    name: "--pg-space",
    label: "Card spacing",
    group: "Shape",
    type: "length",
    defaultValue: "16px",
  },
  {
    name: "--pg-font-scale",
    label: "Type scale",
    group: "Type",
    type: "number",
    defaultValue: "1",
    description: "Multiplies the body font size. Try 1.15; try `big`.",
  },
  {
    name: "--pg-font-license-token",
    label: "Font licence",
    group: "Type",
    type: "string",
    description: "A string token whose name is credential-shaped. Masked.",
  },
  {
    name: "--dtb-accent",
    label: "Toolbar accent (refused)",
    group: "Refused",
    type: "color",
    description:
      "The toolbar's own token. Never written — restyle the bar from your own stylesheet instead.",
  },
];

const runtimeThemeEditor = themeEditor({
  order: 15,
  priority: 45,
  presentation: { icon: THEME_ICON },
  tokens: PLAYGROUND_TOKENS,
  createdBy: "playground",
  // The whole app, or just the demo card.
  surfaces: [
    { id: "root", label: "Whole application (:root)", selector: ":root" },
    { id: "demo", label: "Just the demo card", selector: ".pg-theme-demo" },
  ],
  // Presets are plain recipes, the shape Import accepts.
  presets: [
    {
      schemaVersion: 1,
      name: "Warm",
      mode: "light",
      surface: "root",
      overrides: {
        "--pg-brand": "#d9480f",
        "--pg-tile-accent": "#ffe8cc",
        "--pg-radius": "14px",
      },
      createdAt: "2026-08-28T10:04:00.000Z",
    },
    {
      schemaVersion: 1,
      name: "Sharp",
      mode: "light",
      surface: "root",
      overrides: { "--pg-radius": "0px", "--pg-space": "10px" },
      createdAt: "2026-08-28T10:04:00.000Z",
    },
  ],
  mode: {
    // An unset attribute means "follow the system".
    read: () => {
      const chosen = document.documentElement.dataset["pgMode"];
      if (chosen === "dark" || chosen === "light") return chosen;
      return window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    },
    set: (next) => {
      document.documentElement.dataset["pgMode"] = next;
    },
  },
});

/**
 * `region` is off because the demo cards are deliberately unlandmarked. `/?a11y-load-on=scan`
 * selects the deferred import, so the browser suite can watch the network for the peer's chunk.
 */
const buildA11y = (mode: BarPresentationMode) =>
  a11y({
    order: 18,
    priority: 25,
    rules: { region: { enabled: false } },
    ...(new URLSearchParams(location.search).get("a11y-load-on") === "scan"
      ? { loadOn: "scan" as const }
      : {}),
    presentation: { ...presetFor(mode), icon: A11Y_ICON },
  });

export const reactProfiler = createReactProfilerCollector();

/** Shared by every mode's `metrics()`: only one is ever mounted. */
const webVitals = createWebVitalsCollector();

const buildMetrics = (mode: BarPresentationMode) =>
  metrics({
    collectors: [reactProfiler.collector, webVitals],
    order: 30,
    priority: 35,
    network: { slowMs: 400 },
    jank: { windowMs: 5000 },
    // A metric with no entry falls back to its short label.
    presentation: { ...presetFor(mode), icon: (metric) => METRIC_ICONS[metric.id] },
  });

/**
 * `allowRun: true` because the playground exists to be driven. `runCommand` is arbitrary effect for
 * any script on the page, so it is off by default.
 */
const buildAgent = (mode: BarPresentationMode) =>
  agentBridge({
    instanceId: "playground",
    allowRun: true,
    // Dev only: a production build has no middleware to answer it.
    ...(import.meta.env.DEV ? { report: { url: "/__dev-toolbar/state" } } : {}),
    // No `preset`: this chip has no value, so both modes just supply the icon.
    ...(mode === "default" ? {} : { presentation: { icon: AGENT_ICON } }),
  });

const ROSTERS = new Map<BarPresentationMode, DevToolbarExtension[]>();

export function playgroundExtensionsFor(mode: BarPresentationMode): DevToolbarExtension[] {
  const cached = ROSTERS.get(mode);
  if (cached) return cached;
  const built: DevToolbarExtension[] = [
    buildAgent(mode),
    runtimeCommandMenu,
    runtimeDiagnostics,
    runtimeEnvironment,
    commands,
    buildFlags(mode),
    buildOverlays(mode),
    buildA11y(mode),
    runtimeThemeEditor,
    buildMetrics(mode),
    runtimeKitDemo,
    tanstackQuery,
    tanstackDevtools,
    hydration,
    tailwind,
    broken,
    user,
  ];
  ROSTERS.set(mode, built);
  return built;
}

export const playgroundExtensions: DevToolbarExtension[] = playgroundExtensionsFor("default");
