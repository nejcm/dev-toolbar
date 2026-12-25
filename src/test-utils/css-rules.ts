/**
 * A small CSS scanner for the stylesheet tests. It throws on anything it doesn't model, so an
 * invariant can't pass vacuously.
 */

/** At-rules whose block holds further rules, and is therefore descended into. */
const NESTING_AT_RULES = new Set(["layer", "media", "supports", "container", "scope"]);

// Everything else, `@import` above all, throws.
const STATEMENT_AT_RULES = new Set(["charset", "layer"]);

/** At-rules whose block holds no style rules, and is therefore skipped whole. */
const OPAQUE_AT_RULES = new Set([
  "keyframes",
  "-webkit-keyframes",
  "font-face",
  "property",
  "page",
  "counter-style",
  "font-feature-values",
]);

export interface StyleRule {
  /** The rule's prelude, whitespace collapsed: one or more selectors. */
  readonly prelude: string;
  /** The at-rule preludes it sits inside, outermost first. */
  readonly enclosing: readonly string[];
  /** The text between the rule's braces, with comments replaced by a space. */
  readonly block: string;
}

// `quoted` marks string indices: braces inside a quoted value are not structure.
interface ScannedSource {
  readonly source: string;
  readonly quoted: readonly boolean[];
}

function scanSource(css: string): ScannedSource {
  let source = "";
  const quoted: boolean[] = [];
  let i = 0;
  const emit = (text: string, inString: boolean): void => {
    source += text;
    for (let n = 0; n < text.length; n += 1) quoted.push(inString);
  };
  while (i < css.length) {
    const char = css[i] as string;
    if (char === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) throw new Error("css-rules: unterminated comment; refusing to scan");
      emit(" ", false);
      i = end + 2;
      continue;
    }
    if (char === "*" && css[i + 1] === "/") {
      throw new Error("css-rules: unbalanced comment; refusing to scan");
    }
    if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== char) {
        if (css[j] === "\\") {
          throw new Error("css-rules: escape inside a string; refusing to scan");
        }
        if (css[j] === "\n") break;
        j += 1;
      }
      if (j >= css.length || css[j] !== char) {
        throw new Error("css-rules: unterminated string; refusing to scan");
      }
      emit(css.slice(i, j + 1), true);
      i = j + 1;
      continue;
    }
    emit(char, false);
    i += 1;
  }
  return { source, quoted };
}

/** Index just past the `}` matching the `{` at `open`, ignoring quoted text. */
function endOfBlock(scanned: ScannedSource, open: number): number {
  const { source, quoted } = scanned;
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (quoted[i] === true) continue;
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error("css-rules: unterminated block; refusing to scan");
}

/** Does an unquoted `char` appear in `[from, to)`? */
function hasUnquoted(scanned: ScannedSource, char: string, from: number, to: number): boolean {
  for (let i = from; i < to; i += 1) {
    if (scanned.quoted[i] !== true && scanned.source[i] === char) return true;
  }
  return false;
}

/** Every style rule in `css`, descending through the nesting at-rules. */
export function styleRules(css: string): StyleRule[] {
  const scanned = scanSource(css);
  const { source, quoted } = scanned;
  const rules: StyleRule[] = [];
  const enclosing: string[] = [];
  let prelude = "";
  let i = 0;

  const take = (): string => {
    const text = prelude.trim().replace(/\s+/g, " ");
    prelude = "";
    return text;
  };

  while (i < source.length) {
    const char = quoted[i] === true ? "" : source[i];
    if (char === "{") {
      const text = take();
      if (text.startsWith("@")) {
        const name = /^@([\w-]+)/.exec(text)?.[1] ?? "";
        if (NESTING_AT_RULES.has(name)) {
          enclosing.push(text);
          i += 1;
          continue;
        }
        if (OPAQUE_AT_RULES.has(name)) {
          i = endOfBlock(scanned, i);
          continue;
        }
        throw new Error(`css-rules: unrecognised at-rule "${text}"; refusing to scan`);
      }
      if (text === "") throw new Error("css-rules: block with an empty prelude");
      const end = endOfBlock(scanned, i);
      if (hasUnquoted(scanned, "{", i + 1, end - 1)) {
        throw new Error(`css-rules: nested rule inside "${text}"; refusing to scan`);
      }
      rules.push({ prelude: text, enclosing: [...enclosing], block: source.slice(i + 1, end - 1) });
      i = end;
      continue;
    }
    if (char === "}") {
      if (take() !== "") throw new Error("css-rules: text before a closing brace");
      if (enclosing.pop() === undefined) throw new Error("css-rules: unbalanced closing brace");
      i += 1;
      continue;
    }
    if (char === ";") {
      const text = take();
      if (!text.startsWith("@")) {
        throw new Error(`css-rules: declaration outside a rule ("${text}")`);
      }
      const name = /^@([\w-]+)/.exec(text)?.[1] ?? "";
      if (!STATEMENT_AT_RULES.has(name)) {
        throw new Error(`css-rules: unrecognised at-rule statement "${text}"; refusing to scan`);
      }
      i += 1;
      continue;
    }
    prelude += source[i];
    i += 1;
  }

  if (enclosing.length > 0) throw new Error("css-rules: unclosed at-rule block");
  if (take() !== "") throw new Error("css-rules: trailing text after the last rule");
  return rules;
}

/** Split on top-level `separator`, ignoring any inside (), [] or a string. */
export function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";
  for (const char of text) {
    if (quote !== "") {
      current += char;
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current.trim());
  return parts.filter((part) => part !== "");
}

/** The rightmost compound: the elements the rule styles. */
function subjectCompound(selector: string): string {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const char = selector[i] as string;
    if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth -= 1;
    else if (depth === 0 && (char === " " || char === ">" || char === "+" || char === "~")) {
      start = i + 1;
    }
  }
  return selector.slice(start);
}

// A condition holds only if every branch imposes it.
const SELECTOR_LIST_PSEUDOS = new Set(["is", "where", "matches", "any"]);

// Never a positive condition, but still parsed, so unmodelled syntax throws.
const NEGATION_PSEUDOS = new Set(["not"]);

// Say nothing about whether the subject is toolbar-owned. Anything absent from all three sets
// throws.
const NEUTRAL_PSEUDOS = new Set([
  "active",
  "after",
  "any-link",
  "autofill",
  "backdrop",
  "before",
  "checked",
  "default",
  "defined",
  "dir",
  "disabled",
  "empty",
  "enabled",
  "file-selector-button",
  "first-child",
  "first-letter",
  "first-line",
  "first-of-type",
  "focus",
  "focus-visible",
  "focus-within",
  "fullscreen",
  "has",
  "hover",
  "in-range",
  "indeterminate",
  "invalid",
  "lang",
  "last-child",
  "last-of-type",
  "link",
  "marker",
  "modal",
  "nth-child",
  "nth-last-child",
  "nth-last-of-type",
  "nth-of-type",
  "only-child",
  "only-of-type",
  "open",
  "optional",
  "out-of-range",
  "placeholder",
  "placeholder-shown",
  "popover-open",
  "read-only",
  "read-write",
  "required",
  "root",
  "selection",
  "target",
  "user-invalid",
  "user-valid",
  "valid",
  "visited",
]);

function matchingIndex(text: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let i = from; i < text.length; i += 1) {
    const char = text[i];
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  throw new Error(`css-rules: unbalanced "${open}" in "${text}"; refusing to classify`);
}

/** So a `[data-dtb-*]`-looking token inside a quoted value isn't mistaken for a condition. */
function stripStrings(selector: string): string {
  if (selector.includes("\\")) {
    throw new Error(`css-rules: escape in "${selector}"; refusing to classify`);
  }
  const stripped = selector.replace(/"[^"]*"|'[^']*'/g, "");
  if (stripped.includes('"') || stripped.includes("'")) {
    throw new Error(`css-rules: unbalanced quote in "${selector}"; refusing to classify`);
  }
  return stripped;
}

/**
 * A compound selector split into the simple selectors it ANDs together.
 * Throws on any syntax this scanner does not model, rather than skipping it.
 */
function compoundPieces(compound: string): string[] {
  const pieces: string[] = [];
  let current = "";
  let i = 0;
  const flush = (): void => {
    if (current !== "") pieces.push(current);
    current = "";
  };
  while (i < compound.length) {
    const char = compound[i] as string;
    if (char === "[") {
      flush();
      const end = matchingIndex(compound, i, "[", "]");
      pieces.push(compound.slice(i, end));
      i = end;
      continue;
    }
    if (char === ":") {
      flush();
      let j = i + 1;
      if (compound[j] === ":") j += 1;
      while (j < compound.length && /[\w-]/.test(compound[j] as string)) j += 1;
      if (compound[j] === "(") j = matchingIndex(compound, j, "(", ")");
      pieces.push(compound.slice(i, j));
      i = j;
      continue;
    }
    if (char === "." || char === "#") {
      flush();
      current = char;
      i += 1;
      continue;
    }
    if (/[\w\-*|]/.test(char)) {
      current += char;
      i += 1;
      continue;
    }
    throw new Error(
      `css-rules: unsupported selector syntax in "${compound}"; refusing to classify`,
    );
  }
  flush();
  return pieces;
}

interface Pseudo {
  readonly name: string;
  readonly args: string;
}

function parsePseudo(piece: string): Pseudo {
  const match = /^::?([\w-]+)(?:\((.*)\))?$/s.exec(piece);
  if (match === null) {
    throw new Error(`css-rules: unreadable pseudo "${piece}"; refusing to classify`);
  }
  const name = match[1] as string;
  const args = match[2] ?? "";
  if (
    !SELECTOR_LIST_PSEUDOS.has(name) &&
    !NEGATION_PSEUDOS.has(name) &&
    !NEUTRAL_PSEUDOS.has(name)
  ) {
    throw new Error(`css-rules: unrecognised pseudo "${piece}"; refusing to classify`);
  }
  return { name, args };
}

/** Must every element matching `compound` carry an attribute `test` accepts? */
function requiresAttribute(compound: string, test: (name: string) => boolean): boolean {
  let required = false;
  for (const piece of compoundPieces(compound)) {
    if (piece.startsWith("[")) {
      const name = /^\[\s*([\w-]+)/.exec(piece)?.[1];
      if (name === undefined) {
        throw new Error(`css-rules: unreadable attribute "${piece}"; refusing to classify`);
      }
      if (test(name)) required = true;
      continue;
    }
    if (!piece.startsWith(":")) continue;
    const { name, args } = parsePseudo(piece);
    if (SELECTOR_LIST_PSEUDOS.has(name)) {
      const branches = splitTopLevel(args, ",");
      if (branches.length === 0) {
        throw new Error(`css-rules: empty selector list in "${piece}"; refusing to classify`);
      }
      // On the branch's own subject: `:is(A B)` puts its condition on B.
      if (branches.every((branch) => requiresAttribute(subjectCompound(branch), test))) {
        required = true;
      }
      continue;
    }
    if (NEGATION_PSEUDOS.has(name)) {
      // Parsed for its syntax only.
      for (const branch of splitTopLevel(args, ",")) compoundPieces(subjectCompound(branch));
    }
  }
  return required;
}

/** The opt-out core writes on every element-level default. */
const EMBED_GUARD = ":where(:not([data-dtb-embed] *))";

export interface EmbedGuardAudit {
  /** Selectors whose subject is the toolbar root. */
  readonly root: string[];
  /** Selectors whose subject requires a toolbar-owned `data-dtb-*` attribute. */
  readonly keyed: string[];
  /** Element-level descendant defaults carrying the guard. */
  readonly guarded: string[];
  /** Element-level descendant defaults *not* carrying it — the failures. */
  readonly unguarded: string[];
}

/**
 * Sorts every selector in `css` by its subject. Throws on anything not scoped by
 * `[data-dev-toolbar]`. See docs/embedding.md.
 */
export function auditEmbedGuards(css: string): EmbedGuardAudit {
  const audit: EmbedGuardAudit = { root: [], keyed: [], guarded: [], unguarded: [] };
  for (const rule of styleRules(css)) {
    for (const selector of splitTopLevel(rule.prelude, ",")) {
      const scrubbed = stripStrings(selector);
      if (!scrubbed.includes("[data-dev-toolbar]")) {
        throw new Error(`css-rules: "${selector}" is not scoped by [data-dev-toolbar]`);
      }
      const subject = subjectCompound(scrubbed);
      const pieces = compoundPieces(subject);
      if (requiresAttribute(subject, (name) => name === "data-dev-toolbar")) {
        audit.root.push(selector);
        continue;
      }
      if (requiresAttribute(subject, (name) => name.startsWith("data-dtb-"))) {
        audit.keyed.push(selector);
        continue;
      }
      const guarded = pieces.some((piece) => piece.replace(/\s+/g, " ") === EMBED_GUARD);
      (guarded ? audit.guarded : audit.unguarded).push(selector);
    }
  }
  return audit;
}
