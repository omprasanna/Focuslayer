import { resolveRuleValue } from '../storage/switchRegistry.ts';
import linkedinCss from './linkedin.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-linkedin-route';
const PROMOTED_ATTR = 'data-fl-li-promoted';
const SUGGESTED_ATTR = 'data-fl-li-suggested';
const FEED_ITEM_ATTR = 'data-fl-li-feed-item';
const SORT_ATTR = 'data-fl-li-sort';
const PREMIUM_ATTR = 'data-fl-li-premium';
const MSG_OVERLAY_ATTR = 'data-fl-li-msg-overlay';
const RIGHT_AD_ATTR = 'data-fl-li-right-ad';

const UPDATE_SELECTOR = [
  '.feed-shared-update-v2',
  '[data-testid="feed-update"]',
  '[data-view-name*="feed-full-update" i]',
  '[data-testid="mainFeed"] [role="listitem"]',
  '[data-component-type="LazyColumn"] [role="listitem"]',
].join(', ');

const SDUI_FEED_ITEM_SELECTOR = [
  '[data-testid="mainFeed"] [role="listitem"]',
  '[data-testid="mainFeed"] [data-view-name*="feed-full-update" i]',
  '[data-component-type="LazyColumn"] [role="listitem"]',
  '[aria-label^="Main Feed" i] [role="listitem"]',
  'main [data-view-name*="feed-full-update" i]',
  'main [data-urn*="urn:li:activity"]',
  'main [data-id*="urn:li:activity"]',
  'main .feed-shared-update-v2',
].join(', ');

const COMPOSER_SELECTOR =
  '[data-view-name*="share-box" i], [data-view-name*="create-post" i], .share-box-feed-entry__closed-share-box';

const PROMOTED_PATTERN = /^Promoted$/i;
const SUGGESTED_PATTERN = /^(Suggested|Recommended for you)$/i;
const SORT_BY_PATTERN = /^Sort by\s*:/i;
const PREMIUM_TEXT_PATTERN = /\b(Try|Activate|Reactivate)\s+Premium\b/i;
const COMPOSER_TEXT_PATTERN = /\bStart a post\b/i;
const RIGHT_AD_TEXT_PATTERN = /\b(See who's hiring|Get the latest jobs|Promoted)\b/i;

function resolveLinkedInRoute(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || /^\/feed(\/|$)/.test(lower)) return 'feed';
  if (/^\/jobs(\/|$)/.test(lower)) return 'jobs';
  if (/^\/messaging(\/|$)/.test(lower)) return 'messaging';
  if (/^\/notifications(\/|$)/.test(lower)) return 'notifications';
  if (/^\/search(\/|$)/.test(lower)) return 'search';
  return 'other';
}

function hasComposerContent(el: Element): boolean {
  if (el.matches(COMPOSER_SELECTOR) || el.querySelector(COMPOSER_SELECTOR)) {
    return true;
  }
  const text = (el.textContent ?? '').trim();
  if (text.length > 0 && text.length <= 400 && COMPOSER_TEXT_PATTERN.test(text)) {
    return true;
  }
  return false;
}

function isSortControlElement(el: Element): boolean {
  if (el.closest('nav, header, aside')) return false;
  const text = (el.textContent ?? '').trim();
  return text.length > 0 && text.length <= 60 && SORT_BY_PATTERN.test(text);
}

function queryMatchingElements(
  roots: ReadonlyArray<Document | Element>,
  selector: string,
): Element[] {
  const results: Element[] = [];
  for (const root of roots) {
    if (root instanceof Element && root.matches(selector)) {
      results.push(root);
    }
    for (const el of root.querySelectorAll(selector)) {
      results.push(el);
    }
  }
  return results;
}

function findCompactSortRow(doc: Document): Element | null {
  const cached = doc.querySelector(`[${SORT_ATTR}="true"]`);
  if (cached && cached.isConnected && !hasComposerContent(cached)) {
    return cached;
  }

  const main = doc.querySelector('main') ?? doc.body;
  if (!main) return null;

  const findIn = (selector: string): Element | null => {
    const candidates = main.querySelectorAll(selector);
    for (const el of candidates) {
      if (el.closest('nav, header, aside')) continue;
      if (el.closest(`[${FEED_ITEM_ATTR}="true"]`)) continue;
      const text = (el.textContent ?? '').trim();
      if (text.length === 0 || text.length > 48) continue;
      if (!SORT_BY_PATTERN.test(text)) continue;

      // Walk up while the element is still a compact sort bar row
      let row: Element = el;
      while (
        row.parentElement &&
        row.parentElement !== main &&
        row.parentElement !== doc.body &&
        !hasComposerContent(row.parentElement)
      ) {
        const parentText = (row.parentElement.textContent ?? '').trim();
        const parentChildCount = row.parentElement.children.length;
        if (parentText.length <= 60 && parentChildCount <= 3) {
          row = row.parentElement;
        } else {
          break;
        }
      }
      return row;
    }
    return null;
  };

  return findIn('button, [role="button"]') ?? findIn('div, span, p');
}

function clearAttr(doc: Document, attr: string): void {
  for (const el of doc.querySelectorAll(`[${attr}]`)) {
    el.removeAttribute(attr);
  }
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

function handleNewsFeed(context: SiteProcessorContext): void {
  const { doc, win, roots, isFullScan, state, markCounted, recordHidden } = context;
  const route = resolveLinkedInRoute(win.location.pathname);
  const hideFeed = resolveRuleValue(state.rules, 'linkedin', 'hide_news_feed');
  if (!hideFeed || route !== 'feed') return;

  let hiddenCount = 0;

  // 1. Direct SDUI & legacy feed item matches
  const scanRoots: ReadonlyArray<Document | Element> = isFullScan ? [doc] : roots;
  const directItems = queryMatchingElements(scanRoots, SDUI_FEED_ITEM_SELECTOR);
  for (const item of directItems) {
    if (item.closest('nav, header, aside')) continue;
    if (item.parentElement?.closest(`[${FEED_ITEM_ATTR}="true"]`)) continue;
    if (hasComposerContent(item)) continue;

    if (item.getAttribute(FEED_ITEM_ATTR) !== 'true') {
      item.setAttribute(FEED_ITEM_ATTR, 'true');
      if (markCounted(item, 'hide_news_feed')) {
        hiddenCount += 1;
      }
    }
  }

  // 2. Structural fallback for obfuscated React layouts without data-testid/data-view-name:
  //    Tag the "Sort by:" bar with SORT_ATTR (never FEED_ITEM_ATTR so subsequent passes
  //    continue locating it cleanly), and hide all following sibling feed blocks while
  //    keeping the "Start a post" composer and navigation untouched.
  const sortRow = findCompactSortRow(doc);
  if (sortRow) {
    if (!hasComposerContent(sortRow) && sortRow.getAttribute(SORT_ATTR) !== 'true') {
      sortRow.setAttribute(SORT_ATTR, 'true');
    }
    let sibling = sortRow.nextElementSibling;
    while (sibling) {
      if (
        !sibling.closest('nav, header, aside') &&
        !hasComposerContent(sibling) &&
        sibling.getAttribute(FEED_ITEM_ATTR) !== 'true'
      ) {
        sibling.setAttribute(FEED_ITEM_ATTR, 'true');
        if (markCounted(sibling, 'hide_news_feed')) {
          hiddenCount += 1;
        }
      }
      sibling = sibling.nextElementSibling;
    }
  }

  // 3. Secondary fallback for direct LazyColumn / mainFeed children that are not the composer
  const feedContainers = queryMatchingElements(
    scanRoots,
    '[data-testid="mainFeed"], [data-component-type="LazyColumn"]',
  );
  for (const container of feedContainers) {
    if (container.closest('nav, header, aside')) continue;
    if (hasComposerContent(container)) {
      for (const child of container.children) {
        if (
          !hasComposerContent(child) &&
          !child.matches('nav, header, aside') &&
          child.getAttribute(FEED_ITEM_ATTR) !== 'true'
        ) {
          child.setAttribute(FEED_ITEM_ATTR, 'true');
          if (markCounted(child, 'hide_news_feed')) {
            hiddenCount += 1;
          }
        }
      }
    }
  }

  if (hiddenCount > 0) {
    recordHidden('recommendations', hiddenCount);
  }
}

function handleFeedSort(context: SiteProcessorContext): void {
  const { doc, win, state } = context;
  const hideSort = resolveRuleValue(
    state.rules,
    'linkedin',
    'hide_feed_sort_algorithmic',
  );
  const hideFeed =
    resolveRuleValue(state.rules, 'linkedin', 'hide_news_feed') &&
    resolveLinkedInRoute(win.location.pathname) === 'feed';
  if (!hideSort && !hideFeed) return;

  const sortRow = findCompactSortRow(doc);
  if (sortRow && !hasComposerContent(sortRow)) {
    sortRow.setAttribute(SORT_ATTR, 'true');
  }
}

function handlePremiumAndOverlays(context: SiteProcessorContext): void {
  const { doc, win, roots, isFullScan, state } = context;
  const route = resolveLinkedInRoute(win.location.pathname);
  const scanRoots: ReadonlyArray<Document | Element> = isFullScan ? [doc] : roots;

  if (resolveRuleValue(state.rules, 'linkedin', 'hide_premium_upsells')) {
    const els = queryMatchingElements(scanRoots, 'a, button');
    for (const el of els) {
      if (el.getAttribute(PREMIUM_ATTR) === 'true') continue;
      if (el.closest('[data-fl-li-feed-item="true"], main .feed-shared-update-v2')) {
        continue;
      }
      const text = (el.textContent ?? '').trim();
      if (text.length > 0 && text.length <= 60 && PREMIUM_TEXT_PATTERN.test(text)) {
        el.setAttribute(PREMIUM_ATTR, 'true');
      }
    }
  }

  if (
    route !== 'messaging' &&
    resolveRuleValue(state.rules, 'linkedin', 'hide_messaging_overlay')
  ) {
    const asides = queryMatchingElements(
      scanRoots,
      'aside[aria-label*="Messaging" i], [data-testid*="msg-overlay" i], [data-view-name*="msg-overlay" i], [data-view-name*="messaging-drawer" i]',
    );
    for (const aside of asides) {
      if (aside.closest('main, nav, header')) continue;
      aside.setAttribute(MSG_OVERLAY_ATTR, 'true');
    }

    // Fallback for obfuscated bottom-right floating Messaging drawer outside <main>/<nav>/<header>
    const buttons = queryMatchingElements(scanRoots, 'button, header');
    for (const el of buttons) {
      if (el.closest('main, nav, [role="navigation"]')) continue;
      const text = (el.textContent ?? '').trim();
      if (!/^Messaging$/i.test(text)) continue;
      // Walk up a couple levels to the compact floating overlay container
      let container: Element | null = el;
      for (let i = 0; i < 4 && container?.parentElement; i += 1) {
        const parentEl: Element = container.parentElement;
        if (parentEl === doc.body || parentEl.classList.contains('application-outlet')) {
          break;
        }
        if (parentEl.querySelector('main, nav, a[href*="/jobs"]')) {
          break;
        }
        const parentTextLen = (parentEl.textContent ?? '').trim().length;
        if (parentTextLen > 120) break;
        container = parentEl;
      }
      if (container && !container.closest('main, nav, header') && !container.querySelector('a[href*="/jobs"]')) {
        container.setAttribute(MSG_OVERLAY_ATTR, 'true');
      }
    }
  }

  if (resolveRuleValue(state.rules, 'linkedin', 'hide_right_rail_ads')) {
    const adIframes = queryMatchingElements(
      scanRoots,
      'iframe[title*="advertisement" i], iframe[aria-label*="advertisement" i], iframe[data-ad-banner]',
    );
    for (const iframe of adIframes) {
      if (iframe.closest('nav, header')) continue;
      const card =
        iframe.closest('section, aside > div, [data-testid*="ad" i]') ?? iframe;
      if (!card.closest('nav, header')) {
        card.setAttribute(RIGHT_AD_ATTR, 'true');
      }
    }

    // Right-rail promotional cards inside <aside> (never touching nav or Jobs page)
    const asideCards = queryMatchingElements(
      scanRoots,
      'aside section, aside > div, aside > div > div',
    );
    for (const card of asideCards) {
      if (card.closest('nav, header')) continue;
      if (card.getAttribute(RIGHT_AD_ATTR) === 'true') continue;
      if (card.parentElement?.getAttribute(RIGHT_AD_ATTR) === 'true') continue;
      const text = (card.textContent ?? '').trim();
      if (
        text.length > 0 &&
        text.length <= 280 &&
        RIGHT_AD_TEXT_PATTERN.test(text) &&
        !card.querySelector('a[href*="/jobs/view/"], a[href="/jobs/"]')
      ) {
        card.setAttribute(RIGHT_AD_ATTR, 'true');
      }
    }
  }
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
      if (isSortControlElement(update) || hasComposerContent(update)) continue;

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
 * (14 switches), supporting both legacy Ember and 2025/2026 SDUI layouts
 * while strictly preserving Jobs, Messaging (/messaging/*), Notifications,
 * Search, and the post composer.
 */
export const linkedinAdapter: SiteAdapter = {
  platform: 'linkedin',
  hostnames: ['linkedin.com'],
  containerSelectors: ['.application-outlet', '#root'],
  staticCss: linkedinCss,
  blockedRoutes: [],
  domTargets: [
    {
      ruleKey: 'hide_linkedin_news',
      selector:
        '#feed-news-module, .news-module, [data-testid="linkedin-news"], [data-view-name*="news" i]:not([data-view-name*="newsletter" i])',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_puzzles',
      selector:
        '.games-entrypoints-module, [data-testid="linkedin-puzzles"], [data-view-name*="puzzle" i]',
      contentType: 'recommendations',
    },
    {
      ruleKey: 'hide_right_rail_ads',
      selector:
        '.ad-banner-container, [data-testid="right-rail-ad"], [data-view-name*="right-rail-ad" i]',
      contentType: 'ads',
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveLinkedInRoute(win.location.pathname),
    );
  },
  onStateApplied({ doc, win, state }) {
    const route = resolveLinkedInRoute(win.location.pathname);
    doc.documentElement?.setAttribute(ROUTE_ATTR, route);
    const keepSortHidden =
      resolveRuleValue(state.rules, 'linkedin', 'hide_feed_sort_algorithmic') ||
      (resolveRuleValue(state.rules, 'linkedin', 'hide_news_feed') &&
        route === 'feed');
    if (!keepSortHidden) {
      clearAttr(doc, SORT_ATTR);
    }
  },
  onRuleDisabled({ doc, ruleKey }) {
    if (ruleKey === 'hide_promoted_posts') {
      clearAttr(doc, PROMOTED_ATTR);
    } else if (ruleKey === 'hide_suggested_posts') {
      clearAttr(doc, SUGGESTED_ATTR);
    } else if (ruleKey === 'hide_news_feed') {
      clearAttr(doc, FEED_ITEM_ATTR);
    } else if (ruleKey === 'hide_premium_upsells') {
      clearAttr(doc, PREMIUM_ATTR);
    } else if (ruleKey === 'hide_messaging_overlay') {
      clearAttr(doc, MSG_OVERLAY_ATTR);
    } else if (ruleKey === 'hide_right_rail_ads') {
      clearAttr(doc, RIGHT_AD_ATTR);
    }
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    for (const attr of [
      PROMOTED_ATTR,
      SUGGESTED_ATTR,
      FEED_ITEM_ATTR,
      SORT_ATTR,
      PREMIUM_ATTR,
      MSG_OVERLAY_ATTR,
      RIGHT_AD_ATTR,
    ]) {
      clearAttr(doc, attr);
    }
  },
  processDom(context) {
    handleFeedSort(context);
    handleNewsFeed(context);
    handlePremiumAndOverlays(context);
    handleFeedUpdates(context);
  },
};
