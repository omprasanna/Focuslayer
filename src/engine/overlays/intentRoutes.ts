import type { PlatformId } from '../../types/index.ts';

export interface PlatformIntentRoutes {
  displayName: string;
  searchUrl: (query?: string) => string;
  dmsUrl: string;
  createUrl: string;
}

function encodeQuery(query?: string): string {
  return encodeURIComponent((query ?? '').trim());
}

/**
 * Intentional direct navigation destinations per platform so the
 * Intentionality Prompt routes users straight to Search, DMs, or Creator Post
 * without passing through algorithmic feeds.
 */
export const PLATFORM_INTENT_ROUTES: Readonly<
  Record<PlatformId, PlatformIntentRoutes>
> = {
  youtube: {
    displayName: 'YouTube',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.youtube.com/results?search_query=${encodeQuery(q)}`
        : 'https://www.youtube.com/feed/subscriptions',
    dmsUrl: 'https://www.youtube.com/feed/subscriptions',
    createUrl: 'https://studio.youtube.com/',
  },
  x: {
    displayName: 'X',
    searchUrl: (q) =>
      q?.trim()
        ? `https://x.com/search?q=${encodeQuery(q)}&src=typed_query`
        : 'https://x.com/explore/tabs/keyword',
    dmsUrl: 'https://x.com/messages',
    createUrl: 'https://x.com/compose/post',
  },
  reddit: {
    displayName: 'Reddit',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.reddit.com/search/?q=${encodeQuery(q)}`
        : 'https://www.reddit.com/search/',
    dmsUrl: 'https://www.reddit.com/message/inbox/',
    createUrl: 'https://www.reddit.com/submit',
  },
  instagram: {
    displayName: 'Instagram',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.instagram.com/explore/search/keyword/?q=${encodeQuery(q)}`
        : 'https://www.instagram.com/?variant=following',
    dmsUrl: 'https://www.instagram.com/direct/inbox/',
    createUrl: 'https://www.instagram.com/',
  },
  facebook: {
    displayName: 'Facebook',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.facebook.com/search/top/?q=${encodeQuery(q)}`
        : 'https://www.facebook.com/search/top/',
    dmsUrl: 'https://www.facebook.com/messages/',
    createUrl: 'https://www.facebook.com/',
  },
  linkedin: {
    displayName: 'LinkedIn',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.linkedin.com/search/results/all/?keywords=${encodeQuery(q)}`
        : 'https://www.linkedin.com/jobs/',
    dmsUrl: 'https://www.linkedin.com/messaging/',
    createUrl: 'https://www.linkedin.com/feed/?shareActive=true',
  },
  tiktok: {
    displayName: 'TikTok',
    searchUrl: (q) =>
      q?.trim()
        ? `https://www.tiktok.com/search?q=${encodeQuery(q)}`
        : 'https://www.tiktok.com/search',
    dmsUrl: 'https://www.tiktok.com/messages',
    createUrl: 'https://www.tiktok.com/tiktokstudio/upload',
  },
};
