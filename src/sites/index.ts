import { facebookAdapter } from './facebook.ts';
import { instagramAdapter } from './instagram.ts';
import { linkedinAdapter } from './linkedin.ts';
import { redditAdapter } from './reddit.ts';
import { tiktokAdapter } from './tiktok.ts';
import type { SiteAdapter } from './types.ts';
import { xAdapter } from './x.ts';
import { youtubeAdapter } from './youtube.ts';

export * from './types.ts';
export { youtubeAdapter } from './youtube.ts';
export { facebookAdapter } from './facebook.ts';
export { instagramAdapter } from './instagram.ts';
export { xAdapter } from './x.ts';
export { redditAdapter } from './reddit.ts';
export { linkedinAdapter } from './linkedin.ts';
export { tiktokAdapter } from './tiktok.ts';
export { youtubeStubAdapter } from './stubAdapter.ts';

/**
 * Complete registry of all 7 supported platform adapters.
 */
export const SITE_ADAPTERS: readonly SiteAdapter[] = [
  youtubeAdapter,
  facebookAdapter,
  instagramAdapter,
  xAdapter,
  redditAdapter,
  linkedinAdapter,
  tiktokAdapter,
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
