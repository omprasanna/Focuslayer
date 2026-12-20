import type { SiteAdapter } from './types.ts';
import { youtubeStubAdapter } from './stubAdapter.ts';

export * from './types.ts';
export { youtubeStubAdapter } from './stubAdapter.ts';

/**
 * Registered platform adapters. Step 3 registers only the minimal YouTube
 * stub adapter to verify the reusable engine architecture.
 */
export const SITE_ADAPTERS: readonly SiteAdapter[] = [youtubeStubAdapter];

export function resolveSiteAdapter(hostname: string): SiteAdapter | undefined {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) return undefined;

  return SITE_ADAPTERS.find((adapter) =>
    adapter.hostnames.some(
      (host) => normalized === host || normalized.endsWith(`.${host}`),
    ),
  );
}
