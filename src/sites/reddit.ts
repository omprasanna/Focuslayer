import { resolveRuleValue } from '../storage/switchRegistry.ts';
import redditCss from './reddit.css?raw';
import type { SiteAdapter } from './types.ts';

const ROUTE_ATTR = 'data-fl-reddit-route';
const SHADOW_STYLE_ID = 'focuslayer-shreddit-metrics';
const SHREDDIT_METRIC_HOST_SELECTOR =
  'shreddit-post, shreddit-comment-action-row';

function resolveRedditRoute(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '/home' || lower === '/home/') {
    return 'home';
  }
  if (/^\/r\/popular(\/|$)/.test(lower)) {
    return 'popular';
  }
  if (/^\/r\/all(\/|$)/.test(lower)) {
    return 'all';
  }
  return 'other';
}

function buildShadowMetricCss(
  hideUpvotes: boolean,
  hideCommentCounts: boolean,
): string {
  const parts: string[] = [];
  if (hideUpvotes) {
    parts.push(
      '[data-testid="post-vote-score"], faceplate-number[number], span[slot="score"] { display: none !important; }',
    );
  }
  if (hideCommentCounts) {
    parts.push(
      '[name="comments-action-button"] faceplate-number, [name="comments-action-button"] span, [data-testid="comment-count"] { display: none !important; }',
    );
  }
  return parts.join('\n');
}

function syncShredditShadowStyles(
  doc: Document,
  roots: readonly Element[],
  hideUpvotes: boolean,
  hideCommentCounts: boolean,
): void {
  const cssText = buildShadowMetricCss(hideUpvotes, hideCommentCounts);

  const hosts = new Set<Element>();
  for (const root of roots) {
    if (root.matches(SHREDDIT_METRIC_HOST_SELECTOR)) {
      hosts.add(root);
    }
    for (const host of root.querySelectorAll(SHREDDIT_METRIC_HOST_SELECTOR)) {
      hosts.add(host);
    }
  }

  for (const host of hosts) {
    const shadow = host.shadowRoot;
    if (!shadow) continue;

    const existing = shadow.getElementById(SHADOW_STYLE_ID);
    if (!cssText) {
      existing?.remove();
      continue;
    }

    if (existing && existing.tagName === 'STYLE') {
      if (existing.textContent !== cssText) {
        existing.textContent = cssText;
      }
      continue;
    }

    const styleEl = doc.createElement('style');
    styleEl.id = SHADOW_STYLE_ID;
    styleEl.textContent = cssText;
    shadow.appendChild(styleEl);
  }
}

function removeAllShadowStyles(doc: Document): void {
  for (const host of doc.querySelectorAll(SHREDDIT_METRIC_HOST_SELECTOR)) {
    host.shadowRoot?.getElementById(SHADOW_STYLE_ID)?.remove();
  }
}

/**
 * Full Reddit site adapter supporting both modern Shreddit web components
 * (including open shadow-root metric hiding) and classic `www.reddit.com`
 * markup, mapped 1:1 to `PLATFORM_SWITCHES.reddit` (16 switches).
 */
export const redditAdapter: SiteAdapter = {
  platform: 'reddit',
  hostnames: ['reddit.com'],
  containerSelectors: [
    'shreddit-feed',
    'main#main-content',
    'shreddit-app main',
    'main',
  ],
  staticCss: redditCss,
  blockedRoutes: [
    {
      ruleKey: 'hide_popular_feed',
      pattern: /^\/r\/popular(\/|$)/i,
      defaultTarget: '/',
      contentType: 'redirect',
    },
    {
      ruleKey: 'hide_all_feed',
      pattern: /^\/r\/all(\/|$)/i,
      defaultTarget: '/',
      contentType: 'redirect',
    },
  ],
  domTargets: [
    {
      ruleKey: 'hide_promoted_posts',
      selector: 'shreddit-ad-post, [data-testid="promoted-post"], .promotedlink',
      usePlaceholder: true,
      placeholderLabel: 'Promoted post',
      contentType: 'ads',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_recommended_communities',
      selector:
        'shreddit-post[recommendation-source], shreddit-post[is-recommended]',
      usePlaceholder: true,
      placeholderLabel: 'Recommended post',
      contentType: 'recommendations',
      containsMedia: true,
    },
    {
      ruleKey: 'hide_recent_posts',
      selector: 'recent-posts, shreddit-recent-posts, [aria-label="Recent Posts"]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_trending_today',
      selector:
        'shreddit-gallery-carousel, community-highlight-carousel, [data-testid="trending-carousel"]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_related_answers',
      selector:
        'shreddit-related-posts, reddit-pdp-right-rail-post, shreddit-async-loader[bundlename*="related_posts"], shreddit-async-loader[bundlename*="answers"]',
      contentType: 'recommendations',
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveRedditRoute(win.location.pathname),
    );
  },
  onStateApplied({ doc, win, state }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveRedditRoute(win.location.pathname),
    );
    const root = doc.body ?? doc.documentElement;
    syncShredditShadowStyles(
      doc,
      root ? [root] : [],
      resolveRuleValue(state.rules, 'reddit', 'hide_upvotes'),
      resolveRuleValue(state.rules, 'reddit', 'hide_comment_counts'),
    );
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    removeAllShadowStyles(doc);
  },
  processDom({ doc, roots, state }) {
    const hideUpvotes = resolveRuleValue(state.rules, 'reddit', 'hide_upvotes');
    const hideCommentCounts = resolveRuleValue(
      state.rules,
      'reddit',
      'hide_comment_counts',
    );
    syncShredditShadowStyles(doc, roots, hideUpvotes, hideCommentCounts);
  },
};
