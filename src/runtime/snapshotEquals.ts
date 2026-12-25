/**
 * Structural equality over published snapshots, so a new snapshot field cannot be forgotten in a
 * hand-written comparator. A missing key equals an `undefined` one; functions, class instances and
 * `Date` compare by identity.
 *
 * Supports acyclic plain data that nothing mutates after publication: a cycle exhausts the stack.
 *
 * Exclusions are paths, not key names: flags' `adapterErrors` is keyed by flag name, so a bare
 * `revision` could drop a real error.
 */

/** A path of keys from the snapshot root. Array indices are not segments: an array's elements share its path. */
export type SnapshotKeyPath = readonly string[];

export interface SnapshotEqualsOptions {
  /** Paths whose final key is ignored at exactly that location. Copied when the comparator is created. */
  ignorePaths?: readonly SnapshotKeyPath[];
}

interface IgnoreNode {
  keys: Set<string>;
  children: Map<string, IgnoreNode>;
}

const node = (): IgnoreNode => ({ keys: new Set(), children: new Map() });

function buildIgnoreTree(paths: readonly SnapshotKeyPath[]): IgnoreNode | null {
  let root: IgnoreNode | null = null;
  for (const path of paths) {
    if (path.length === 0) continue;
    root ??= node();
    let current = root;
    for (let depth = 0; depth < path.length - 1; depth += 1) {
      const segment = path[depth] as string;
      let child = current.children.get(segment);
      if (child === undefined) {
        child = node();
        current.children.set(segment, child);
      }
      current = child;
    }
    current.keys.add(path[path.length - 1] as string);
  }
  return root;
}

function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

const { propertyIsEnumerable } = Object.prototype;

function equal(a: unknown, b: unknown, ignore: IgnoreNode | null): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
      if (!equal(a[index], b[index], ignore)) return false;
    }
    return true;
  }
  if (Array.isArray(b) || !isPlainObject(a) || !isPlainObject(b)) return false;

  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  let unmatched = 0;
  for (const key of Object.keys(right)) {
    if (right[key] !== undefined && ignore?.keys.has(key) !== true) unmatched += 1;
  }
  for (const key of Object.keys(left)) {
    const value = left[key];
    if (value === undefined || ignore?.keys.has(key) === true) continue;
    // Bare `right[key]` could read a prototype or a hidden property.
    const other = propertyIsEnumerable.call(right, key) ? right[key] : undefined;
    if (other === undefined) return false;
    if (!equal(value, other, ignore?.children.get(key) ?? null)) return false;
    unmatched -= 1;
  }
  return unmatched === 0;
}

/** Builds a comparator over acyclic plain-data snapshots. */
export function snapshotEquals<T>(options: SnapshotEqualsOptions = {}): (a: T, b: T) => boolean {
  const ignore = buildIgnoreTree(options.ignorePaths ?? []);
  return (a, b) => equal(a, b, ignore);
}
