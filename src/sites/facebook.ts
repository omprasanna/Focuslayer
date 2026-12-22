import { resolveRuleValue } from '../storage/switchRegistry.ts';
import facebookCss from './facebook.css?raw';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';

const ROUTE_ATTR = 'data-fl-facebook-route';
const SPONSORED_ATTR = 'data-fl-fb-sponsored';
const REELS_UNIT_ATTR = 'data-fl-fb-reels-unit';
const WATCH_UNIT_ATTR = 'data-fl-fb-watch-unit';
const SUGGESTED_ATTR = 'data-fl-fb-suggested';
const PYMK_ATTR = 'data-fl-fb-pymk';
const GROUPS_DISCOVER_ATTR = 'data-fl-fb-groups-discover';
const NEWS_FEED_ATTR = 'data-fl-fb-news-feed';
const CONTACTS_ATTR = 'data-fl-fb-contacts';

const PRIMARY_FEED_UNIT_SELECTOR =
  '[data-pagelet^="FeedUnit"], [role="feed"] [role="article"]';
const FALLBACK_FEED_CHILD_SELECTOR = '[role="feed"] > div';
const composerAnchorCache = new WeakMap<Element, Element>();
const COMMENT_SCOPE_SELECTOR =
  '[aria-label*="Comment by" i], [data-testid="UFI2CommentsList"]';
const BODY_SCOPE_SELECTOR =
  '[data-ad-preview="message"], [data-ad-comet-preview="message"]';
const STORIES_SELECTOR =
  '[aria-label="Stories"], [data-pagelet="Stories"], [data-testid="stories-tray"], [data-fl-placeholder-rule="hide_stories_tray"]';
const EXPLICIT_REELS_SELECTOR =
  'div[aria-label="Reels"], div[aria-label="reel" i], [aria-label*="Reels and short videos" i], [data-pagelet*="Reels" i]';
const REELS_LINK_SELECTOR =
  'a[href*="/reel/"], a[href*="/reels/"], a[href*="/reel?"]';

const SPONSORED_TEXT_PATTERN = /^Sponsored$/i;
const SUGGESTED_TEXT_PATTERN = /^Suggested for you$/i;
const REELS_TEXT_PATTERN = /^(Reels|Reels and short videos)$/i;
const PYMK_TEXT_PATTERN = /People you may know/i;
const PYMK_EXACT_PATTERN = /^People you may know$/i;
const GROUPS_TEXT_PATTERN = /Suggested groups/i;
const GROUPS_DISCOVER_HEADING_PATTERN =
  /^(Suggested for you|Groups you might be interested in\.?|More suggestions|Suggested groups|Discover groups)$/i;
const GROUPS_NON_DISCOVER_HEADING_PATTERN =
  /^(Suggested groups|Groups you might be interested in\.?|Discover groups)$/i;
const CONTACTS_EXACT_PATTERN = /^Contacts$/i;
const NEWS_FEED_HEADING_PATTERN = /^News Feed posts$/i;
const COMPOSER_TEXT_PATTERN = /What's on your mind/i;
const NON_HOME_PATH_PATTERN =
  /^\/(groups|messages|events|saved|friends|notifications|settings|bookmarks|stories)(\/|$)/i;

function resolveFacebookRoute(pathname: string, doc?: Document): string {
  const lower = pathname.toLowerCase();
  if (
    lower === '/' ||
    lower === '' ||
    lower === '/home' ||
    lower === '/home.php' ||
    /^\/feeds(\/|$)/.test(lower)
  ) {
    return 'home';
  }
  if (/^\/watch(\/|$)/.test(lower)) return 'watch';
  if (/^\/marketplace(\/|$)/.test(lower)) return 'marketplace';
  if (/^\/gaming(\/|$)/.test(lower)) return 'gaming';
  if (/^\/reels?(\/|$)/.test(lower)) return 'reels';

  if (doc && !NON_HOME_PATH_PATTERN.test(lower)) {
    if (
      doc.querySelector(
        '[role="banner"] a[aria-label="Home"][aria-current="page"], [role="navigation"] a[aria-label="Home"][aria-current="page"]',
      )
    ) {
      return 'home';
    }
    const main = doc.querySelector('[role="main"]');
    if (main) {
      for (const heading of main.querySelectorAll('h1, h2, h3')) {
        if (NEWS_FEED_HEADING_PATTERN.test((heading.textContent ?? '').trim())) {
          return 'home';
        }
      }
    }
  }

  return 'other';
}

function hasHeaderLeafMatch(unit: Element, pattern: RegExp): boolean {
  const nodes = unit.querySelectorAll('span, a, h2, h3, h4');
  for (const node of nodes) {
    if (node.children.length > 0) continue;
    // Never match words inside user post bodies or comment threads
    if (node.closest(`${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`)) {
      continue;
    }
    const text = (node.textContent ?? '').trim();
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

function isSponsoredUnit(unit: Element): boolean {
  const sponsoredNodes = unit.querySelectorAll(
    'a[aria-label="Sponsored"], a[href*="/ads/about"], [data-testid="sponsored-label"]',
  );
  for (const node of sponsoredNodes) {
    if (node.closest(`${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`)) {
      continue;
    }
    return true;
  }
  return hasHeaderLeafMatch(unit, SPONSORED_TEXT_PATTERN);
}

function isReelsUnit(unit: Element): boolean {
  const reelNodes = unit.querySelectorAll(
    '[aria-label*="Reels" i], a[href*="/reel/"], a[href*="/reels/"], a[href*="/reel?"]',
  );
  for (const node of reelNodes) {
    if (node.closest(`${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`)) {
      continue;
    }
    return true;
  }
  return hasHeaderLeafMatch(unit, REELS_TEXT_PATTERN);
}

function isWatchVideoUnit(unit: Element): boolean {
  const watchNodes = unit.querySelectorAll(
    'a[href*="/watch/"], [aria-label*="Suggested videos" i]',
  );
  for (const node of watchNodes) {
    if (node.closest(`${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`)) {
      continue;
    }
    return true;
  }
  return false;
}

function isExcludedScope(el: Element): boolean {
  return (
    el.closest(
      `[role="banner"], [role="navigation"], [role="complementary"], ${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`,
    ) !== null
  );
}

function hasComposerContent(el: Element): boolean {
  if (el.querySelector('[aria-label*="Create a post" i]')) return true;
  for (const node of el.querySelectorAll('span, div, button')) {
    if (node.children.length > 0) continue;
    const text = (node.textContent ?? '').trim();
    if (text.length > 0 && text.length <= 80 && COMPOSER_TEXT_PATTERN.test(text)) {
      return true;
    }
  }
  return false;
}

function hasProfileHeaderContent(el: Element): boolean {
  if (el.querySelector('h1, [role="tablist"]')) return true;
  for (const node of el.querySelectorAll('a, button, span')) {
    if (node.children.length > 0) continue;
    const text = (node.textContent ?? '').trim();
    if (/^(Add to story|Edit profile)$/i.test(text)) {
      return true;
    }
  }
  return false;
}

function findEnclosingCard(
  start: Element,
  stopBoundary: Element,
  options: {
    hasContent: (el: Element) => boolean;
    forbid?: (el: Element) => boolean;
  },
): Element | null {
  let current: Element = start;
  let bestCandidate: Element | null = options.hasContent(start) ? start : null;

  while (current.parentElement && current.parentElement !== stopBoundary) {
    const parent = current.parentElement;
    if (
      parent.matches('[role="feed"], [role="main"], #mount_0_0_root, [role="complementary"]')
    ) {
      break;
    }
    if (options.forbid?.(parent)) {
      break;
    }
    if (
      parent.querySelectorAll('[data-pagelet^="FeedUnit"]').length > 1 ||
      parent.querySelectorAll('[role="article"]').length > 1
    ) {
      break;
    }
    current = parent;
    if (options.hasContent(current)) {
      bestCandidate = current;
      // Stop once we have the compact enclosing card/section (avoid climbing into full column)
      if (parent.children.length > 2) {
        const nextParent = parent.parentElement;
        if (
          !nextParent ||
          nextParent === stopBoundary ||
          options.forbid?.(nextParent)
        ) {
          break;
        }
      }
    }
  }

  return bestCandidate;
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

function findEnclosingReelsShelf(
  start: Element,
  main: Element,
): Element | null {
  const hasReelsMedia = (el: Element): boolean =>
    el.querySelector(
      `${REELS_LINK_SELECTOR}, video, [aria-label*="reel" i], [aria-label*="Next items" i]`,
    ) !== null;

  let current: Element = start;
  while (current.parentElement && current.parentElement !== main) {
    const parent = current.parentElement;
    if (
      parent.matches('[role="feed"], [role="main"], #mount_0_0_root') ||
      parent.querySelector(STORIES_SELECTOR) !== null ||
      hasProfileHeaderContent(parent) ||
      hasComposerContent(parent)
    ) {
      break;
    }
    // Stop before climbing into a container wrapping unrelated feed articles
    if (
      parent.querySelectorAll('[data-pagelet^="FeedUnit"]').length > 1 ||
      parent.querySelectorAll('[role="article"]').length > 1
    ) {
      break;
    }
    if (hasReelsMedia(current)) {
      // Climb if parent wraps solely this shelf header + carousel siblings
      const parentTextLen = (parent.textContent ?? '').trim().length;
      if (parent.children.length > 3 && parentTextLen > 1200) {
        break;
      }
      return current;
    }
    current = parent;
  }

  return hasReelsMedia(current) &&
    !current.matches('[role="feed"], [role="main"]') &&
    !hasProfileHeaderContent(current) &&
    !hasComposerContent(current)
    ? current
    : null;
}

function findEnclosingReelsCardForLink(
  link: Element,
  main: Element,
): Element | null {
  let current: Element = link;
  while (current.parentElement && current.parentElement !== main) {
    const parent = current.parentElement;
    if (parent.matches('[role="feed"], [role="main"], #mount_0_0_root')) {
      return current;
    }
    if (
      parent.querySelector(STORIES_SELECTOR) !== null ||
      hasProfileHeaderContent(parent) ||
      hasComposerContent(parent)
    ) {
      return current;
    }
    if (parent.matches('[data-pagelet^="FeedUnit"], [role="article"]')) {
      return parent;
    }
    if (
      parent.querySelectorAll('[data-pagelet^="FeedUnit"]').length > 1 ||
      parent.querySelectorAll('[role="article"]').length > 1
    ) {
      return current;
    }
    const parentHasReelsHeader = hasHeaderLeafMatch(parent, REELS_TEXT_PATTERN);
    if (!parentHasReelsHeader && parent.children.length > 3) {
      return current;
    }
    current = parent;
  }
  return current !== main &&
    !hasProfileHeaderContent(current) &&
    !hasComposerContent(current)
    ? current
    : null;
}

function markFeedColumnSiblingsAfterAnchor(
  anchor: Element,
  main: Element,
  silenceMedia: (el: Element) => void,
): number {
  let slot: Element = anchor;
  while (slot.parentElement && slot.parentElement !== main) {
    const parent = slot.parentElement;
    if (
      parent.querySelector('[role="navigation"], [role="complementary"], [role="banner"]')
    ) {
      break;
    }
    if (slot.nextElementSibling) {
      // Found a feed-column level with siblings below the Stories/composer slot
      let count = 0;
      let foundFeedLevel = false;
      let sibling: Element | null = slot.nextElementSibling;
      while (sibling) {
        if (
          !sibling.matches(STORIES_SELECTOR) &&
          !sibling.querySelector(STORIES_SELECTOR) &&
          !hasComposerContent(sibling) &&
          !sibling.matches('[role="navigation"], [role="complementary"], [role="banner"]')
        ) {
          foundFeedLevel = true;
          if (sibling.getAttribute(NEWS_FEED_ATTR) !== 'true') {
            sibling.setAttribute(NEWS_FEED_ATTR, 'true');
            count += 1;
          }
          silenceMedia(sibling);
        }
        sibling = sibling.nextElementSibling;
      }
      if (foundFeedLevel) return count;
    }
    slot = parent;
  }
  return 0;
}

function handleNewsFeedSection(context: SiteProcessorContext): void {
  const { doc, win, state, silenceMedia } = context;
  const route = resolveFacebookRoute(win.location.pathname, doc);
  if (route !== 'home') return;
  if (!resolveRuleValue(state.rules, 'facebook', 'hide_news_feed')) return;

  const main = doc.querySelector('[role="main"]');
  if (!main) return;
  const scopedMainRoots = getScopedRoots(main, context);
  if (scopedMainRoots.length === 0) return;

  // 1. Explicit "News Feed posts" heading detection
  for (const heading of queryMatchingElements(scopedMainRoots, 'h1, h2, h3')) {
    if (!NEWS_FEED_HEADING_PATTERN.test((heading.textContent ?? '').trim())) {
      continue;
    }
    const next = heading.nextElementSibling;
    if (next && !next.querySelector(STORIES_SELECTOR)) {
      next.setAttribute(NEWS_FEED_ATTR, 'true');
      silenceMedia(next);
    } else {
      const parent = heading.parentElement;
      if (
        parent &&
        parent !== main &&
        !parent.querySelector(STORIES_SELECTOR) &&
        !hasComposerContent(parent)
      ) {
        parent.setAttribute(NEWS_FEED_ATTR, 'true');
        silenceMedia(parent);
      }
    }
  }

  // 2. Structural fallback for Comet home feed middle column without [role="feed"] or heading:
  //    Hide all feed siblings immediately following the Stories tray or Composer slot inside [role="main"].
  const storiesAnchor = main.querySelector(STORIES_SELECTOR);
  if (storiesAnchor) {
    markFeedColumnSiblingsAfterAnchor(storiesAnchor, main, silenceMedia);
  }

  let composerAnchor: Element | null = null;
  const cachedComposer = composerAnchorCache.get(main);
  if (cachedComposer && cachedComposer.isConnected && main.contains(cachedComposer)) {
    composerAnchor = cachedComposer;
  } else {
    composerAnchor = main.querySelector('[aria-label*="Create a post" i]');
    if (!composerAnchor) {
      for (const node of queryMatchingElements(
        scopedMainRoots,
        'span, div, button',
      )) {
        if (node.children.length > 0) continue;
        const text = (node.textContent ?? '').trim();
        if (text.length > 0 && text.length <= 80 && COMPOSER_TEXT_PATTERN.test(text)) {
          composerAnchor = node;
          break;
        }
      }
    }
    if (composerAnchor) {
      composerAnchorCache.set(main, composerAnchor);
    }
  }
  if (composerAnchor) {
    markFeedColumnSiblingsAfterAnchor(composerAnchor, main, silenceMedia);
  }

  // 3. Individual FeedUnit / article posts inside [role="main"] (outside Stories/composer/comments)
  for (const post of queryMatchingElements(
    scopedMainRoots,
    '[data-pagelet^="FeedUnit"], [role="article"]',
  )) {
    if (post.closest(`${STORIES_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}`)) continue;
    if (post.closest('[role="navigation"], [role="complementary"], [role="banner"]')) {
      continue;
    }
    if (hasComposerContent(post)) continue;
    if (post.getAttribute(NEWS_FEED_ATTR) !== 'true') {
      post.setAttribute(NEWS_FEED_ATTR, 'true');
    }
    silenceMedia(post);
  }
}

function handleStandaloneReelsShelves(context: SiteProcessorContext): void {
  const { doc, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'facebook', 'hide_reels_feed')) return;

  const main = doc.querySelector('[role="main"]');
  if (!main) return;
  const scopedRoots = getScopedRoots(main, context);
  if (scopedRoots.length === 0) return;

  const targets = new Set<Element>();

  // 1. Explicit Comet Reels containers
  for (const el of queryMatchingElements(scopedRoots, EXPLICIT_REELS_SELECTOR)) {
    if (isExcludedScope(el)) continue;
    if (el.closest(STORIES_SELECTOR)) continue;
    targets.add(el);
  }

  // 2. Plain <div> Comet shelves headed by "Reels" / "Reels and short videos"
  for (const node of queryMatchingElements(scopedRoots, 'span, h2, h3, h4')) {
    if (node.children.length > 0) continue;
    if (isExcludedScope(node)) continue;
    if (node.closest(STORIES_SELECTOR)) continue;
    if (!REELS_TEXT_PATTERN.test((node.textContent ?? '').trim())) continue;

    const shelf = findEnclosingReelsShelf(node, main);
    if (shelf) {
      targets.add(shelf);
    }
  }

  // 3. Standalone /reel/ links inside [role="main"] outside post bodies/comments/tabs
  for (const link of queryMatchingElements(scopedRoots, REELS_LINK_SELECTOR)) {
    if (isExcludedScope(link)) continue;
    if (link.closest('[role="tablist"], [role="tab"]')) continue;
    if (link.closest(STORIES_SELECTOR)) continue;
    if (link.closest('[data-fl-placeholder-host="true"]')) continue;
    const card = findEnclosingReelsCardForLink(link, main);
    if (card) {
      targets.add(card);
    }
  }

  let reelsCount = 0;
  for (const target of targets) {
    if (target.matches('[role="main"], [role="feed"]')) continue;
    if (target.parentElement?.closest(`[${REELS_UNIT_ATTR}="true"]`)) continue;
    if (target.parentElement?.closest('[data-fl-placeholder-host="true"]')) continue;

    target.setAttribute(REELS_UNIT_ATTR, 'true');
    const collapsed = collapseElement(target as HTMLElement, {
      ruleKey: 'hide_reels_feed',
      contentType: 'reels',
      label: 'Reels',
    });
    if (collapsed && markCounted(target, 'hide_reels_feed')) {
      reelsCount += 1;
    }
  }

  if (reelsCount > 0) {
    recordHidden('reels', reelsCount);
  }
}

function handleStandalonePymk(context: SiteProcessorContext): void {
  const { doc, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'facebook', 'hide_people_you_may_know')) {
    return;
  }

  const scopes = doc.querySelectorAll('[role="main"], [role="complementary"]');
  let recsCount = 0;

  for (const scope of scopes) {
    const scopedRoots = getScopedRoots(scope, context);
    if (scopedRoots.length === 0) continue;
    for (const node of queryMatchingElements(scopedRoots, 'span, h2, h3, h4, div')) {
      if (node.children.length > 0) continue;
      if (node.closest(`${BODY_SCOPE_SELECTOR}, ${COMMENT_SCOPE_SELECTOR}, [role="banner"], [role="navigation"]`)) {
        continue;
      }
      if (node.closest(`[${PYMK_ATTR}="true"], [data-fl-placeholder-host="true"]`)) {
        continue;
      }
      if (!PYMK_EXACT_PATTERN.test((node.textContent ?? '').trim())) continue;

      const card = findEnclosingCard(node, scope, {
        hasContent: (el) => {
          const text = (el.textContent ?? '').trim();
          return (
            text.length > 'People you may know'.length ||
            el.querySelector('a, button, img') !== null
          );
        },
        forbid: (el) =>
          el.querySelector(STORIES_SELECTOR) !== null ||
          hasComposerContent(el) ||
          hasProfileHeaderContent(el),
      });

      if (!card || card === scope) continue;
      if (card.parentElement?.closest(`[${PYMK_ATTR}="true"]`)) continue;

      card.setAttribute(PYMK_ATTR, 'true');
      const collapsed = collapseElement(card as HTMLElement, {
        ruleKey: 'hide_people_you_may_know',
        contentType: 'recommendations',
        label: 'People you may know',
      });
      if (collapsed && markCounted(card, 'hide_people_you_may_know')) {
        recsCount += 1;
      }
    }
  }

  if (recsCount > 0) {
    recordHidden('recommendations', recsCount);
  }
}

function handleStandaloneGroupsDiscover(context: SiteProcessorContext): void {
  const { doc, win, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'facebook', 'hide_groups_discover')) {
    return;
  }

  const main = doc.querySelector('[role="main"]');
  if (!main) return;
  const scopedRoots = getScopedRoots(main, context);
  if (scopedRoots.length === 0) return;

  const isDiscoverRoute = /^\/groups\/discover(\/|$)/i.test(
    win.location.pathname,
  );
  const headingPattern = isDiscoverRoute
    ? GROUPS_DISCOVER_HEADING_PATTERN
    : GROUPS_NON_DISCOVER_HEADING_PATTERN;

  let recsCount = 0;

  for (const node of queryMatchingElements(scopedRoots, 'span, h1, h2, h3, h4, div')) {
    if (node.children.length > 0) continue;
    if (isExcludedScope(node)) continue;
    if (node.closest(STORIES_SELECTOR)) continue;
    if (
      node.closest(
        `[${GROUPS_DISCOVER_ATTR}="true"], [data-fl-placeholder-host="true"]`,
      )
    ) {
      continue;
    }
    if (!headingPattern.test((node.textContent ?? '').trim())) continue;

    const section = findEnclosingCard(node, main, {
      hasContent: (el) => {
        if (isDiscoverRoute) {
          return (
            el.querySelector('a, button, img') !== null ||
            (el.textContent ?? '').trim().length > 40
          );
        }
        return (
          el.querySelector('a, button, img') !== null ||
          (el.textContent ?? '').trim().length > 25
        );
      },
      forbid: (el) =>
        el.querySelector(STORIES_SELECTOR) !== null ||
        hasComposerContent(el) ||
        el.querySelector('[role="navigation"]') !== null,
    });

    if (!section || section === main) continue;
    if (section.parentElement?.closest(`[${GROUPS_DISCOVER_ATTR}="true"]`)) {
      continue;
    }

    section.setAttribute(GROUPS_DISCOVER_ATTR, 'true');
    const collapsed = collapseElement(section as HTMLElement, {
      ruleKey: 'hide_groups_discover',
      contentType: 'recommendations',
      label: 'Group suggestions',
    });
    if (collapsed && markCounted(section, 'hide_groups_discover')) {
      recsCount += 1;
    }
  }

  if (recsCount > 0) {
    recordHidden('recommendations', recsCount);
  }
}

function handleRightRailContacts(context: SiteProcessorContext): void {
  const { doc, state } = context;
  if (!resolveRuleValue(state.rules, 'facebook', 'hide_right_rail_contacts')) {
    return;
  }

  const rails = doc.querySelectorAll(
    '[role="complementary"], [data-pagelet="RightRail"]',
  );
  for (const rail of rails) {
    const scopedRoots = getScopedRoots(rail, context);
    if (scopedRoots.length === 0) continue;
    for (const node of queryMatchingElements(scopedRoots, 'h2, h3, h4, span')) {
      if (node.children.length > 0) continue;
      if (node.closest(`[${CONTACTS_ATTR}="true"]`)) continue;
      if (!CONTACTS_EXACT_PATTERN.test((node.textContent ?? '').trim())) {
        continue;
      }

      const section = findEnclosingCard(node, rail, {
        hasContent: (el) =>
          el.querySelector('ul, li, a, button, img') !== null ||
          el.children.length > 1,
        forbid: (el) => {
          // Stop before merging sibling Sponsored or Birthdays sections
          for (const h of el.querySelectorAll('h2, h3, h4, span')) {
            if (h.children.length > 0) continue;
            const t = (h.textContent ?? '').trim();
            if (/^(Sponsored|Birthdays|Your Pages and profiles)$/i.test(t)) {
              return true;
            }
          }
          return false;
        },
      });

      if (section && section !== rail) {
        section.setAttribute(CONTACTS_ATTR, 'true');
      } else if (node.parentElement && node.parentElement !== rail) {
        node.parentElement.setAttribute(CONTACTS_ATTR, 'true');
      }
    }
  }
}

function handleFeedUnits(context: SiteProcessorContext): void {
  const { roots, state, collapseElement, markCounted, recordHidden } = context;

  const hideSponsored = resolveRuleValue(
    state.rules,
    'facebook',
    'hide_sponsored_posts',
  );
  const hideReels = resolveRuleValue(state.rules, 'facebook', 'hide_reels_feed');
  const hideSuggested = resolveRuleValue(
    state.rules,
    'facebook',
    'hide_suggested_for_you',
  );
  const hidePymk = resolveRuleValue(
    state.rules,
    'facebook',
    'hide_people_you_may_know',
  );
  const hideGroups = resolveRuleValue(
    state.rules,
    'facebook',
    'hide_groups_discover',
  );
  const hideWatch = resolveRuleValue(
    state.rules,
    'facebook',
    'hide_watch_videos',
  );

  if (
    !hideSponsored &&
    !hideReels &&
    !hideSuggested &&
    !hidePymk &&
    !hideGroups &&
    !hideWatch
  ) {
    return;
  }

  let adsCount = 0;
  let reelsCount = 0;
  let recsCount = 0;

  for (const root of roots) {
    const unitSet = new Set<Element>();

    // Primary units: FeedUnit and feed articles (never blocked by outer wrapper divs)
    for (const el of queryMatchingElements([root], PRIMARY_FEED_UNIT_SELECTOR)) {
      if (el.parentElement?.closest(PRIMARY_FEED_UNIT_SELECTOR)) continue;
      unitSet.add(el);
    }

    // Fallback units: direct [role="feed"] > div children that do not wrap primary units,
    // Stories, or composer slots
    for (const el of queryMatchingElements([root], FALLBACK_FEED_CHILD_SELECTOR)) {
      if (el.matches(PRIMARY_FEED_UNIT_SELECTOR)) continue;
      if (el.parentElement?.closest(PRIMARY_FEED_UNIT_SELECTOR)) continue;
      if (el.querySelector('[data-pagelet^="FeedUnit"], [role="article"]')) continue;
      if (el.matches(STORIES_SELECTOR) || el.querySelector(STORIES_SELECTOR)) continue;
      if (hasComposerContent(el)) continue;
      unitSet.add(el);
    }

    for (const unit of unitSet) {
      if (hideSponsored && isSponsoredUnit(unit)) {
        unit.setAttribute(SPONSORED_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_sponsored_posts',
          contentType: 'ads',
          label: 'Sponsored post',
        });
        if (collapsed && markCounted(unit, 'hide_sponsored_posts')) {
          adsCount += 1;
        }
        continue;
      }

      if (hideReels && isReelsUnit(unit)) {
        unit.setAttribute(REELS_UNIT_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_reels_feed',
          contentType: 'reels',
          label: 'Reels',
        });
        if (collapsed && markCounted(unit, 'hide_reels_feed')) {
          reelsCount += 1;
        }
        continue;
      }

      if (hideSuggested && hasHeaderLeafMatch(unit, SUGGESTED_TEXT_PATTERN)) {
        unit.setAttribute(SUGGESTED_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_suggested_for_you',
          contentType: 'recommendations',
          label: 'Suggested post',
        });
        if (collapsed && markCounted(unit, 'hide_suggested_for_you')) {
          recsCount += 1;
        }
        continue;
      }

      if (hidePymk && hasHeaderLeafMatch(unit, PYMK_TEXT_PATTERN)) {
        unit.setAttribute(PYMK_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_people_you_may_know',
          contentType: 'recommendations',
          label: 'People you may know',
        });
        if (collapsed && markCounted(unit, 'hide_people_you_may_know')) {
          recsCount += 1;
        }
        continue;
      }

      if (hideGroups && hasHeaderLeafMatch(unit, GROUPS_TEXT_PATTERN)) {
        unit.setAttribute(GROUPS_DISCOVER_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_groups_discover',
          contentType: 'recommendations',
          label: 'Suggested groups',
        });
        if (collapsed && markCounted(unit, 'hide_groups_discover')) {
          recsCount += 1;
        }
        continue;
      }

      if (hideWatch && isWatchVideoUnit(unit)) {
        unit.setAttribute(WATCH_UNIT_ATTR, 'true');
        const collapsed = collapseElement(unit as HTMLElement, {
          ruleKey: 'hide_watch_videos',
          contentType: 'recommendations',
          label: 'Video suggestion',
        });
        if (collapsed && markCounted(unit, 'hide_watch_videos')) {
          recsCount += 1;
        }
      }
    }
  }

  if (adsCount > 0) recordHidden('ads', adsCount);
  if (reelsCount > 0) recordHidden('reels', reelsCount);
  if (recsCount > 0) recordHidden('recommendations', recsCount);
}

/**
 * Full Facebook site adapter mapped 1:1 to `PLATFORM_SWITCHES.facebook` (17
 * switches), including `block_entire_site`, opt-in Sponsored Posts & Ads,
 * scroll-safe placeholders for Reels/Stories/Ads, Comet standalone Reels/PYMK/
 * Groups Discover/Right-Rail Contacts detection, and independent News Feed /
 * Marketplace / Gaming toggles.
 */
export const facebookAdapter: SiteAdapter = {
  platform: 'facebook',
  hostnames: ['facebook.com'],
  containerSelectors: ['#mount_0_0_root'],
  staticCss: facebookCss,
  blockedRoutes: [
    {
      ruleKey: 'redirect_reels',
      pattern: /^\/reels?(\/|$)/i,
      defaultTarget: '/?sk=h_chr',
      contentType: 'redirect',
    },
  ],
  domTargets: [
    {
      ruleKey: 'hide_stories_tray',
      selector: '[aria-label="Stories"], [data-pagelet="Stories"], [data-testid="stories-tray"]',
      usePlaceholder: true,
      placeholderLabel: 'Stories',
      contentType: 'stories',
      containsMedia: true,
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveFacebookRoute(win.location.pathname, doc),
    );
  },
  onStateApplied({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveFacebookRoute(win.location.pathname, doc),
    );
  },
  onRuleDisabled({ doc, ruleKey }) {
    const attrByRule: Record<string, string> = {
      hide_sponsored_posts: SPONSORED_ATTR,
      hide_reels_feed: REELS_UNIT_ATTR,
      hide_watch_videos: WATCH_UNIT_ATTR,
      hide_suggested_for_you: SUGGESTED_ATTR,
      hide_people_you_may_know: PYMK_ATTR,
      hide_groups_discover: GROUPS_DISCOVER_ATTR,
      hide_news_feed: NEWS_FEED_ATTR,
      hide_right_rail_contacts: CONTACTS_ATTR,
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
      SPONSORED_ATTR,
      REELS_UNIT_ATTR,
      WATCH_UNIT_ATTR,
      SUGGESTED_ATTR,
      PYMK_ATTR,
      GROUPS_DISCOVER_ATTR,
      NEWS_FEED_ATTR,
      CONTACTS_ATTR,
    ]) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  processDom(context) {
    context.doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveFacebookRoute(context.win.location.pathname, context.doc),
    );
    handleFeedUnits(context);
    handleStandaloneReelsShelves(context);
    handleStandalonePymk(context);
    handleStandaloneGroupsDiscover(context);
    handleRightRailContacts(context);
    handleNewsFeedSection(context);
  },
};
