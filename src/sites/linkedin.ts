import { resolveRuleValue } from '../storage/switchRegistry.ts';
import linkedinCss from './linkedin.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-linkedin-route';
const PROMOTED_ATTR = 'data-fl-li-promoted';
const SUGGESTED_ATTR = 'data-fl-li-suggested';

const UPDATE_SELECTOR = '.feed-shared-update-v2, [data-testid="feed-update"]';
const PROMOTED_PATTERN = /^Promoted$/i;
const SUGGESTED_PATTERN = /^(Suggested|Recommended for you)$/i;

function resolveLinkedInRoute(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || /^\/feed(\/|$)/.test(lower)) return 'feed';
  if (/^\/jobs(\/|$)/.test(lower)) return 'jobs';
  if (/^\/messaging(\/|$)/.test(lower)) return 'messaging';
  if (/^\/notifications(\/|$)/.test(lower)) return 'notifications';
  if (/^\/search(\/|$)/.test(lower)) return 'search';
  return 'other';
}

function hasMetadataLeafMatch(update: Element, pattern: RegExp): boolean {
  const nodes = update.querySelectorAll('span, div');
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    // Never match words inside the post description body or comment threads
    if (
      node.closest(
        '.feed-shared-update-v2__description, .update-components-text, [data-testid="post-text"], .comments-comments-list, .comments-comment-item',
      )
    ) {
      continue;
    }
    const text = (node.textContent ?? '').trim();
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function handleFeedUpdates(context: SiteProcessorContext): void {
  const { roots, state, collapseElement, markCounted, recordHidden } = context;
  const hidePromoted = resolveRuleValue(
    state.rules,
    'linkedin',
    'hide_promoted_posts',
  );
  const hideSuggested = resolveRuleValue(
    state.rules,
    'linkedin',
    'hide_suggested_posts',
  );
  if (!hidePromoted && !hideSuggested) return;

  let adsCount = 0;
  let recsCount = 0;

  for (const root of roots) {
    const updates: Element[] = [];
    if (root.matches(UPDATE_SELECTOR)) updates.push(root);
    for (const el of root.querySelectorAll(UPDATE_SELECTOR)) updates.push(el);

    for (const update of updates) {
      if (update.parentElement?.closest(UPDATE_SELECTOR)) continue;
      if (hidePromoted && hasMetadataLeafMatch(update, PROMOTED_PATTERN)) {
        update.setAttribute(PROMOTED_ATTR, 'true');
        const collapsed = collapseElement(update as HTMLElement, {
          ruleKey: 'hide_promoted_posts',
          contentType: 'ads',
          label: 'Promoted post',
        });
        if (collapsed && markCounted(update, 'hide_promoted_posts')) {
          adsCount += 1;
        }
        continue;
      }

      if (hideSuggested && hasMetadataLeafMatch(update, SUGGESTED_PATTERN)) {
        update.setAttribute(SUGGESTED_ATTR, 'true');
        const collapsed = collapseElement(update as HTMLElement, {
          ruleKey: 'hide_suggested_posts',
          contentType: 'recommendations',
          label: 'Suggested post',
        });
        if (collapsed && markCounted(update, 'hide_suggested_posts')) {
          recsCount += 1;
        }
      }
    }
  }

  if (adsCount > 0) recordHidden('ads', adsCount);
  if (recsCount > 0) recordHidden('recommendations', recsCount);
}

/**
 * Full LinkedIn site adapter mapped 1:1 to `PLATFORM_SWITCHES.linkedin`
 * (14 switches), strictly preserving Jobs, Messaging, Notifications, and Search.
 */
export const linkedinAdapter: SiteAdapter = {
  platform: 'linkedin',
  hostnames: ['linkedin.com'],
  containerSelectors: [
    'main.scaffold-layout__main',
    '.scaffold-finite-scroll__content',
    'main',
  ],
  staticCss: linkedinCss,
  blockedRoutes: [],
  domTargets: [
    {
      ruleKey: 'hide_linkedin_news',
      selector: '#feed-news-module, .news-module, [data-testid="linkedin-news"]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_puzzles',
      selector: '.games-entrypoints-module, [data-testid="linkedin-puzzles"]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_right_rail_ads',
      selector: '.ad-banner-container, [data-testid="right-rail-ad"]',
      contentType: 'ads',
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveLinkedInRoute(win.location.pathname),
    );
  },
  onStateApplied({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveLinkedInRoute(win.location.pathname),
    );
  },
  onRuleDisabled({ doc, ruleKey }) {
    if (ruleKey === 'hide_promoted_posts') {
      for (const el of doc.querySelectorAll(`[${PROMOTED_ATTR}]`)) {
        el.removeAttribute(PROMOTED_ATTR);
      }
    } else if (ruleKey === 'hide_suggested_posts') {
      for (const el of doc.querySelectorAll(`[${SUGGESTED_ATTR}]`)) {
        el.removeAttribute(SUGGESTED_ATTR);
      }
    }
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    for (const attr of [PROMOTED_ATTR, SUGGESTED_ATTR]) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  processDom(context) {
    handleFeedUpdates(context);
  },
};
