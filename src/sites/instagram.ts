import { resolveRuleValue } from '../storage/switchRegistry.ts';
import instagramCss from './instagram.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-instagram-route';
const STORIES_ATTR = 'data-fl-ig-stories-tray';
const REEL_CARD_ATTR = 'data-fl-ig-reel-card';
const SUGGESTED_POST_ATTR = 'data-fl-ig-suggested-post';
const SUGGESTED_ACCOUNTS_ATTR = 'data-fl-ig-suggested-accounts';

const SUGGESTED_POST_LABEL_PATTERN = /^(Suggested for you|Suggested posts?)$/i;

function resolveInstagramRoute(pathname: string, search: string = ''): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '') {
    return new URLSearchParams(search).get('variant') === 'following'
      ? 'following'
      : 'home';
  }
  if (/^\/explore(\/|$)/.test(lower)) return 'explore';
  if (/^\/reels?(\/|$)/.test(lower)) return 'reels';
  if (/^\/direct(\/|$)/.test(lower)) return 'direct';
  return 'other';
}

function hasSuggestedHeader(article: Element): boolean {
  const header = article.querySelector('header');
  const scope = header ?? article;
  const spans = scope.querySelectorAll('span, h2, h3');
  for (const el of spans) {
    if (el.children.length > 0) continue;
    if (el.closest('[data-testid="post-caption"], ul[data-testid="post-comments"]')) {
      continue;
    }
    const text = (el.textContent ?? '').trim();
    if (SUGGESTED_POST_LABEL_PATTERN.test(text)) {
      return true;
    }
  }
  return false;
}

function isReelFeedCard(article: Element): boolean {
  if (article.querySelector('a[href*="/reel/"], a[href*="/reels/"]')) {
    return true;
  }
  return article.querySelector('[aria-label*="Reel" i]') !== null;
}

function handleStoriesTray(context: SiteProcessorContext): void {
  const { roots, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_stories_tray')) return;

  const selector =
    '[aria-label="Stories"], [data-testid="stories-tray"], div[role="presentation"]:has(button[aria-label*="Story by" i])';
  let hidden = 0;

  for (const root of roots) {
    const candidates: Element[] = [];
    try {
      if (root.matches(selector)) candidates.push(root);
      for (const el of root.querySelectorAll(selector)) candidates.push(el);
    } catch {
      continue;
    }

    for (const el of candidates) {
      el.setAttribute(STORIES_ATTR, 'true');
      const collapsed = collapseElement(el as HTMLElement, {
        ruleKey: 'hide_stories_tray',
        contentType: 'stories',
        label: 'Stories',
      });
      if (collapsed && markCounted(el, 'hide_stories_tray')) {
        hidden += 1;
      }
    }
  }

  if (hidden > 0) {
    recordHidden('stories', hidden);
  }
}

function handleFeedArticles(context: SiteProcessorContext): void {
  const { roots, state, collapseElement, markCounted, recordHidden } = context;
  const hideReels = resolveRuleValue(state.rules, 'instagram', 'hide_reels_feed');
  const hideSuggested = resolveRuleValue(
    state.rules,
    'instagram',
    'hide_suggested_posts',
  );
  if (!hideReels && !hideSuggested) return;

  let reelsHidden = 0;
  let suggestedHidden = 0;

  for (const root of roots) {
    const articles: Element[] = [];
    if (root.matches('article')) articles.push(root);
    for (const el of root.querySelectorAll('article')) articles.push(el);

    for (const article of articles) {
      if (hideReels && isReelFeedCard(article)) {
        article.setAttribute(REEL_CARD_ATTR, 'true');
        const collapsed = collapseElement(article as HTMLElement, {
          ruleKey: 'hide_reels_feed',
          contentType: 'reels',
          label: 'Reel',
        });
        if (collapsed && markCounted(article, 'hide_reels_feed')) {
          reelsHidden += 1;
        }
        continue;
      }

      if (hideSuggested && hasSuggestedHeader(article)) {
        article.setAttribute(SUGGESTED_POST_ATTR, 'true');
        const collapsed = collapseElement(article as HTMLElement, {
          ruleKey: 'hide_suggested_posts',
          contentType: 'recommendations',
          label: 'Suggested post',
        });
        if (collapsed && markCounted(article, 'hide_suggested_posts')) {
          suggestedHidden += 1;
        }
      }
    }
  }

  if (reelsHidden > 0) recordHidden('reels', reelsHidden);
  if (suggestedHidden > 0) recordHidden('recommendations', suggestedHidden);
}

function handleSuggestedAccounts(context: SiteProcessorContext): void {
  const { doc, state, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_suggested_accounts')) {
    return;
  }

  const sidebarBlocks = doc.querySelectorAll('aside, section');
  let hidden = 0;
  for (const block of sidebarBlocks) {
    if (block.closest('article')) continue;
    if (block.parentElement?.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    if (block.querySelector('main, article')) continue;
    const heading = block.querySelector('h2, h3, span');
    const text = (heading?.textContent ?? '').trim();
    if (!/^Suggested for you$/i.test(text)) continue;

    block.setAttribute(SUGGESTED_ACCOUNTS_ATTR, 'true');
    if (markCounted(block, 'hide_suggested_accounts')) {
      hidden += 1;
    }
  }

  if (hidden > 0) {
    recordHidden('recommendations', hidden);
  }
}

/**
 * Full Instagram site adapter mapped 1:1 to `PLATFORM_SWITCHES.instagram`
 * (15 switches), using scroll-safe placeholders for virtualized Reels/Stories
 * and preserving Create/Post, DMs (`/direct/*`), and Insights in Creator Mode.
 */
export const instagramAdapter: SiteAdapter = {
  platform: 'instagram',
  hostnames: ['instagram.com'],
  containerSelectors: [
    'main[role="main"]',
    'section main',
    '#mount_0_0_root main',
    'main',
  ],
  staticCss: instagramCss,
  blockedRoutes: [
    {
      ruleKey: 'redirect_reels',
      pattern: /^\/reels?(\/|$)/i,
      defaultTarget: '/?variant=following',
      contentType: 'redirect',
    },
    {
      ruleKey: 'redirect_explore',
      pattern: /^\/explore(\/|$)/i,
      defaultTarget: '/?variant=following',
      contentType: 'redirect',
    },
  ],
  domTargets: [],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveInstagramRoute(win.location.pathname, win.location.search),
    );
  },
  onStateApplied({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveInstagramRoute(win.location.pathname, win.location.search),
    );
  },
  onRuleDisabled({ doc, ruleKey }) {
    const attrByRule: Record<string, string> = {
      hide_stories_tray: STORIES_ATTR,
      hide_reels_feed: REEL_CARD_ATTR,
      hide_suggested_posts: SUGGESTED_POST_ATTR,
      hide_suggested_accounts: SUGGESTED_ACCOUNTS_ATTR,
    };
    const attr = attrByRule[ruleKey];
    if (attr) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    for (const attr of [
      STORIES_ATTR,
      REEL_CARD_ATTR,
      SUGGESTED_POST_ATTR,
      SUGGESTED_ACCOUNTS_ATTR,
    ]) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  processDom(context) {
    handleStoriesTray(context);
    handleFeedArticles(context);
    handleSuggestedAccounts(context);
  },
};
