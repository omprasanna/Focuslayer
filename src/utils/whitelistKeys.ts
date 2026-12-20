function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, '');
}

/**
 * Normalizes a whitelist handle, channel ID, or subreddit identifier into a
 * consistent lowercase key for matching across UI, background, and engine.
 */
export function normalizeWhitelistIdentifier(raw: string): string {
  return trimSlashes(raw.trim().toLowerCase());
}

/**
 * Returns equivalent canonical comparison keys for a whitelist identifier
 * (e.g., `r/typescript` <-> `typescript`, `channel/UC123` <-> `UC123`,
 * `u/alice` <-> `user/alice` <-> `alice`, `@handle` <-> `handle`).
 */
export function getWhitelistComparisonKeys(raw: string): string[] {
  const normalized = normalizeWhitelistIdentifier(raw);
  if (!normalized) return [];

  const keys = new Set<string>([normalized]);
  if (normalized.startsWith('@')) {
    keys.add(normalized.slice(1));
  } else if (normalized.startsWith('r/')) {
    keys.add(normalized.slice(2));
  } else if (normalized.startsWith('u/')) {
    keys.add(normalized.slice(2));
  } else if (normalized.startsWith('user/')) {
    keys.add(`u/${normalized.slice(5)}`);
    keys.add(normalized.slice(5));
  } else if (normalized.startsWith('channel/')) {
    keys.add(normalized.slice(8));
  }
  return [...keys];
}

/**
 * Returns true if two whitelist identifiers refer to the same canonical
 * channel, account, or subreddit regardless of prefix formatting.
 */
export function whitelistIdentifiersMatch(a: string, b: string): boolean {
  const keysA = getWhitelistComparisonKeys(a);
  if (keysA.length === 0) return false;
  const keysB = new Set(getWhitelistComparisonKeys(b));
  return keysA.some((key) => keysB.has(key));
}
