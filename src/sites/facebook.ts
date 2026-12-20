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

const FEED_UNIT_SELECTOR = '[data-pagelet^="FeedUnit"], [role="feed"] [role="article"]';
const COMMENT_SCOPE_SELECTOR =
  '[aria-label*="Comment by" i], [data-testid="UFI2CommentsList"]';
const BODY_SCOPE_SELECTOR =
  '[data-ad-preview="message"], [data-ad-comet-preview="message"]';
const SPONSORED_TEXT_PATTERN = /^Sponsored$/i;
const SUGGESTED_TEXT_PATTERN = /^Suggested for you$/i;
const REELS_TEXT_PATTERN = /Reels and short videos/i;
const PYMK_TEXT_PATTERN = /People you may know/i;
const GROUPS_TEXT_PATTERN = /Suggested groups/i;

function resolveFacebookRoute(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower === '/' || lower === '') return 'home';
  if (/^\/watch(\/|$)/.test(lower)) return 'watch';
  if (/^\/marketplace(\/|$)/.test(lower)) return 'marketplace';
  if (/^\/gaming(\/|$)/.test(lower)) return 'gaming';
  if (/^\/reels?(\/|$)/.test(lower)) return 'reels';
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
    '[aria-label*="Reels" i], a[href*="/reel/"], a[href*="/reels/"]',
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
    const units: Element[] = [];
    if (root.matches(FEED_UNIT_SELECTOR)) units.push(root);
    for (const el of root.querySelectorAll(FEED_UNIT_SELECTOR)) units.push(el);

    for (const unit of units) {
      if (unit.parentElement?.closest(FEED_UNIT_SELECTOR)) continue;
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
 * Full Facebook site adapter mapped 1:1 to `PLATFORM_SWITCHES.facebook` (16
 * switches), including opt-in Sponsored Posts & Ads, scroll-safe placeholders
 * for Reels/Stories/Ads, and independent News Feed / Marketplace / Gaming toggles.
 */
export const facebookAdapter: SiteAdapter = {
  platform: 'facebook',
  hostnames: ['facebook.com'],
  containerSelectors: ['[role="feed"]', '[role="main"]', '#mount_0_0_root'],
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
      selector:
        '[aria-label="Stories"], [data-pagelet="Stories"], [data-testid="stories-tray"]',
      usePlaceholder: true,
      placeholderLabel: 'Stories',
      contentType: 'stories',
      containsMedia: true,
    },
  ],
  syncRoute({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveFacebookRoute(win.location.pathname),
    );
  },
  onStateApplied({ doc, win }) {
    doc.documentElement?.setAttribute(
      ROUTE_ATTR,
      resolveFacebookRoute(win.location.pathname),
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
    ]) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  processDom(context) {
    handleFeedUnits(context);
  },
};
