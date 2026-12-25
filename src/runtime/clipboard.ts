/**
 * No `document.execCommand("copy")` fallback: it needs a live selection in a temporary node and is
 * deprecated.
 */

interface ClipboardLike {
  writeText?: (text: string) => Promise<void>;
}

/**
 * Like `writeClipboardText`, but throws on failure: the command palette reports a failure by
 * catching a throw.
 */
export async function writeClipboardTextOrThrow(
  text: string,
  hint = "Copy it from the panel by hand.",
): Promise<void> {
  if (await writeClipboardText(text)) return;
  throw new Error(`The clipboard is unavailable. ${hint}`);
}

/** Never throws. Resolves `true` only when the write completed. */
export async function writeClipboardText(text: string): Promise<boolean> {
  let clipboard: ClipboardLike | undefined;
  let writeText: ClipboardLike["writeText"];
  try {
    // Reading `navigator.clipboard` can itself throw in a sandboxed frame.
    clipboard = (globalThis as { navigator?: { clipboard?: ClipboardLike } }).navigator?.clipboard;
    writeText = clipboard?.writeText;
  } catch {
    return false;
  }
  if (typeof writeText !== "function") return false;
  try {
    await writeText.call(clipboard, text);
    return true;
  } catch {
    return false;
  }
}
