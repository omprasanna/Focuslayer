import { resolveRuleValue } from '../storage/switchRegistry.ts';
import tiktokCss from './tiktok.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-tiktok-route';
const FEED_VIDEO_CONTAINER_SELECTOR =
  '#main-content-homepage_hot, #main-content-homepage_follow, [data-e2e="recommend-list-item-container"]';

function resolveTikTokRoute(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || /^\/foryou\/?$/.test(lower)) return 'foryou';
  if (/^\/explore(\/|$)/.test(lower)) return 'explore';
  if (/^\/following(\/|$)/.test(lower)) return 'following';
  if (/^\/live(\/|$)/.test(lower)) return 'live';
  if (/^\/@[^/]+\/video\/\d+/.test(lower)) return 'video';
  if (/^\/search(\/|$)/.test(lower)) return 'search';
  if (/^\/(tiktokstudio|upload)(\/|$)/.test(lower)) return 'studio';
  return 'other';
}

function stopFeedAutoplayLoops(context: SiteProcessorContext): void {
  const { roots, state, isMediaUserAllowed } = context;
  if (!resolveRuleValue(state.rules, 'tiktok', 'stop_feed_autoplay_loop')) {
    return;
  }

  for (const root of roots) {
    const containers: Element[] = [];
    if (root.matches(FEED_VIDEO_CONTAINER_SELECTOR)) {
      containers.push(root);
    }
    for (const el of root.querySelectorAll(FEED_VIDEO_CONTAINER_SELECTOR)) {
      containers.push(el);
    }

    for (const container of containers) {
      const videos = container.querySelectorAll('video');
      for (const video of videos) {
        video.loop = false;
        video.autoplay = false;
        video.removeAttribute('loop');
        video.removeAttribute('autoplay');
        if (!isMediaUserAllowed(video)) {
          try {
            video.pause();
          } catch {
            // Ignore pause errors on detached or uninitialized media elements.
          }
        }
      }
    }
  }
}

/**
 * Full TikTok Web site adapter mapped 1:1 to `PLATFORM_SWITCHES.tiktok`
 * (13 switches), preserving direct video URLs, Search, and TikTok Studio /
 * Upload links.
 */
export const tiktokAdapter: SiteAdapter = {
  platform: 'tiktok',
  hostnames: ['tiktok.com'],
  containerSelectors: [
    '#main-content-homepage_hot',
    '#main-content-explore_page',
    'main',
    '#app',
  ],
  staticCss: tiktokCss,
  blockedRoutes: [
    {
      ruleKey: 'redirect_for_you',
      pattern: /^\/(foryou)?\/?$/i,
      defaultTarget: '/search',
      contentType: 'redirect',
      resolveTarget(_url, state) {
        if (state.defaultRedirects.tiktok) {
          return state.defaultRedirects.tiktok;
        }
        return state.activeMode === 'CREATOR'
          ? '/tiktokstudio/upload'
          : '/search';
      },
    },
    {
      ruleKey: 'hide_explore_feed',
      pattern: /^\/explore(\/|$)/i,
      defaultTarget: '/search',
      contentType: 'redirect',
    },
    {
      ruleKey: 'hide_live_streams',
      pattern: /^\/live(\/|$)/i,
      defaultTarget: '/search',
      contentType: 'redirect',
    },
  ],
  domTargets: [
    {
      ruleKey: 'hide_for_you_feed',
      selector: '[data-e2e="recommend-list-item-container"]',
      usePlaceholder: true,
      placeholderLabel: 'For You video',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_live_streams',
      selector: '[data-e2e="live-card"]',
      contentType: 'shorts',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_explore_feed',
      selector: '[data-e2e="explore-item-list"]',
      contentType: 'recommendations',
      containsMedia: true,
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveTikTokRoute(win.location.pathname),
    );
  },
  onStateApplied({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveTikTokRoute(win.location.pathname),
    );
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
  },
  processDom(context) {
    stopFeedAutoplayLoops(context);
  },
};
