/**
 * Hiding the bar does not revert the edits, unlike `/ext/overlays`: an override is a state the
 * developer chose.
 */
import { createDerivedStore, describeError, redact, redactUrl } from "../../runtime";
import {
  createPoller,
  parseRecord,
  readPreference,
  readPreferenceIfReadable,
  readStoredRecord,
  resetRequested,
  stripResetParam,
  writePreference,
} from "@nejcm/dev-toolbar/kit";
import type { Preference } from "@nejcm/dev-toolbar/kit";
import type { RedactOptions, ThrottledStore } from "../../runtime";
import type { ExtensionRuntimeApi, ToolbarStorage } from "../../core/contract";
import {
  DEFAULT_SURFACE,
  MASK_SENTINEL,
  checkStoredEntry,
  checkTokenName,
  checkTokenValue,
  humanise,
  inferType,
  isPrintableSelector,
  parseRecipe,
} from "./types";
import type {
  DesignTokenDefinition,
  ThemeRecipe,
  ThemeSnapshot,
  ThemeSurface,
  TokenType,
  TokenView,
  TokensInput,
  ValueRefusal,
} from "./types";

export const OVERRIDES_KEY = "overrides";
export const SURFACE_KEY = "surface";
export const PREVIEW_KEY = "preview";

/** The empty map is the fallback, so clearing the last edit removes the key. */
const OVERRIDES_PREFERENCE: Preference<string> = {
  key: OVERRIDES_KEY,
  encoding: "string",
  fallback: "{}",
  isValue: (value): value is string => typeof value === "string",
};

/** `"0"` is the only value that turns preview off; anything else reads as on. */
const PREVIEW_PREFERENCE: Preference<"0" | "1"> = {
  key: PREVIEW_KEY,
  encoding: "string",
  fallback: "1",
  isValue: (value): value is "0" | "1" => value === "0" || value === "1",
};

/** Query parameter carrying a shared recipe, or the word `reset`. */
export const DEFAULT_THEME_PARAM = "dtb-theme";

export type ThemeMode = "light" | "dark";

export interface ThemeModeAdapter {
  /** Your application's current colour mode. A throw is survivable. */
  read(): ThemeMode;
  /** Omit and the panel reports the mode without offering to change it. */
  set?(next: ThemeMode): void;
}

export interface ThemeEditorRuntimeOptions {
  /**
   * The design tokens your application publishes. A function is re-read every `pollMs`. Names must
   * be custom properties, and not the toolbar's own (`RESERVED_PREFIXES`).
   */
  tokens?: TokensInput;
  /**
   * Called with every edit, alongside the write to the surface, so you can mirror it into your own
   * theme provider. `undefined` means the token has no local edit any more.
   */
  onApply?(name: string, value: string | undefined): void;
  /** Surfaces the edits may be applied to. Default: `:root` only. */
  surfaces?: readonly ThemeSurface[];
  /** Named recipes a consumer computed. §3H's "presets". */
  presets?: readonly ThemeRecipe[] | (() => readonly ThemeRecipe[]);
  /** The application's colour mode. Read-only unless `set` is supplied. */
  mode?: ThemeModeAdapter;
  /** Re-read a function `tokens` this often, in ms. Default `1000`. */
  pollMs?: number;
  /** Merged into every `redact()` call. */
  redactOptions?: RedactOptions;
  /** Query parameter carrying a shared recipe. Default `"dtb-theme"`. `null` disables. */
  themeParam?: string | null;
  /**
   * Persist edits through `api.storage`. Default `true`.
   *
   * `false` resets the map on every `start()`.
   */
  persist?: boolean;
  /** Clock, injectable for tests. Default `Date.now`. */
  now?: () => number;
  /** Document to write to. Default the ambient one. Injectable for tests. */
  document?: Document;
  /** Author recorded in an exported recipe. */
  createdBy?: string;
}

export interface ThemeEditorRuntime {
  readonly store: ThrottledStore<ThemeSnapshot>;
  /**
   * `null` until `start(api)` runs.
   *
   * @deprecated Use `readPreference`/`writePreference` from `@nejcm/dev-toolbar/kit` with
   * `api.storage`. Removed in the next major.
   */
  storage(): ToolbarStorage | null;
  start(api: ExtensionRuntimeApi): () => void;
  refresh(): void;
  /** The current edit map. A copy. */
  overrides(): Record<string, string>;
  /** Sets one token's value. Returns `null` on success, or why it was refused. */
  setOverride(name: string, value: string): ValueRefusal | null;
  clearOverride(name: string): void;
  /** Removes every edit and restores the surface exactly. */
  resetAll(): void;
  /** `false` holds the edits back without discarding them, for a before/after. */
  setPreview(on: boolean): void;
  togglePreview(): void;
  selectSurface(id: string): void;
  setMode(next: ThemeMode): void;
  /** Applies a recipe, keeping only tokens the current catalogue declares. */
  importRecipe(raw: string): { applied: number; dropped: number; error: string | null };
  applyPreset(name: string): boolean;
  presets(): readonly ThemeRecipe[];
  /** The export formats, all redacted. */
  cssText(): string;
  recipeText(): string;
  figmaText(): string;
  /** `null` when there is no `location` to build one from. */
  shareLink(): string | null;
  diagnostics(): unknown;
}

/**
 * A throw yields the default: this runs inside `themeEditor()`, before core mounts. Read once, so a
 * changing getter can't make the panel disagree with itself.
 */
function readRedactionProperty<T, K extends keyof T>(
  options: T | undefined,
  key: K,
): T[K] | undefined {
  try {
    return options?.[key];
  } catch (error) {
    console.error(
      `[dev-toolbar/ext/theme-editor] the supplied ${String(key)} getter threw. Using the default.`,
      error,
    );
    return undefined;
  }
}

const nowIso = (at: number): string => {
  // A patched `Date` must not throw out of a click handler.
  try {
    return new Date(at).toISOString();
  } catch {
    return "unknown";
  }
};

const emptyMap = (): Record<string, string> => Object.create(null) as Record<string, string>;

const cloneMap = (source: Record<string, string>): Record<string, string> =>
  Object.assign(emptyMap(), source);

/** Own data property, by definition rather than assignment (avoids `__proto__` hazards). */
function define(target: Record<string, string>, key: string, value: string): void {
  defineAny(target as Record<string, unknown>, key, value);
}

/** The same, for a payload whose values are not all strings. */
function defineAny(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** The escape hatch for an edit that hides the panel you'd use to remove it. */
export function themeParamValue(param: string | null): string | null {
  if (param === null) return null;
  try {
    if (typeof location === "undefined" || typeof location.search !== "string") {
      return null;
    }
    return new URLSearchParams(location.search).get(param);
  } catch {
    return null;
  }
}

export { resetRequested };

/** Parses a persisted edit map, dropping anything that is not a string. */
export function parseOverrides(raw: string | null): Record<string, string> {
  return parseRecord(raw, (value): value is string => typeof value === "string");
}

/**
 * Reads the persisted edit map without mounting anything, so your first paint can agree with the
 * panel. Returns `{}` while `?dtb-theme=reset` is in the URL.
 */
export function readStoredThemeOverrides(
  options: {
    instanceId?: string;
    id?: string;
    storage?: ToolbarStorage;
    themeParam?: string | null;
    /**
     * The same catalogue you pass to `themeEditor()`. Omit it and every entry is checked as a
     * `"string"`, the loosest type.
     */
    tokens?: TokensInput;
    /** `redactOptions.mask`, when you changed it. Default `"[redacted]"`. */
    mask?: string;
  } = {},
): Record<string, string> {
  const {
    instanceId = "default",
    id = "theme-editor",
    storage,
    themeParam = DEFAULT_THEME_PARAM,
    tokens,
  } = options;
  const mask = readRedactionProperty(options, "mask") ?? MASK_SENTINEL;
  try {
    const declared = declaredTypesOf(tokens);
    // The same policy `start()` applies.
    const accepted = readStoredRecord(
      { instanceId, extensionId: id, key: OVERRIDES_KEY, storage, resetParam: themeParam },
      (value, name): value is string =>
        typeof value === "string" &&
        checkStoredEntry(name, value, { type: declared.get(name), mask }) === null,
    );
    const output: Record<string, string> = {};
    for (const [name, value] of Object.entries(accepted)) define(output, name, value.trim());
    return output;
  } catch {
    return {};
  }
}

/** A throwing `tokens` getter degrades to the type-independent half of the check. */
function declaredTypesOf(tokens: TokensInput | undefined): Map<string, TokenType> {
  const declared = new Map<string, TokenType>();
  if (tokens === undefined) return declared;
  try {
    const list = typeof tokens === "function" ? tokens() : tokens;
    if (!Array.isArray(list)) return declared;
    for (const definition of list as readonly DesignTokenDefinition[]) {
      if (typeof definition?.name !== "string" || declared.has(definition.name)) continue;
      declared.set(definition.name, inferType(definition));
    }
  } catch {}
  return declared;
}

interface PriorDeclaration {
  value: string;
  priority: string;
}

/**
 * Owns the inline custom properties written to one element, and what each said before. Not module
 * state: two bundled copies share only the element.
 *
 * Accepted limit: when two holders edit the same token, tearing down the first leaves its value
 * live.
 */
class SurfaceHold {
  readonly element: HTMLElement;
  /** `style=""` isn't ours to remove when it was there before: `[style]` is a legal selector. */
  private readonly hadStyleAttribute: boolean;
  private readonly prior = new Map<string, PriorDeclaration>();

  constructor(element: HTMLElement) {
    this.element = element;
    this.hadStyleAttribute = element.hasAttribute("style");
  }

  write(name: string, value: string): void {
    if (!this.prior.has(name)) {
      this.prior.set(name, {
        value: this.element.style.getPropertyValue(name),
        priority: this.element.style.getPropertyPriority(name),
      });
    }
    this.element.style.setProperty(name, value);
  }

  release(name: string): void {
    const prior = this.prior.get(name);
    if (prior === undefined) return;
    this.prior.delete(name);
    if (prior.value === "") this.element.style.removeProperty(name);
    else this.element.style.setProperty(name, prior.value, prior.priority);
    this.tidy();
  }

  releaseAll(): void {
    // Copied: `release` deletes from the map being iterated.
    for (const name of Array.from(this.prior.keys())) this.release(name);
    this.tidy();
  }

  get size(): number {
    return this.prior.size;
  }

  /** `removeProperty` leaves `style=""` behind. */
  private tidy(): void {
    if (this.hadStyleAttribute) return;
    if (this.element.style.length > 0) return;
    this.element.removeAttribute("style");
  }
}

export function createThemeEditorRuntime(
  options: ThemeEditorRuntimeOptions = {},
): ThemeEditorRuntime {
  const {
    tokens,
    onApply,
    surfaces: surfaceOption,
    presets: presetOption,
    mode,
    pollMs = 1000,
    themeParam = DEFAULT_THEME_PARAM,
    persist = true,
    now = Date.now,
    document: injectedDocument,
    createdBy,
  } = options;

  const surfaces: readonly ThemeSurface[] =
    surfaceOption && surfaceOption.length > 0 ? surfaceOption : [DEFAULT_SURFACE];

  const copySurface = (candidate: ThemeSurface): ThemeSurface => ({
    id: candidate.id,
    ...(candidate.label === undefined ? {} : { label: candidate.label }),
    selector: candidate.selector,
  });

  const suppliedRedactOptions = readRedactionProperty(options, "redactOptions");
  const redactOptions: RedactOptions = {
    mask: readRedactionProperty(suppliedRedactOptions, "mask") ?? MASK_SENTINEL,
    keys: readRedactionProperty(suppliedRedactOptions, "keys"),
    extraKeys: readRedactionProperty(suppliedRedactOptions, "extraKeys"),
    allowKeys: readRedactionProperty(suppliedRedactOptions, "allowKeys"),
    maxDepth: readRedactionProperty(suppliedRedactOptions, "maxDepth"),
    maxArrayLength: readRedactionProperty(suppliedRedactOptions, "maxArrayLength"),
    maxNodes: readRedactionProperty(suppliedRedactOptions, "maxNodes"),
    values: readRedactionProperty(suppliedRedactOptions, "values"),
  };
  const maskText = redactOptions.mask ?? MASK_SENTINEL;

  let storage: ToolbarStorage | null = null;
  let overrides = emptyMap();
  let surface: ThemeSurface = surfaces[0] as ThemeSurface;
  let preview = true;
  let hold: SurfaceHold | null = null;
  let notice: string | null = null;
  let noticeError = false;
  let resetHonoured = false;
  const setNotice = (text: string | null, error = false) => {
    notice = text;
    noticeError = error;
  };
  let readError: string | null = null;
  /** Per token, not one slot — one failure must not hide another's. */
  const applyErrors = new Map<string, string>();
  /** Captured while the token is not overridden: afterwards the computed value is the override. */
  const capturedBase = new Map<string, string | null>();

  const doc = (): Document | null =>
    injectedDocument ?? (typeof document === "undefined" ? null : document);

  const readTokens = (): readonly DesignTokenDefinition[] => {
    try {
      const value = typeof tokens === "function" ? tokens() : tokens;
      if (value === undefined || value === null) return [];
      if (!Array.isArray(value)) return [];
      readError = null;
      return value as readonly DesignTokenDefinition[];
    } catch (error) {
      readError = "The token list could not be read — it threw. See the console.";
      console.error(
        "[dev-toolbar/ext/theme-editor] the supplied tokens getter threw. " +
          "Showing an empty list.",
        error,
      );
      return [];
    }
  };

  const readPresets = (): readonly ThemeRecipe[] => {
    try {
      const value = typeof presetOption === "function" ? presetOption() : presetOption;
      return Array.isArray(value) ? (value as readonly ThemeRecipe[]) : [];
    } catch (error) {
      console.error("[dev-toolbar/ext/theme-editor] the supplied presets getter threw.", error);
      return [];
    }
  };

  const readMode = (): ThemeMode | null => {
    if (mode === undefined) return null;
    try {
      return mode.read() === "dark" ? "dark" : "light";
    } catch (error) {
      console.error("[dev-toolbar/ext/theme-editor] the mode adapter's read() threw.", error);
      return null;
    }
  };

  const resolveElement = (): HTMLElement | null => {
    const target = doc();
    if (target === null) return null;
    try {
      const found =
        surface.selector === ":root"
          ? target.documentElement
          : target.querySelector<HTMLElement>(surface.selector);
      if (found === null) return null;
      // A second guard, after the name check.
      if (typeof found.closest === "function" && found.closest("[data-dev-toolbar]") !== null) {
        return null;
      }
      return found;
    } catch {
      // An invalid selector throws from `querySelector`.
      return null;
    }
  };

  const currentHold = (): SurfaceHold | null => {
    const element = resolveElement();
    if (element === null) return null;
    if (hold !== null && hold.element === element) return hold;
    // Release the old hold, or its edits strand on a detached node.
    if (hold !== null) hold.releaseAll();
    hold = new SurfaceHold(element);
    return hold;
  };

  /**
   * Migration re-applies every edit through `writeOne`, which reconciles again. Against a resolver
   * that never returns the same element, that would be exponential.
   */
  let migrating = false;

  /** False before `start()` and after teardown, when writing to the page must stop. */
  let active = false;

  /**
   * Keeps the edits on whatever element the selector resolves to now. Not called from
   * `buildSnapshot()`: an export must not repaint the page.
   *
   * Compares identity, not `isConnected`: an SPA can swap in a new element while the old one is
   * still connected.
   */
  const reconcileSurface = (): void => {
    if (migrating || !active) return;
    const element = resolveElement();
    if (hold !== null && hold.element === element) return;
    if (hold !== null) releaseAll();
    // No per-token error: a transient null between renders would mark every row.
    if (element === null || !preview) return;
    capturedBase.clear();
    // All before any write: one edit can change another token's computed value.
    for (const name of Object.keys(overrides)) capturedBase.set(name, computedBase(name));
    migrating = true;
    try {
      hold = new SurfaceHold(element);
      for (const [name, value] of Object.entries(overrides)) writeOne(name, value);
    } finally {
      migrating = false;
    }
  };

  /** A failure is recorded: a row saying "edited" while the app never heard about it is a lie. */
  const notifyConsumer = (name: string, value: string | undefined): void => {
    if (typeof onApply !== "function") return;
    try {
      onApply(name, value);
    } catch (error) {
      // Rendered as a title, so it is redacted first.
      applyErrors.set(
        name,
        `${describeError(error, redactOptions).message} — your application's own onApply did not accept this edit.`,
      );
      console.error(
        `[dev-toolbar/ext/theme-editor] the onApply adapter threw for "${name}".`,
        error,
      );
    }
  };

  /** Whitespace is the only difference CSSOM is allowed to introduce here. */
  const normalise = (text: string): string => text.trim().replace(/\s+/g, " ");

  const writeOne = (name: string, value: string): void => {
    if (!active) return;
    reconcileSurface();
    // Unreachable today, but kept at the boundary that matters.
    if (checkTokenName(name) !== null) return;
    try {
      if (preview) {
        // Captured before the write lands.
        if (!capturedBase.has(name)) capturedBase.set(name, computedBase(name));
        const target = currentHold();
        if (target === null) {
          applyErrors.set(
            name,
            `No element matches the "${surface.id}" surface, so nothing was written to the page.`,
          );
          return;
        }
        target.write(name, value);
        // `setProperty` reports nothing when CSSOM rejects a declaration such as `red !important`.
        // Safe to compare because custom properties round-trip verbatim.
        const applied = target.element.style.getPropertyValue(name);
        if (normalise(applied) !== normalise(value)) {
          applyErrors.set(
            name,
            `The page refused this value — it reads back as ${
              applied.trim() === "" ? "empty" : `"${applied.trim()}"`
            }.`,
          );
          return;
        }
      }
      applyErrors.delete(name);
    } catch (error) {
      applyErrors.set(
        name,
        `${describeError(error, redactOptions).message} — the page did not take this value.`,
      );
      console.error(
        `[dev-toolbar/ext/theme-editor] writing "${name}" to the surface threw.`,
        error,
      );
    }
  };

  const releaseOne = (name: string): void => {
    try {
      hold?.release(name);
    } catch {
      /* the element went away */
    }
  };

  /** The first `writeOne` may already have written them all; rewriting is harmless. */
  const applyAll = (): void => {
    for (const [name, value] of Object.entries(overrides)) writeOne(name, value);
  };

  /** Exact reversal, for reset, surface change, preview off and teardown. */
  const releaseAll = (): void => {
    try {
      hold?.releaseAll();
    } catch {}
    hold = null;
  };

  /**
   * Only a free `string` is also matched on its name: `--session-panel-bg` would otherwise mask on
   * "session".
   */
  const render = (
    name: string,
    type: TokenType,
    value: string | null,
    sensitive: boolean | undefined,
  ): { text: string; masked: boolean } => {
    if (value === null) return { text: "—", masked: false };
    if (sensitive) return { text: maskText, masked: true };
    // `unknown`: odd `redactOptions` can make the walk return a string.
    const after: unknown =
      type === "string"
        ? (redact({ [name]: value }, redactOptions) as Record<string, unknown>)[name]
        : redact(value, redactOptions);
    const text = typeof after === "string" ? after : maskText;
    return { text, masked: text !== value };
  };

  const computedBase = (name: string): string | null => {
    const target = doc();
    const element = resolveElement();
    if (target === null || element === null) return null;
    const view = (target.defaultView ?? null) as Window | null;
    if (view === null || typeof view.getComputedStyle !== "function") {
      return null;
    }
    try {
      const raw = view.getComputedStyle(element).getPropertyValue(name).trim();
      return raw === "" ? null : raw;
    } catch {
      return null;
    }
  };

  const baseFor = (definition: DesignTokenDefinition, overridden: boolean): string | null => {
    if (typeof definition.value === "string") return definition.value;
    // Without a hold nothing of ours is on the page.
    if (overridden && hold !== null) return capturedBase.get(definition.name) ?? null;
    const read = computedBase(definition.name);
    capturedBase.set(definition.name, read);
    return read;
  };

  const buildSnapshot = (
    revision: number,
    surfaceSnapshot: ThemeSurface,
    surfaceSnapshots: readonly ThemeSurface[],
  ): ThemeSnapshot => {
    const definitions = readTokens();
    const views: TokenView[] = [];
    const seen = new Set<string>();
    let maskedCount = 0;
    let refusedCount = 0;

    for (const definition of definitions) {
      const name = definition.name;
      if (typeof name !== "string" || name === "" || seen.has(name)) continue;
      seen.add(name);
      const refusal = checkTokenName(name);
      if (refusal !== null) refusedCount += 1;
      const type = inferType(definition);
      const overridden = refusal === null && Object.prototype.hasOwnProperty.call(overrides, name);
      const override = overridden ? (overrides[name] as string) : undefined;
      const base = baseFor(definition, overridden);
      const defaultValue = definition.defaultValue ?? null;
      const effective = override ?? base;

      const effectiveRender = render(name, type, effective, definition.sensitive);
      const baseRender = render(name, type, base, definition.sensitive);
      const defaultRender = render(name, type, defaultValue, definition.sensitive);
      const masked = effectiveRender.masked || baseRender.masked || defaultRender.masked;
      if (masked) maskedCount += 1;
      const description =
        definition.description === undefined
          ? undefined
          : redact(definition.description, redactOptions);
      // The group is a JSON key in the Figma export, so it is matched by value shape.
      const rawGroup = definition.group ?? "Tokens";
      const group = redact(rawGroup, redactOptions);

      views.push({
        name,
        label: definition.label ?? humanise(name),
        ...(description === undefined ? {} : { description }),
        group,
        type,
        base,
        defaultValue,
        ...(override === undefined ? {} : { override }),
        effective,
        overridden,
        effectiveText: effectiveRender.text,
        baseText: baseRender.text,
        defaultText: defaultRender.text,
        masked,
        metadataMasked:
          (description !== undefined && description !== definition.description) ||
          group !== rawGroup,
        refusal,
        orphaned: false,
        ...(applyErrors.has(name) ? { applyError: applyErrors.get(name) as string } : {}),
      });
    }

    // The catalogue no longer declares these, but they are still written on every mount, so they
    // must stay clearable.
    for (const name of Object.keys(overrides)) {
      if (seen.has(name)) continue;
      const value = overrides[name] as string;
      const refusal = checkTokenName(name);
      // Nothing vouches any more that it was not `sensitive`.
      const rendered = render(name, "string", value, true);
      if (rendered.masked) maskedCount += 1;
      views.push({
        name,
        label: humanise(name),
        group: "No longer declared",
        type: "string",
        base: null,
        defaultValue: null,
        override: value,
        effective: value,
        overridden: true,
        effectiveText: rendered.text,
        baseText: "—",
        defaultText: "—",
        masked: rendered.masked,
        metadataMasked: false,
        refusal,
        orphaned: true,
        ...(applyErrors.has(name) ? { applyError: applyErrors.get(name) as string } : {}),
      });
    }

    const groups: { name: string; tokens: TokenView[] }[] = [];
    for (const view of views) {
      const existing = groups.find((group) => group.name === view.group);
      if (existing) existing.tokens.push(view);
      else groups.push({ name: view.group, tokens: [view] });
    }

    return {
      revision,
      tokens: views,
      groups,
      overriddenCount: views.filter((view) => view.overridden).length,
      maskedCount,
      refusedCount,
      supplied: definitions.length > 0,
      writable: resolveElement() !== null,
      surface: surfaceSnapshot,
      surfaces: surfaceSnapshots,
      preview,
      mode: readMode(),
      modeWritable: typeof mode?.set === "function",
      applyErrors: Object.fromEntries(applyErrors),
      readError,
      notice,
      noticeError,
    };
  };

  /** Nothing may propagate: the first call runs inside the factory, before core mounts. */
  const build = (revision: number): ThemeSnapshot => {
    // The catch must not read a throwing surface getter again.
    let surfaceSnapshot: ThemeSurface | null = null;
    let surfaceSnapshots: readonly ThemeSurface[] | null = null;
    try {
      surfaceSnapshots = surfaces.map(copySurface);
      const selectedIndex = surfaces.indexOf(surface);
      surfaceSnapshot =
        selectedIndex === -1
          ? copySurface(surface)
          : (surfaceSnapshots[selectedIndex] as ThemeSurface);
      return buildSnapshot(revision, surfaceSnapshot, surfaceSnapshots);
    } catch (error) {
      console.error(
        "[dev-toolbar/ext/theme-editor] building the token snapshot threw. " +
          "Showing an empty list; a getter on a token definition is the usual cause.",
        error,
      );
      const fallbackSurface = surfaceSnapshot ?? copySurface(DEFAULT_SURFACE);
      const fallbackSurfaces = surfaceSnapshots ?? [fallbackSurface];
      return {
        revision,
        tokens: [],
        groups: [],
        overriddenCount: 0,
        maskedCount: 0,
        refusedCount: 0,
        supplied: true,
        writable: false,
        surface: fallbackSurface,
        surfaces: fallbackSurfaces,
        preview,
        mode: null,
        modeWritable: false,
        applyErrors: Object.fromEntries(applyErrors),
        readError: "The token list could not be read — it threw. See the console.",
        notice,
        noticeError,
      };
    }
  };

  const store = createDerivedStore<ThemeSnapshot>(build, {
    intervalMs: 250,
    ignorePaths: [["revision"]],
  });

  const publish = () => {
    // First, so the snapshot describes the surface the edits are on.
    reconcileSurface();
    store.rebuild();
    store.flush();
  };

  // `null`, not the first surface's id: an explicit pick of the first must survive a reordering.
  const surfacePreference: Preference<string | null> = {
    key: SURFACE_KEY,
    encoding: "string",
    fallback: null,
    isValue: (value): value is string => surfaces.some((candidate) => candidate.id === value),
  };

  const persistOverrides = () => {
    if (!persist) return;
    writePreference(storage, OVERRIDES_PREFERENCE, JSON.stringify(overrides));
  };

  const persistPreview = (on: boolean) => {
    if (!persist) return;
    writePreference(storage, PREVIEW_PREFERENCE, on ? "1" : "0");
  };

  const persistSurface = (id: string) => {
    if (!persist) return;
    writePreference(storage, surfacePreference, id);
  };

  /**
   * The one check for the Import box, a preset and a shared link: names the catalogue declares, and
   * values the editor would accept.
   */
  const sanitize = (
    incoming: Readonly<Record<string, string>>,
  ): { accepted: Record<string, string>; dropped: number } => {
    const declared = new Map<string, TokenType>();
    for (const definition of readTokens()) {
      if (typeof definition?.name !== "string") continue;
      if (checkTokenName(definition.name) !== null) continue;
      declared.set(definition.name, inferType(definition));
    }
    const accepted = emptyMap();
    let dropped = 0;
    for (const [name, value] of Object.entries(incoming)) {
      const type = declared.get(name);
      if (type === undefined || typeof value !== "string") {
        dropped += 1;
        continue;
      }
      if (value.trim() === maskText || value.includes(MASK_SENTINEL)) {
        dropped += 1;
        continue;
      }
      if (checkTokenValue(type, value) !== null) {
        dropped += 1;
        continue;
      }
      define(accepted, name, value.trim());
    }
    return { accepted, dropped };
  };

  const declaredType = (name: string): TokenType => {
    const definition = readTokens().find((candidate) => candidate?.name === name);
    return definition ? inferType(definition) : "string";
  };

  /**
   * Any script on the origin can write `localStorage`. Unlike `sanitize()`, a name the catalogue
   * lacks is kept as an orphan: it is the developer's own work.
   */
  const vetStored = (
    incoming: Record<string, string>,
  ): { accepted: Record<string, string>; dropped: string[] } => {
    const accepted = emptyMap();
    const dropped: string[] = [];
    for (const [name, value] of Object.entries(incoming)) {
      // Shared with `readStoredThemeOverrides`, so the two can't drift.
      if (checkStoredEntry(name, value, { type: declaredType(name), mask: maskText }) !== null) {
        dropped.push(name);
        continue;
      }
      define(accepted, name, value.trim());
    }
    return { accepted, dropped };
  };

  const adopt = (
    incoming: Readonly<Record<string, string>>,
    source: string,
  ): { applied: number; dropped: number } => {
    const { accepted, dropped } = sanitize(incoming);
    // Replaces, not merges: half of one theme over half of another is a theme nobody designed.
    const replaced = Object.keys(overrides).length;
    releaseAll();
    for (const name of Object.keys(overrides)) notifyConsumer(name, undefined);
    overrides = accepted;
    applyErrors.clear();
    persistOverrides();
    applyAll();
    for (const [name, value] of Object.entries(overrides)) {
      notifyConsumer(name, value);
    }
    const applied = Object.keys(accepted).length;
    setNotice(
      `${[
        `${source}: ${applied} token${applied === 1 ? "" : "s"} applied`,
        dropped === 0
          ? null
          : `${dropped} dropped — this application does not declare them, or the value was refused`,
        replaced === 0 ? null : `${replaced} earlier edit${replaced === 1 ? "" : "s"} replaced`,
      ]
        .filter((clause): clause is string => clause !== null)
        .join(", ")}.`,
    );
    publish();
    return { applied, dropped };
  };

  /** In catalogue order. */
  const exportable = (snapshot: ThemeSnapshot): readonly TokenView[] =>
    snapshot.tokens.filter((view) => view.overridden && view.refusal === null);

  const maskedNote = (count: number): string =>
    count === 0
      ? ""
      : `${count} value${count === 1 ? " was" : "s were"} masked before this left the panel`;

  const cssText = (): string => {
    const snapshot = store.read();
    const rows = exportable(snapshot);
    if (rows.length === 0) {
      return `/* No theme overrides are active. */\n`;
    }
    const masked = rows.filter((view) => view.masked).length;
    // The selector is foreign too. An unprintable one falls back to `:root`.
    const printable = isPrintableSelector(snapshot.surface.selector);
    const idText = isPrintableSelector(snapshot.surface.id)
      ? snapshot.surface.id
      : "(unprintable id)";
    const selector = printable ? snapshot.surface.selector : ":root";
    const header = [
      `/* @nejcm/dev-toolbar theme edit — surface ${idText}${printable ? ` (${selector})` : ""} */`,
      printable
        ? null
        : `/* That surface's selector cannot be printed as CSS, so this block is scoped to :root. */`,
      masked === 0 ? null : `/* ${maskedNote(masked)}. */`,
    ]
      .filter((line): line is string => line !== null)
      .join("\n");
    const body = rows.map((view) => `  ${view.name}: ${view.effectiveText};`).join("\n");
    return `${header}\n${selector} {\n${body}\n}\n`;
  };

  /**
   * For the outputs a machine applies, so masked tokens are omitted rather than carried as
   * `[redacted]`.
   */
  const executableRecipe = (): {
    recipe: ThemeRecipe;
    omitted: number;
  } => {
    const snapshot = store.read();
    const overridesOut: Record<string, string> = {};
    let omitted = 0;
    for (const view of exportable(snapshot)) {
      if (view.masked || view.override === undefined) {
        omitted += 1;
        continue;
      }
      define(overridesOut, view.name, view.override);
    }
    return {
      recipe: {
        schemaVersion: 1,
        name: `Theme edit ${nowIso(now())}`,
        mode: snapshot.mode ?? "light",
        surface: snapshot.surface.id,
        overrides: overridesOut,
        createdAt: nowIso(now()),
        ...(createdBy === undefined ? {} : { createdBy }),
      },
      omitted,
    };
  };

  /**
   * Redacted in two pieces: a walk over `recipe.overrides` would mask an ordinary name like
   * `--session-panel-bg` and break the re-import.
   */
  const executablePayload = (): Record<string, unknown> => {
    const { recipe, omitted } = executableRecipe();
    const source: Record<string, unknown> =
      omitted === 0 ? { ...recipe } : { ...recipe, maskedValuesOmitted: omitted };

    const { overrides: rawOverrides, ...metadata } = source;
    const redactedMetadata = redact(metadata, redactOptions) as Record<string, unknown>;

    const redactedOverrides: Record<string, string> = {};
    for (const [name, value] of Object.entries((rawOverrides ?? {}) as Record<string, string>)) {
      define(redactedOverrides, name, redact(value, redactOptions));
    }

    // In the original key order, for a readable diff.
    const payload: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      defineAny(payload, key, key === "overrides" ? redactedOverrides : redactedMetadata[key]);
    }
    return payload;
  };

  const recipeText = (): string => {
    try {
      return JSON.stringify(executablePayload(), null, 2);
    } catch {
      return '{ "error": "this recipe could not be serialised" }';
    }
  };

  const FIGMA_TYPE: Readonly<Record<TokenType, string>> = {
    color: "color",
    length: "dimension",
    number: "number",
    string: "string",
  };

  /** The W3C Design Tokens format (`$type`/`$value`) that Figma Variables importers read. */
  const figmaText = (): string => {
    const snapshot = store.read();
    const rows = exportable(snapshot);
    const out = Object.create(null) as Record<string, Record<string, unknown>>;
    for (const view of rows) {
      let group = out[view.group];
      if (group === undefined) {
        group = Object.create(null) as Record<string, unknown>;
        defineAny(out, view.group, group);
      }
      defineAny(group, view.name.replace(/^--/, ""), {
        $type: FIGMA_TYPE[view.type],
        $value: view.effectiveText,
        ...(view.description === undefined ? {} : { $description: view.description }),
      });
    }
    // Descriptions are exported only here, so this count includes them.
    const masked = rows.filter((view) => view.masked || view.metadataMasked).length;
    try {
      return JSON.stringify(
        {
          $description:
            `@nejcm/dev-toolbar theme edit, surface ${snapshot.surface.id}` +
            (masked === 0 ? "" : ` — ${maskedNote(masked)}`),
          ...out,
        },
        null,
        2,
      );
    } catch {
      return '{ "$description": "this export could not be serialised" }';
    }
  };

  const shareLink = (): string | null => {
    if (themeParam === null) return null;
    try {
      if (typeof location === "undefined" || typeof location.href !== "string") {
        return null;
      }
      const url = new URL(redactUrl(location.href, redactOptions));
      url.searchParams.set(themeParam, JSON.stringify(executablePayload()));
      return url.toString();
    } catch {
      return null;
    }
  };

  /** Removes the edits from the surface; they stay in state and storage. */
  const setPreview = (on: boolean): void => {
    if (preview === on) return;
    preview = on;
    persistPreview(on);
    if (on) applyAll();
    else releaseAll();
    setNotice(
      on
        ? null
        : "Preview off — your edits are kept but the page is showing the application's own values.",
    );
    publish();
  };

  return {
    store,
    storage: () => storage,
    refresh: publish,
    overrides: () => ({ ...overrides }),
    presets: readPresets,

    setOverride(name, value) {
      if (checkTokenName(name) !== null) return "syntax";
      const definition = readTokens().find((candidate) => candidate?.name === name);
      const type = definition ? inferType(definition) : "string";
      const refusal = checkTokenValue(type, value);
      if (refusal !== null) return refusal;
      const trimmed = value.trim();
      overrides = cloneMap(overrides);
      define(overrides, name, trimmed);
      persistOverrides();
      writeOne(name, trimmed);
      notifyConsumer(name, trimmed);
      setNotice(null);
      publish();
      return null;
    },

    clearOverride(name) {
      if (!Object.prototype.hasOwnProperty.call(overrides, name)) return;
      const next = cloneMap(overrides);
      delete next[name];
      overrides = next;
      persistOverrides();
      releaseOne(name);
      capturedBase.delete(name);
      applyErrors.delete(name);
      notifyConsumer(name, undefined);
      setNotice(null);
      publish();
    },

    resetAll() {
      const names = Object.keys(overrides);
      overrides = emptyMap();
      persistOverrides();
      // Unconditional: a flag could disagree with the DOM.
      releaseAll();
      applyErrors.clear();
      for (const name of names) notifyConsumer(name, undefined);
      capturedBase.clear();
      setNotice(
        names.length === 0
          ? "Nothing to reset."
          : `Reset — ${names.length} edit${names.length === 1 ? "" : "s"} removed and the surface restored.`,
      );
      publish();
    },

    setPreview,
    togglePreview: () => setPreview(!preview),

    selectSurface(id) {
      const next = surfaces.find((candidate) => candidate.id === id);
      if (next === undefined || next.id === surface.id) return;
      releaseAll();
      surface = next;
      capturedBase.clear();
      persistSurface(next.id);
      applyAll();
      setNotice(`Surface: ${next.label ?? next.id}.`);
      publish();
    },

    setMode(next) {
      if (typeof mode?.set !== "function") return;
      try {
        mode.set(next);
      } catch (error) {
        console.error("[dev-toolbar/ext/theme-editor] the mode adapter's set() threw.", error);
        setNotice("The application's mode adapter refused that change.");
      }
      publish();
    },

    importRecipe(raw) {
      const { recipe, error } = parseRecipe(raw);
      if (recipe === null) {
        setNotice(`Import refused — ${error ?? "unreadable."}`);
        publish();
        return { applied: 0, dropped: 0, error };
      }
      const result = adopt(recipe.overrides, `Imported "${recipe.name}"`);
      return { ...result, error: null };
    },

    applyPreset(name) {
      const preset = readPresets().find((candidate) => candidate?.name === name);
      if (preset === undefined) return false;
      adopt(preset.overrides ?? {}, `Preset "${preset.name}"`);
      return true;
    },

    cssText,
    recipeText,
    figmaText,
    shareLink,

    diagnostics() {
      const snapshot = store.read();
      const payload = {
        generatedAt: nowIso(now()),
        surface: snapshot.surface.id,
        preview: snapshot.preview,
        mode: snapshot.mode,
        overriddenCount: snapshot.overriddenCount,
        maskedCount: snapshot.maskedCount,
        refusedCount: snapshot.refusedCount,
        overrides: snapshot.tokens
          .filter((view) => view.overridden)
          .map((view) => ({
            name: view.name,
            value: view.effectiveText,
            was: view.baseText,
            masked: view.masked,
            orphaned: view.orphaned,
          })),
      };
      return redact(payload, redactOptions);
    },

    start(api: ExtensionRuntimeApi) {
      storage = api.storage;
      active = true;

      if (persist) {
        // The null fallback keeps the session's surface when storage cannot answer.
        const storedSurface = readPreference(storage, surfacePreference);
        const found = surfaces.find((candidate) => candidate.id === storedSurface);
        if (found) surface = found;
        const storedPreview = readPreferenceIfReadable(storage, PREVIEW_PREFERENCE);
        // A failed read keeps the session's choice; a missing key turns preview on.
        if (storedPreview.readable) preview = storedPreview.value !== "0";
      }

      // Before anything is applied, so a breaking edit never reaches the page.
      if (themeParam !== null && resetRequested(themeParam)) {
        if (!resetHonoured) {
          resetHonoured = true;
          overrides = emptyMap();
          persistOverrides();
          const confirmed = persist
            ? readPreferenceIfReadable(storage, OVERRIDES_PREFERENCE)
            : null;
          const resetFailed =
            confirmed !== null &&
            (!confirmed.readable || Object.keys(parseOverrides(confirmed.value)).length > 0);
          setNotice(
            resetFailed
              ? `Stored theme edits could not be confirmed cleared in storage — reload with ?${themeParam}=reset to try again.`
              : `Every theme edit was cleared by ?${themeParam}=reset.`,
            resetFailed,
          );
          if (!resetFailed) stripResetParam(themeParam);
        }
      } else {
        const storedOverrides = readPreferenceIfReadable(
          persist ? storage : null,
          OVERRIDES_PREFERENCE,
        );
        if (storedOverrides.readable) {
          const vetted = vetStored(parseOverrides(storedOverrides.value));
          overrides = vetted.accepted;
          if (vetted.dropped.length > 0) {
            // So refused entries aren't refused again on every load.
            persistOverrides();
            setNotice(
              `${vetted.dropped.length} stored edit${
                vetted.dropped.length === 1 ? " was" : "s were"
              } dropped as unusable: ${vetted.dropped.join(", ")}.`,
            );
          }
        }

        // On every mount: this is what makes an edit outlive the tab.
        applyAll();
        for (const [name, value] of Object.entries(overrides)) {
          notifyConsumer(name, value);
        }

        // After the stored edits, so a shared link wins.
        const param = themeParamValue(themeParam);
        if (param !== null && param !== "" && !resetRequested(themeParam)) {
          const { recipe, error } = parseRecipe(param);
          if (recipe === null) {
            setNotice(`The theme in this URL was refused — ${error ?? "unreadable."}`);
          } else {
            adopt(recipe.overrides, `Shared link "${recipe.name}"`);
          }
        }
      }

      // A static catalogue on a non-`:root` surface still needs the timer: only the poll notices an
      // SPA replacing the element.
      const needsPoll =
        typeof tokens === "function" || surfaces.some((entry) => entry.selector !== ":root");
      const stopPolling = needsPoll
        ? createPoller(publish, {
            intervalMs: pollMs,
            fallbackMs: 1000,
            signal: api.signal,
          })
        : () => {};

      // Re-publishes only, so the panel is current when the bar comes back.
      const stopWatching = api.subscribeVisibility(() => publish());
      publish();

      // The store must outlive one start/stop cycle: StrictMode's first cleanup would otherwise
      // freeze the panel.
      const dispose = () => {
        // Before `releaseAll`, or a racing `publish` could write the edits back.
        active = false;
        stopPolling();
        stopWatching();
        // Restores what was displaced, rather than deleting what we think we wrote.
        releaseAll();
      };
      api.signal.addEventListener("abort", dispose, { once: true });
      return dispose;
    },
  };
}
