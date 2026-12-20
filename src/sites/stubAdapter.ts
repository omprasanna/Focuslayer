import type { SiteAdapter } from './types.ts';

/**
 * Minimal Step 3 stub adapter proving the reusable content engine end-to-end.
 * Full selector maps for all 7 platforms will be implemented in Step 4.
 */
export const youtubeStubAdapter: SiteAdapter = {
  platform: 'youtube',
  hostnames: ['youtube.com'],
  containerSelectors: ['ytd-app #contents', 'ytd-app #content', 'main'],
  staticCss: `
html[data-fl-youtube-hide-shorts-home] ytd-reel-shelf-renderer:not([data-fl-placeholder-host="true"]),
html[data-fl-youtube-hide-shorts-home] ytd-rich-shelf-renderer[is-shorts]:not([data-fl-placeholder-host="true"]) {
  display: none !important;
}

html[data-fl-youtube-hide-comments] ytd-comments#comments {
  display: none !important;
}
`.trim(),
  blockedRoutes: [
    {
      ruleKey: 'redirect_shorts_to_watch',
      pattern: /^\/shorts(\/|$)/,
      defaultTarget: '/feed/subscriptions',
      contentType: 'redirect',
    },
  ],
  domTargets: [
    {
      ruleKey: 'hide_shorts_home',
      selector:
        'ytd-reel-shelf-renderer, ytd-rich-shelf-renderer[is-shorts]',
      usePlaceholder: true,
      placeholderLabel: 'Shorts',
      contentType: 'shorts',
      containsMedia: true,
    },
  ],
};
