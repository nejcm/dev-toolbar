/**
 * The factory option wins; an empty one defers to the slot, so it cannot blank the host's nonce.
 */
export function resolveStyleNonce(
  option: string | undefined,
  slot: string | undefined,
): string | undefined {
  return option || slot;
}
