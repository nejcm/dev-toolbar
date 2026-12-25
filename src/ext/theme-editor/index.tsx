/**
 * `@nejcm/dev-toolbar/ext/theme-editor`: live design-token editing. You hand it the custom
 * properties your app publishes; it edits them in place and exports the edit as CSS, a recipe,
 * design tokens or a link.
 *
 * ```tsx
 * // Build it once, outside render.
 * const extensions = [
 *   themeEditor({ tokens: [{ name: "--brand-500", type: "color", group: "Colour" }] }),
 * ];
 * ```
 *
 * Edits persist and are re-applied on the next mount, and `?dtb-theme=reset` drops them before any
 * are applied. The surface is restored exactly. The toolbar's own `--dtb-*` and `--dev-toolbar*`
 * names are refused.
 */
import { DEFAULT_THEME_PARAM, createThemeEditorRuntime } from "./runtime";
import { writeClipboardTextOrThrow } from "../../runtime";
import { describeValueRefusal } from "./types";
import { ThemeChip, ThemePanel } from "./ui";
import {
  ALL_PRESETS,
  resolvePresentation,
  resolveStyleNonce,
  withSlotPreset,
} from "@nejcm/dev-toolbar/kit";
import type { CompactPresentationInput } from "@nejcm/dev-toolbar/kit";
import type { ThemeEditorRuntimeOptions } from "./runtime";
import type { ThemeEditorBarView } from "./types";
import type {
  DevToolbarExtension,
  ExtensionRuntimeApi,
  ToolbarAlign,
  ToolbarCommand,
} from "../../core/contract";

export interface ThemeEditorOptions extends ThemeEditorRuntimeOptions {
  /** Extension id. Default `"theme-editor"`. */
  id?: string;
  /** Bar label, used by the error chip and the panel's accessible name. Default `"Theme"`. */
  label?: string;
  align?: ToolbarAlign;
  order?: number;
  /** Overflow collapse order. Default `45`, below `/ext/flags` and `/ext/overlays`. */
  priority?: number;
  hidden?: boolean;
  /** Keep the panel mounted after it closes, preserving the search and the export choice. Default `true`. */
  keepMounted?: boolean;
  /**
   * Inject this extension's stylesheet. Default `true`. If core's `injectStyles` is off, turn this
   * off too and ship `THEME_EDITOR_CSS` yourself. Your own tokens are written either way.
   */
  injectStyles?: boolean;
  /**
   * CSP nonce for this extension's stylesheet. Wins over the `styleNonce`
   * slot prop core forwards from `<DevToolbar>`.
   */
  styleNonce?: string;
  /**
   * How the bar control presents itself: a preset, your own icon, a render callback and an
   * accessible-name override. Callbacks get a `ThemeEditorBarView`.
   *
   * Presets paint the short word `"theme"`; `label` stays the accessible name. The dot's colour is
   * not overridable.
   */
  presentation?: CompactPresentationInput<ThemeEditorBarView>;
}

/** Builds the extension. Call it once: the returned object owns the store and the edit map. */
export function themeEditor(options: ThemeEditorOptions = {}): DevToolbarExtension {
  const {
    id = "theme-editor",
    label = "Theme",
    align = "start",
    order = 40,
    priority = 45,
    hidden,
    keepMounted = true,
    injectStyles = true,
    styleNonce: optionNonce,
    presentation: presentationOption,
    themeParam = DEFAULT_THEME_PARAM,
  } = options;

  const presentation = resolvePresentation(presentationOption);

  // Not in start(api): slot functions run before any effect fires.
  //
  // Passed whole: a `...rest` would read every property, and a `redactOptions` getter may throw.
  const runtime = createThemeEditorRuntime(options);

  // A refusal is thrown with its reason, not coerced.
  const setTokenCommand: ToolbarCommand<{ name: string; value?: string }> = {
    id: `${id}.setToken`,
    label: "Set a design token",
    description:
      "Overrides one design token by CSS custom-property name, in one call. Omit " +
      "`value` to clear that token's edit. Refuses a value the token's own type " +
      "rejects rather than coercing it.",
    group: "Theme",
    keywords: ["theme", "token", "set", "css", "variable", "colour", "color"],
    input: {
      fields: {
        name: {
          type: "string",
          required: true,
          description: "The custom property, e.g. `--dtb-accent`. Reserved prefixes are refused.",
        },
        value: {
          type: "string",
          description: "The CSS value, e.g. `#3b82f6`. Omit to clear the edit.",
        },
      },
    },
    run: (input) => {
      if (input === null || typeof input !== "object") {
        throw new Error("`theme-editor.setToken` takes `{ name, value? }`.");
      }
      const { name, value } = input;
      if (typeof name !== "string" || name === "") {
        throw new Error("`name` is required and must be a non-empty string.");
      }
      if (value === undefined) {
        runtime.clearOverride(name);
        return;
      }
      if (typeof value !== "string") {
        throw new Error("`value` must be a string — a CSS value is text.");
      }
      const refusal = runtime.setOverride(name, value);
      if (refusal !== null) {
        const type =
          runtime.store.peek().tokens.find((view) => view.name === name)?.type ?? "string";
        throw new Error(`"${name}" was not set: ${describeValueRefusal(refusal, type)}`);
      }
    },
  };

  const presetCommands = (): ToolbarCommand[] =>
    runtime.presets().map((preset) => ({
      id: `${id}.preset.${preset.name}`,
      label: `Apply theme preset: ${preset.name}`,
      group: "Theme",
      keywords: ["theme", "preset", "recipe", "tokens"],
      run: () => {
        runtime.applyPreset(preset.name);
      },
    }));

  return {
    id,
    label,
    contractVersion: 2,
    align,
    order,
    priority,
    keepMounted,
    presets: ALL_PRESETS,
    ...(hidden === undefined ? {} : { hidden }),

    start(api: ExtensionRuntimeApi) {
      return runtime.start(api);
    },

    compact: ({ isOverflowed, isPanelOpen, preset, togglePanel, styleNonce }) => (
      <ThemeChip
        runtime={runtime}
        label={label}
        presentation={withSlotPreset(presentation, preset)}
        isOverflowed={isOverflowed}
        isPanelOpen={isPanelOpen}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
        onToggle={togglePanel}
      />
    ),

    panel: ({ styleNonce }) => (
      <ThemePanel
        runtime={runtime}
        label={label}
        themeParam={themeParam}
        injectStyles={injectStyles}
        styleNonce={resolveStyleNonce(optionNonce, styleNonce)}
      />
    ),

    diagnostics: () => runtime.diagnostics(),

    commands: () => [
      setTokenCommand,
      ...presetCommands(),
      {
        id: `${id}.reset`,
        label: "Reset every theme edit",
        group: "Theme",
        keywords: ["theme", "tokens", "revert", "restore", "design"],
        run: () => runtime.resetAll(),
      },
      {
        id: `${id}.togglePreview`,
        label: runtime.store.peek().preview
          ? "Pause the theme preview (show the app's own values)"
          : "Resume the theme preview",
        group: "Theme",
        keywords: ["theme", "before", "after", "compare", "preview"],
        run: () => runtime.togglePreview(),
      },
      {
        id: `${id}.copyCss`,
        label: "Copy theme edits as CSS variables",
        group: "Theme",
        keywords: ["theme", "css", "clipboard", "variables"],
        // Must throw on failure: the palette has no other feedback channel.
        run: async () => {
          await writeClipboardTextOrThrow(runtime.cssText());
        },
      },
      {
        id: `${id}.copyRecipe`,
        label: "Copy theme edits as a recipe (JSON)",
        group: "Theme",
        keywords: ["theme", "json", "recipe", "export", "figma"],
        run: async () => {
          await writeClipboardTextOrThrow(runtime.recipeText());
        },
      },
      {
        id: `${id}.copyFigma`,
        label: "Copy theme edits as design tokens (Figma)",
        group: "Theme",
        keywords: ["theme", "figma", "design tokens", "export"],
        run: async () => {
          await writeClipboardTextOrThrow(runtime.figmaText());
        },
      },
      {
        id: `${id}.copyLink`,
        label: "Copy a share link for this theme",
        group: "Theme",
        keywords: ["theme", "share", "link", "url", "recipe"],
        run: async () => {
          const link = runtime.shareLink();
          if (link === null) {
            throw new Error(
              "There is no page URL to build a share link from. Copy the recipe JSON instead.",
            );
          }
          await writeClipboardTextOrThrow(link);
        },
      },
      {
        id: `${id}.refresh`,
        label: "Re-read the design tokens",
        group: "Theme",
        keywords: ["theme", "reload", "refresh", "tokens"],
        run: () => runtime.refresh(),
      },
    ],
  };
}

export { THEME_EDITOR_CSS, ensureThemeEditorStyles } from "./css";
export {
  DEFAULT_THEME_PARAM,
  OVERRIDES_KEY,
  PREVIEW_KEY,
  SURFACE_KEY,
  createThemeEditorRuntime,
  parseOverrides,
  readStoredThemeOverrides,
  resetRequested,
  themeParamValue,
} from "./runtime";
export type {
  ThemeEditorRuntime,
  ThemeEditorRuntimeOptions,
  ThemeMode,
  ThemeModeAdapter,
} from "./runtime";
export {
  DEFAULT_SURFACE,
  MAX_VALUE_LENGTH,
  RECIPE_SCHEMA_VERSION,
  RESERVED_PREFIXES,
  checkTokenName,
  checkTokenValue,
  describeRefusal,
  describeValueRefusal,
  humanise,
  inferType,
  isHexColor,
  matchesQuery,
  parseRecipe,
  severityFor,
  toColorInputValue,
} from "./types";
export type {
  DesignTokenDefinition,
  RecipeParse,
  ThemeEditorBarView,
  ThemeRecipe,
  ThemeSnapshot,
  ThemeSurface,
  TokenRefusal,
  TokenSeverity,
  TokenType,
  TokenView,
  TokensInput,
  ValueRefusal,
} from "./types";
