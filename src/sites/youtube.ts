import youtubeCss from './youtube.css?raw';
import type { SiteAdapter } from './types.ts';

const SHORTS_PATH_PATTERN = /^\/shorts(?:\/([A-Za-z0-9_-]+))?(?:\/|$)/;

/**
 * Full YouTube site adapter mapped 1:1 to `PLATFORM_SWITCHES.youtube` (20
 * switches) plus cross-platform visual modifiers and Creator Mode preservation.
 */
export const youtubeAdapter: SiteAdapter = {
  platform: 'youtube',
  hostnames: ['youtube.com'],
  containerSelectors: [
    'ytd-app #page-manager',
    'ytd-app #contents',
    'ytd-app #content',
    'main',
  ],
  staticCss: youtubeCss,
  blockedRoutes: [
    {
      ruleKey: 'redirect_shorts_to_watch',
      pattern: SHORTS_PATH_PATTERN,
      defaultTarget: '/feed/subscriptions',
      contentType: 'redirect',
      resolveTarget(currentUrl, state) {
        const match = SHORTS_PATH_PATTERN.exec(currentUrl.pathname);
        const videoId = match?.[1];
        if (videoId) {
          return `/watch?v=${videoId}`;
        }
        return state.defaultRedirects.youtube ?? '/feed/subscriptions';
      },
    },
  ],
  domTargets: [
    {
      ruleKey: 'hide_shorts_home',
      selector:
        'ytd-browse[page-subtype="home"] ytd-reel-shelf-renderer, ytd-browse[page-subtype="home"] ytd-rich-shelf-renderer[is-shorts], ytd-browse[page-subtype="home"] grid-shelf-view-model:has(a[href*="/shorts/"])',
      usePlaceholder: true,
      placeholderLabel: 'Shorts',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_shorts_subscriptions',
      selector:
        'ytd-browse[page-subtype="subscriptions"] ytd-reel-shelf-renderer, ytd-browse[page-subtype="subscriptions"] ytd-rich-shelf-renderer[is-shorts], ytd-browse[page-subtype="subscriptions"] ytd-rich-item-renderer:has(a[href*="/shorts/"]), ytd-browse[page-subtype="subscriptions"] ytd-grid-video-renderer:has(a[href*="/shorts/"]), ytd-browse[page-subtype="subscriptions"] ytd-video-renderer:has(a[href*="/shorts/"])',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_shorts_search',
      selector:
        'ytd-search ytd-reel-shelf-renderer, ytd-search grid-shelf-view-model:has(a[href*="/shorts/"]), ytd-search ytd-video-renderer:has(a[href*="/shorts/"])',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_shorts_channel',
      selector:
        'ytd-browse[page-subtype="channels"] ytd-reel-shelf-renderer, ytd-browse[page-subtype="channels"] ytd-rich-shelf-renderer[is-shorts], ytd-browse[page-subtype="channels"] ytd-rich-item-renderer:has(a[href*="/shorts/"]), ytd-browse[page-subtype="channels"] ytd-grid-video-renderer:has(a[href*="/shorts/"])',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_mixes',
      selector:
        'ytd-radio-renderer, ytd-compact-radio-renderer, ytd-rich-item-renderer:has(a[href*="list=RD"]), ytd-video-renderer:has(a[href*="list=RD"])',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_playables',
      selector: 'ytd-rich-section-renderer:has(a[href^="/playables"])',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_breaking_news',
      selector: 'ytd-rich-shelf-renderer[is-news-shelf]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_merch_shelf',
      selector:
        'ytd-merch-shelf-renderer, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-promoted-sparkles-web-renderer',
      contentType: 'ads',
    },
    {
      ruleKey: 'hide_watch_sidebar',
      selector:
        'ytd-watch-flexy #secondary #related, ytd-watch-flexy ytd-watch-next-secondary-results-renderer',
      contentType: 'recommendations',
    },
  ],
};
