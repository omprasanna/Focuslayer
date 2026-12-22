import { resolveRuleValue } from '../storage/switchRegistry.ts';
import instagramCss from './instagram.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-instagram-route';
const STORIES_ATTR = 'data-fl-ig-stories-tray';
const REEL_CARD_ATTR = 'data-fl-ig-reel-card';
const SUGGESTED_POST_ATTR = 'data-fl-ig-suggested-post';
const SUGGESTED_ACCOUNTS_ATTR = 'data-fl-ig-suggested-accounts';
const EXPLORE_GRID_ATTR = 'data-fl-ig-explore-grid';
const LIKE_COUNT_ATTR = 'data-fl-ig-like-count';
const FOLLOWER_COUNT_ATTR = 'data-fl-ig-follower-count';
const COMMENTS_ATTR = 'data-fl-ig-comments';

const SUGGESTED_POST_LABEL_PATTERN =
  /^(Suggested for you|Suggested posts?|Recommended for you|Because you (watched|liked|follow).*|Popular with.*)$/i;
const SUGGESTED_DIVIDER_PATTERN = /^(Suggested Posts?|Suggested for you)$/i;
const SUGGESTED_ACCOUNTS_PATTERN =
  /^(Suggested for you|Similar accounts|Suggested accounts|Discover people)$/i;
const LIKE_COUNT_TEXT_PATTERN =
  /^([\d.,]+\s*[kmb]?\s+(likes?|views?|plays?)|Liked by\b.+\band\s+([\d.,]+\s*[kmb]?\s+)?others?)$/i;
const COMPACT_NUMBER_PATTERN = /^[\d.,]+\s*[kmb]?$/i;
const FOLLOWER_COUNT_TEXT_PATTERN =
  /^([\d.,]+\s*[kmb]?\s+(followers?|following)|Followed by\b.+\+\s*[\d.,]+\s*[kmb]?\s+more)$/i;
const VIEW_COMMENTS_PATTERN =
  /^View\s+(all\s+)?([\d.,]+\s*[kmb]?\s+)?comments?$/i;

function resolveInstagramRoute(pathname: string, search: string = ''): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '') {
    return new URLSearchParams(search).get('variant') === 'following'
      ? 'following'
      : 'home';
  }
  if (/^\/explore\/people(\/|$)/.test(lower)) return 'explore-people';
  if (/^\/explore(\/|$)/.test(lower)) return 'explore';
  if (/^\/reels?(\/|$)/.test(lower)) return 'reels';
  if (/^\/direct(\/|$)/.test(lower)) return 'direct';
  return 'other';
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

function getScopedRoots(
  scope: Element,
  context: SiteProcessorContext,
): Element[] {
  if (context.isFullScan) return [scope];
  const matched: Element[] = [];
  for (const root of context.roots) {
    if (root === scope || root.contains(scope)) {
      return [scope];
    }
    if (scope.contains(root)) {
      matched.push(root);
    }
  }
  return matched;
}

function hasSuggestedHeader(article: Element): boolean {
  const prev = article.previousElementSibling;
  if (prev && !prev.matches('article')) {
    const prevText = (prev.textContent ?? '').trim();
    if (prevText.length > 0 && prevText.length <= 60 && SUGGESTED_DIVIDER_PATTERN.test(prevText)) {
      return true;
    }
  }

  const spans = article.querySelectorAll('span, h2, h3, div');
  for (const el of spans) {
    if (el.children.length > 0) continue;
    if (
      el.closest(
        '[data-testid="post-caption"], ul[data-testid="post-comments"], [data-fl-ig-comments="true"]',
      )
    ) {
      continue;
    }
    const text = (el.textContent ?? '').trim();
    if (text.length > 0 && text.length <= 80 && SUGGESTED_POST_LABEL_PATTERN.test(text)) {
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

function clearAttr(doc: Document, attr: string): void {
  for (const el of doc.querySelectorAll(`[${attr}]`)) {
    el.removeAttribute(attr);
  }
}

const LIKE_ACTION_LABEL_PATTERN = /^(Like|Unlike|Repost|Share|Share Post)$/i;
const COMMENT_ACTION_LABEL_PATTERN = /^Comment$/i;

function isCompactMetricElement(el: Element): boolean {
  if (!el.matches('span, a, button, div')) return false;
  if (el.matches('svg, time') || el.querySelector('svg, time') || el.closest('svg, time')) {
    return false;
  }
  const text = (el.textContent ?? '').trim();
  return text.length > 0 && text.length <= 16 && COMPACT_NUMBER_PATTERN.test(text);
}

function getActionIconRoots(
  scope: Element,
  scopedRoots: Element[],
  isFullScan: boolean,
): Element[] {
  if (isFullScan) return [scope];
  const resolved = new Set<Element>();
  for (const root of scopedRoots) {
    const article = root.closest('article');
    if (article && scope.contains(article)) {
      resolved.add(article);
      continue;
    }
    if (
      root.parentElement &&
      root.parentElement !== scope &&
      scope.contains(root.parentElement) &&
      !root.querySelector('svg')
    ) {
      resolved.add(root.parentElement);
    } else {
      resolved.add(root);
    }
  }
  return [...resolved];
}

function findActionIconAnchors(
  roots: ReadonlyArray<Element>,
  labelPattern: RegExp,
): Element[] {
  const anchors = new Set<Element>();

  for (const el of queryMatchingElements(
    roots,
    'svg[aria-label], button[aria-label], [role="button"][aria-label]',
  )) {
    if (el.closest('nav, [role="navigation"]')) continue;
    const label = (el.getAttribute('aria-label') ?? '').trim();
    if (labelPattern.test(label)) {
      anchors.add(el);
    }
  }

  for (const title of queryMatchingElements(roots, 'svg title')) {
    const text = (title.textContent ?? '').trim();
    if (!labelPattern.test(text)) continue;
    const svg = title.closest('svg');
    if (!svg || svg.closest('nav, [role="navigation"]')) continue;
    anchors.add(svg);
  }

  return [...anchors];
}

function findInlineMetricCountNodes(anchor: Element, stopScope: Element): Element[] {
  const matched = new Set<Element>();
  let current: Element | null = anchor;

  for (let level = 0; level < 4 && current; level += 1) {
    if (
      current === stopScope ||
      current.matches('article, section, header, nav, [role="navigation"]')
    ) {
      break;
    }

    // Never climb into a shared row container holding multiple action icons
    if (current.querySelectorAll('svg').length > 1) {
      break;
    }

    // 1. Check inside this single-icon group for compact non-SVG metric leaves
    for (const leaf of current.querySelectorAll('span, div, a, button')) {
      if (leaf.children.length > 0) continue;
      if (
        leaf.closest(
          'svg, time, [data-testid="post-caption"], ul[data-testid="post-comments"]',
        )
      ) {
        continue;
      }
      const text = (leaf.textContent ?? '').trim();
      if (text.length === 0 || text.length > 16 || !COMPACT_NUMBER_PATTERN.test(text)) {
        continue;
      }
      // Lift to the highest non-SVG wrapper inside this single-icon group holding only this count
      let target: Element = leaf;
      let parent = target.parentElement;
      while (
        parent &&
        parent !== current &&
        parent.matches('span, div, a, button') &&
        !parent.querySelector('svg, time') &&
        (parent.textContent ?? '').trim() === text
      ) {
        target = parent;
        parent = target.parentElement;
      }
      if (!target.querySelector('svg') && !target.matches('svg')) {
        matched.add(target);
      }
    }

    // 2. Check up to 2 following siblings; stop immediately on the next icon container
    let sib = current.nextElementSibling;
    for (let i = 0; i < 2 && sib; i += 1) {
      if (sib.matches('svg') || sib.querySelector('svg')) {
        break;
      }
      if (isCompactMetricElement(sib)) {
        matched.add(sib);
      }
      sib = sib.nextElementSibling;
    }

    current = current.parentElement;
  }

  return [...matched];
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

function handleExploreGrid(context: SiteProcessorContext): void {
  const { doc, win, state, silenceMedia, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_explore_grid')) return;
  if (resolveInstagramRoute(win.location.pathname, win.location.search) !== 'explore') {
    return;
  }

  const main = doc.querySelector('main, [role="main"]');
  if (!main) return;
  const scopedRoots = getScopedRoots(main, context);
  if (scopedRoots.length === 0) return;

  let hidden = 0;
  const mediaLinks = queryMatchingElements(
    scopedRoots,
    'a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]',
  );

  for (const link of mediaLinks) {
    if (link.closest('nav, [role="navigation"], [role="search"]')) continue;

    // Walk up only while container holds no search input and is not <main> itself
    let tile: Element = link;
    if (
      tile.parentElement &&
      tile.parentElement !== main &&
      !tile.parentElement.querySelector('input[type="search"], input[placeholder*="Search" i]') &&
      tile.parentElement.querySelectorAll('a[href*="/p/"], a[href*="/reel/"], a[href*="/reels/"]').length === 1
    ) {
      tile = tile.parentElement;
    }

    if (tile.getAttribute(EXPLORE_GRID_ATTR) !== 'true') {
      tile.setAttribute(EXPLORE_GRID_ATTR, 'true');
      if (markCounted(tile, 'hide_explore_grid')) {
        hidden += 1;
      }
    }
    silenceMedia(tile);
  }

  if (hidden > 0) {
    recordHidden('recommendations', hidden);
  }
}

function handleSuggestedFeedDivider(context: SiteProcessorContext): void {
  const { doc, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_suggested_posts')) return;

  const main = doc.querySelector('main, [role="main"]');
  if (!main) return;
  const scopedRoots = getScopedRoots(main, context);
  if (scopedRoots.length === 0) return;

  let hidden = 0;
  const dividers = new Set<Element>();

  // Include already-marked dividers so newly appended <article> siblings still collapse
  for (const existing of main.querySelectorAll(
    `[${SUGGESTED_POST_ATTR}="true"]:not(article)`,
  )) {
    dividers.add(existing);
  }

  const candidates = queryMatchingElements(
    scopedRoots,
    'span, h2, h3, h4, div',
  );
  for (const el of candidates) {
    if (el.children.length > 0) continue;
    if (el.closest('article, nav, [role="navigation"], header')) continue;
    const text = (el.textContent ?? '').trim();
    if (text.length === 0 || text.length > 48) continue;
    if (!SUGGESTED_DIVIDER_PATTERN.test(text)) continue;

    // Walk up to the divider slot directly sitting among <article> siblings
    let divider: Element = el;
    while (
      divider.parentElement &&
      divider.parentElement !== main &&
      !divider.parentElement.querySelector('article')
    ) {
      const parentText = (divider.parentElement.textContent ?? '').trim();
      if (parentText.length > 120) break;
      divider = divider.parentElement;
    }

    const parent = divider.parentElement;
    if (!parent || !parent.querySelector('article')) continue;

    if (divider.getAttribute(SUGGESTED_POST_ATTR) !== 'true') {
      divider.setAttribute(SUGGESTED_POST_ATTR, 'true');
    }
    dividers.add(divider);
  }

  for (const divider of dividers) {
    // Collapse every <article> after the divider in the same feed container
    let sibling: Element | null = divider.nextElementSibling;
    while (sibling) {
      const articles: Element[] = [];
      if (sibling.matches('article')) articles.push(sibling);
      for (const art of sibling.querySelectorAll('article')) articles.push(art);

      for (const article of articles) {
        article.setAttribute(SUGGESTED_POST_ATTR, 'true');
        const collapsed = collapseElement(article as HTMLElement, {
          ruleKey: 'hide_suggested_posts',
          contentType: 'recommendations',
          label: 'Suggested post',
        });
        if (collapsed && markCounted(article, 'hide_suggested_posts')) {
          hidden += 1;
        }
      }
      sibling = sibling.nextElementSibling;
    }
  }

  if (hidden > 0) {
    recordHidden('recommendations', hidden);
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

  let hidden = 0;
  const scanRoots: ReadonlyArray<Document | Element> = context.isFullScan
    ? [doc]
    : context.roots;

  // 1. Legacy <aside>/<section> blocks (nested aside inside section counts once)
  const sidebarBlocks = queryMatchingElements(scanRoots, 'aside, section');
  for (const block of sidebarBlocks) {
    if (block.closest('article')) continue;
    if (block.parentElement?.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    if (block.querySelector('main, article')) continue;
    const heading = block.querySelector('h2, h3, span');
    const text = (heading?.textContent ?? '').trim();
    if (!SUGGESTED_ACCOUNTS_PATTERN.test(text)) continue;

    block.setAttribute(SUGGESTED_ACCOUNTS_ATTR, 'true');
    if (markCounted(block, 'hide_suggested_accounts')) {
      hidden += 1;
    }
  }

  // 2. Modern Comet <div> sidebar/carousel widgets anchored by /explore/people/ ("See All")
  const findWidgetContainer = (anchor: Element): Element | null => {
    let current: Element = anchor;
    let best: Element | null = null;
    while (current.parentElement && current.parentElement !== doc.body) {
      const parent = current.parentElement;
      if (
        parent.matches('main, [role="main"], nav, [role="navigation"], article') ||
        parent.querySelector('main, article, nav, [role="navigation"]') !== null
      ) {
        break;
      }
      if (parent.getAttribute('id') === 'mount_0_0_root') {
        break;
      }
      current = parent;
      const text = (current.textContent ?? '').trim();
      const hasSeeAll =
        current.querySelector('a[href^="/explore/people"]') !== null;
      const hasFollow = [...current.querySelectorAll('button, a')].some((b) =>
        /^Follow$/i.test((b.textContent ?? '').trim()),
      );
      if ((hasSeeAll || hasFollow) && text.length > 0 && text.length <= 2000) {
        best = current;
        if (hasFollow && hasSeeAll) {
          return current;
        }
        if (hasFollow) {
          return current;
        }
      }
    }
    return best;
  };

  for (const link of queryMatchingElements(
    scanRoots,
    'a[href="/explore/people/"], a[href^="/explore/people"]',
  )) {
    if (link.closest('main, article, nav, [role="navigation"]')) continue;
    if (link.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    const widget = findWidgetContainer(link);
    if (!widget || widget.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    widget.setAttribute(SUGGESTED_ACCOUNTS_ATTR, 'true');
    if (markCounted(widget, 'hide_suggested_accounts')) {
      hidden += 1;
    }
  }

  // 3. Modern Comet <div> widgets headed by "Suggested for you" / "Similar accounts"
  for (const node of queryMatchingElements(scanRoots, 'span, h2, h3, div')) {
    if (node.children.length > 0) continue;
    if (node.closest('article, nav, [role="navigation"], [role="dialog"]')) continue;
    if (node.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    const text = (node.textContent ?? '').trim();
    if (!SUGGESTED_ACCOUNTS_PATTERN.test(text)) continue;

    const widget = findWidgetContainer(node);
    if (!widget || widget.closest(`[${SUGGESTED_ACCOUNTS_ATTR}]`)) continue;
    if (widget.querySelector('main, article, nav')) continue;
    widget.setAttribute(SUGGESTED_ACCOUNTS_ATTR, 'true');
    if (markCounted(widget, 'hide_suggested_accounts')) {
      hidden += 1;
    }
  }

  if (hidden > 0) {
    recordHidden('recommendations', hidden);
  }
}

function handleLikeCounts(context: SiteProcessorContext): void {
  const { doc, win, state } = context;
  if (resolveInstagramRoute(win.location.pathname, win.location.search) === 'direct') {
    return;
  }
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_like_counts')) return;

  const scopes = doc.querySelectorAll('main, [role="main"], [role="dialog"]');
  for (const scope of scopes) {
    const scopedRoots = getScopedRoots(scope, context);
    if (scopedRoots.length === 0) continue;

    for (const link of queryMatchingElements(scopedRoots, 'a[href*="/liked_by/"]')) {
      if (link.closest('nav, [role="navigation"]')) continue;
      link.setAttribute(LIKE_COUNT_ATTR, 'true');
    }

    for (const node of queryMatchingElements(scopedRoots, 'span, a, button, div')) {
      if (node.children.length > 0) continue;
      if (
        node.closest(
          `nav, [role="navigation"], [data-testid="post-caption"], ul[data-testid="post-comments"], [${LIKE_COUNT_ATTR}="true"]`,
        )
      ) {
        continue;
      }
      const text = (node.textContent ?? '').trim();
      if (text.length === 0 || text.length > 90) continue;
      if (!LIKE_COUNT_TEXT_PATTERN.test(text)) continue;

      const wrapper = node.closest('a, button, span[role="button"]');
      if (
        wrapper &&
        scope.contains(wrapper) &&
        (wrapper.textContent ?? '').trim().length <= 100
      ) {
        wrapper.setAttribute(LIKE_COUNT_ATTR, 'true');
      } else {
        node.setAttribute(LIKE_COUNT_ATTR, 'true');
      }
    }

    const iconRoots = getActionIconRoots(scope, scopedRoots, context.isFullScan);
    for (const anchor of findActionIconAnchors(iconRoots, LIKE_ACTION_LABEL_PATTERN)) {
      for (const countEl of findInlineMetricCountNodes(anchor, scope)) {
        countEl.setAttribute(LIKE_COUNT_ATTR, 'true');
      }
    }
  }
}

function handleFollowerCounts(context: SiteProcessorContext): void {
  const { doc, state } = context;
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_follower_counts')) return;

  const headers = doc.querySelectorAll('main header, [role="main"] header');
  for (const header of headers) {
    if (header.closest('article')) continue;
    const scopedRoots = getScopedRoots(header, context);
    if (scopedRoots.length === 0) continue;

    for (const link of queryMatchingElements(
      scopedRoots,
      'a[href*="/followers/"], a[href*="/following/"]',
    )) {
      link.setAttribute(FOLLOWER_COUNT_ATTR, 'true');
    }

    for (const node of queryMatchingElements(
      scopedRoots,
      'li, button, a, span, div',
    )) {
      if (node.closest(`[${FOLLOWER_COUNT_ATTR}="true"]`)) continue;
      if (node.querySelector('h1')) continue;
      const text = (node.textContent ?? '').trim();
      if (text.length === 0 || text.length > 60) continue;
      if (!FOLLOWER_COUNT_TEXT_PATTERN.test(text)) continue;

      // Prefer compact leaf/stat element rather than a full header wrapper
      if (node.children.length > 0 && !node.matches('li, a, button')) continue;
      node.setAttribute(FOLLOWER_COUNT_ATTR, 'true');
    }
  }
}

function handleComments(context: SiteProcessorContext): void {
  const { doc, win, state } = context;
  if (resolveInstagramRoute(win.location.pathname, win.location.search) === 'direct') {
    return;
  }
  if (!resolveRuleValue(state.rules, 'instagram', 'hide_comments')) return;

  const scopes = doc.querySelectorAll('main, [role="main"], [role="dialog"]');
  for (const scope of scopes) {
    const scopedRoots = getScopedRoots(scope, context);
    if (scopedRoots.length === 0) continue;

    // 1. "Add a comment..." forms
    for (const form of queryMatchingElements(scopedRoots, 'form')) {
      if (
        form.querySelector(
          'textarea[aria-label*="comment" i], textarea[placeholder*="comment" i], input[placeholder*="comment" i]',
        )
      ) {
        form.setAttribute(COMMENTS_ATTR, 'true');
      }
    }

    // 2. "View all N comments" / "View 1 comment" links/buttons
    for (const node of queryMatchingElements(scopedRoots, 'a, button, span, div')) {
      if (node.children.length > 0) continue;
      if (node.closest(`nav, [role="navigation"], header, [${COMMENTS_ATTR}="true"]`)) {
        continue;
      }
      const text = (node.textContent ?? '').trim();
      if (text.length === 0 || text.length > 60) continue;
      if (!VIEW_COMMENTS_PATTERN.test(text)) continue;

      const wrapper = node.closest('a, button, [role="button"]');
      if (wrapper && scope.contains(wrapper) && (wrapper.textContent ?? '').trim().length <= 60) {
        wrapper.setAttribute(COMMENTS_ATTR, 'true');
      } else {
        node.setAttribute(COMMENTS_ATTR, 'true');
      }
    }

    // 3. Comment lists containing "Reply" buttons (never touching header, nav, or main video media)
    for (const list of queryMatchingElements(scopedRoots, 'ul')) {
      if (list.closest(`header, nav, [role="navigation"], [${COMMENTS_ATTR}="true"]`)) {
        continue;
      }
      if (list.querySelector('video')) continue;
      const hasReplyButton = [...list.querySelectorAll('button, span, a')].some(
        (el) => el.children.length === 0 && /^Reply$/i.test((el.textContent ?? '').trim()),
      );
      if (hasReplyButton) {
        list.setAttribute(COMMENTS_ATTR, 'true');
      }
    }

    // 4. Numeric comment count nodes next to/inside Comment action icon
    const iconRoots = getActionIconRoots(scope, scopedRoots, context.isFullScan);
    for (const anchor of findActionIconAnchors(iconRoots, COMMENT_ACTION_LABEL_PATTERN)) {
      for (const countEl of findInlineMetricCountNodes(anchor, scope)) {
        countEl.setAttribute(COMMENTS_ATTR, 'true');
      }
    }
  }
}

/**
 * Full Instagram site adapter mapped 1:1 to `PLATFORM_SWITCHES.instagram`
 * (16 switches), supporting both legacy and 2025/2026 Comet layouts, using
 * scroll-safe placeholders for virtualized Reels/Stories/Suggested posts, and
 * preserving Create/Post, DMs (`/direct/*`), and Insights in Creator Mode.
 */
export const instagramAdapter: SiteAdapter = {
  platform: 'instagram',
  hostnames: ['instagram.com'],
  containerSelectors: ['#mount_0_0_root'],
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
      hide_explore_grid: EXPLORE_GRID_ATTR,
      hide_like_counts: LIKE_COUNT_ATTR,
      hide_follower_counts: FOLLOWER_COUNT_ATTR,
      hide_comments: COMMENTS_ATTR,
    };
    const attr = attrByRule[ruleKey];
    if (attr) {
      clearAttr(doc, attr);
    }
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    for (const attr of [
      STORIES_ATTR,
      REEL_CARD_ATTR,
      SUGGESTED_POST_ATTR,
      SUGGESTED_ACCOUNTS_ATTR,
      EXPLORE_GRID_ATTR,
      LIKE_COUNT_ATTR,
      FOLLOWER_COUNT_ATTR,
      COMMENTS_ATTR,
    ]) {
      clearAttr(doc, attr);
    }
  },
  processDom(context) {
    context.doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveInstagramRoute(context.win.location.pathname, context.win.location.search),
    );
    handleStoriesTray(context);
    handleExploreGrid(context);
    handleSuggestedFeedDivider(context);
    handleFeedArticles(context);
    handleSuggestedAccounts(context);
    handleLikeCounts(context);
    handleFollowerCounts(context);
    handleComments(context);
  },
};
