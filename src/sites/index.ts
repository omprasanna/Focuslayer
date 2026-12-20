import { redditAdapter } from './reddit.ts';
import type { SiteAdapter } from './types.ts';
import { xAdapter } from './x.ts';
import { youtubeAdapter } from './youtube.ts';

export * from './types.ts';
export { youtubeAdapter } from './youtube.ts';
export { xAdapter } from './x.ts';
export { redditAdapter } from './reddit.ts';
export { youtubeStubAdapter } from './stubAdapter.ts';

/**
 * Registered platform adapters (Step 4: YouTube, X, and Reddit).
 */
export const SITE_ADAPTERS: readonly SiteAdapter[] = [
  youtubeAdapter,
  xAdapter,
  redditAdapter,
];

export function resolveSiteAdapter(
  hostname: string,
  adapters: readonly SiteAdapter[] = SITE_ADAPTERS,
): SiteAdapter | undefined {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return undefined;

  return adapters.find((adapter) =>
    adapter.hostnames.some(
      (host) => normalized === host || normalized.endsWith(`.${host}`),
    ),
  );
}
