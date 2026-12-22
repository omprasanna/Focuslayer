import { resolveRuleValue } from '../storage/switchRegistry.ts';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';
import xCss from './x.css?raw';

const ROUTE_ATTR = 'data-fl-x-route';
const FOR_YOU_TAB_ATTR = 'data-fl-x-for-you-tab';
const SWITCHED_ATTR = 'data-fl-x-switched';
const HOME_TIMELINE_ATTR = 'data-fl-x-home-timeline';
const PROMOTED_ATTR = 'data-fl-x-promoted';
const WIDGET_ATTR = 'data-fl-x-widget';
const COMMUNITIES_NAV_ATTR = 'data-fl-x-communities-nav';
const PREMIUM_UPSELL_ATTR = 'data-fl-x-premium-upsell';
const LIKE_COUNT_ATTR = 'data-fl-x-like-count';
const REPOST_COUNT_ATTR = 'data-fl-x-repost-count';
const REPLY_COUNT_ATTR = 'data-fl-x-reply-count';
const VIEW_COUNT_ATTR = 'data-fl-x-view-count';
const FOLLOWER_COUNT_ATTR = 'data-fl-x-follower-count';

const PROMOTED_LABEL_PATTERN = /^(Ad|Promoted)$/i;
const HOME_TIMELINE_LABEL_PATTERN =
  /home timeline|timeline:\s*(your home|home|following|for you)/i;
const INLINE_WHO_TO_FOLLOW_PATTERN = /^(Who to follow|Creators for you)$/i;
const COMPACT_NUMBER_PATTERN = /^[\d.,]+\s*[kmb]?$/i;
const VIEW_COUNT_TEXT_PATTERN = /^[\d.,]+\s*[kmb]?\s+views?$/i;
const FOLLOWER_COUNT_TEXT_PATTERN = /^[\d.,]+\s*[kmb]?\s+(followers?|following)$/i;
const SIDEBAR_GUARD_SELECTOR =
  '[role="search"], [data-testid="SearchBox_Search_Input"], input[type="search"], input[placeholder*="Search" i], footer, nav, header[role="banner"], article[data-testid="tweet"], [data-testid="tweetTextarea_0"], [contenteditable="true"], [role="textbox"], textarea, [role="tablist"], a[href*="/tos"], a[href*="/privacy"]';
const TIMELINE_GUARD_SELECTOR =
  '[data-testid="tweetTextarea_0"], [data-testid="tweetButtonInline"], [contenteditable="true"], [role="textbox"], textarea, input, [role="tablist"], [data-testid="ScrollSnap-List"], [data-fl-x-for-you-tab="true"], [role="search"], [data-testid="SearchBox_Search_Input"], header[role="banner"], nav, aside, [data-testid="sidebarColumn"], [role="complementary"]';
const SHOW_POSTS_PILL_PATTERN = /^show \d[\d,.]* posts?$/i;
const FOLLOWER_LINK_SELECTOR =
  'a[href$="/verified_followers"], a[href$="/followers"], a[href$="/following"], a[href$="/followers_you_follow"]';

const RIGHT_RAIL_WIDGET_RULES: ReadonlyArray<{
  ruleKey: string;
  widgetType: string;
  pattern: RegExp;
  titlePattern: RegExp;
}> = [
  {
    ruleKey: 'hide_trending',
    widgetType: 'trending',
    pattern: /what['’\u2018\u2019]s happening|trending/i,
    titlePattern: /^(what['’\u2018\u2019]s happening|trending|trending now)$/i,
  },
  {
    ruleKey: 'hide_who_to_follow',
    widgetType: 'who-to-follow',
    pattern: /who to follow|you might like|relevant people|creators for you/i,
    titlePattern: /^(who to follow|you might like|relevant people|creators for you)$/i,
  },
  {
    ruleKey: 'hide_premium_upsell',
    widgetType: 'premium',
    pattern:
      /subscribe to premium|upgrade to premium|unlock more with premium|get verified|premium\+|try premium|verified orgs/i,
    titlePattern:
      /^(subscribe to premium|upgrade to premium|unlock more with premium|get verified|try premium|verified orgs)$/i,
  },
  {
    ruleKey: 'hide_today_news',
    widgetType: 'today-news',
    pattern: /today['’\u2018\u2019]s news|live on x|explore news/i,
    titlePattern: /^(today['’\u2018\u2019]s news|live on x|explore news)$/i,
  },
];

function isRootBoundary(el: Element, doc: Document): boolean {
  return (
    el === doc.body ||
    el === doc.documentElement ||
    el.id === 'react-root' ||
    el.matches(
      'main, [role="main"], [data-testid="primaryColumn"], [data-testid="sidebarColumn"], [role="complementary"], [role="dialog"]',
    )
  );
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

function collectScopedTargets(
  scanRoots: ReadonlyArray<Document | Element>,
  isFullScan: boolean,
  selector: string,
): Set<Element> {
  const targets = new Set<Element>();
  for (const el of queryMatchingElements(scanRoots, selector)) {
    targets.add(el);
  }
  if (!isFullScan) {
    for (const root of scanRoots) {
      if (root instanceof Element) {
        const enclosing = root.closest(selector);
        if (enclosing) {
          targets.add(enclosing);
        }
      }
    }
  }
  return targets;
}

function isHomePath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '').toLowerCase();
  return normalized === '' || normalized === '/home';
}

function updateRouteAttr(doc: Document, pathname: string): void {
  doc.documentElement?.setAttribute(
    ROUTE_ATTR,
    isHomePath(pathname) ? 'home' : 'other',
  );
}

function clearAttr(doc: Document, attr: string): void {
  for (const el of doc.querySelectorAll(`[${attr}]`)) {
    el.removeAttribute(attr);
  }
}

function normalizeLabel(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function matchTablist(
  container: Element,
  tabs: Element[],
): void {
  let forYouTab: HTMLElement | null = null;
  let followingTab: HTMLElement | null = null;

  for (const tab of tabs) {
    const textLabel = normalizeLabel(tab.textContent);
    const ariaLabel = normalizeLabel(tab.getAttribute('aria-label'));
    const candidate = textLabel || ariaLabel;

    if (
      candidate === 'for you' ||
      /^for you\b/i.test(textLabel) ||
      /^for you\b/i.test(ariaLabel)
    ) {
      forYouTab = tab as HTMLElement;
    } else if (
      candidate === 'following' ||
      /^following\b/i.test(textLabel) ||
      /^following\b/i.test(ariaLabel)
    ) {
      followingTab = tab as HTMLElement;
    }
  }

  if (!forYouTab) return;

  const presWrapper = forYouTab.closest('[role="presentation"]') as HTMLElement | null;
  const wrapper =
    presWrapper &&
    presWrapper !== container &&
    (!followingTab || !presWrapper.contains(followingTab))
      ? presWrapper
      : forYouTab;
  wrapper.setAttribute(FOR_YOU_TAB_ATTR, 'true');

  if (
    followingTab &&
    forYouTab.getAttribute('aria-selected') === 'true' &&
    container.getAttribute(SWITCHED_ATTR) !== 'true'
  ) {
    container.setAttribute(SWITCHED_ATTR, 'true');
    followingTab.click();
  }
}

function handleForYouTab(context: SiteProcessorContext): void {
  const { doc, state } = context;
  if (!resolveRuleValue(state.rules, 'x', 'hide_for_you_tab')) return;

  const tablists = doc.querySelectorAll(
    '[role="tablist"], [data-testid="ScrollSnap-List"]',
  );
  let foundAny = false;
  for (const tablist of tablists) {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    if (tabs.length === 0) continue;
    foundAny = true;
    matchTablist(tablist, tabs);
  }

  if (!foundAny) {
    const primary = doc.querySelector('[data-testid="primaryColumn"]');
    if (primary) {
      const tabs = [...primary.querySelectorAll('[role="tab"]')];
      if (tabs.length > 0) {
        matchTablist(primary, tabs);
      }
    }
  }

  // Universal 2026 fallback when X omits role="tablist" and role="tab" (even inside <nav> or plain <div> tabs)
  if (!isHomePath(context.win.location.pathname)) return;
  if (doc.querySelector(`[${FOR_YOU_TAB_ATTR}="true"]`)) return;
  if (!doc.body) return;

  const clickableSelector = '[role="tab"], a, button, [role="button"], span, div';
  const interactiveSelector = '[role="tab"], a, button, [role="button"]';
  const scanRoots: ReadonlyArray<Document | Element> = context.isFullScan
    ? [doc.body]
    : context.roots;
  for (const el of queryMatchingElements(scanRoots, clickableSelector)) {
    if ((el.tagName === 'SPAN' || el.tagName === 'DIV') && el.children.length > 0) {
      continue;
    }
    if (
      el.closest(
        'article, header[role="banner"], footer, [role="menu"], [role="dialog"], [data-testid="tweetText"]',
      )
    ) {
      continue;
    }
    const textLabel = normalizeLabel(el.textContent);
    const ariaLabel = normalizeLabel(el.getAttribute('aria-label'));
    if (textLabel !== 'for you' && ariaLabel !== 'for you') continue;

    let bar: Element | null = el.parentElement;
    for (let level = 0; level < 8 && bar; level += 1) {
      if (isRootBoundary(bar, doc)) break;
      if (
        bar.querySelector(
          'article, header[role="banner"], [role="search"], input, textarea, [contenteditable="true"]',
        )
      ) {
        break;
      }

      const followingEl = [...bar.querySelectorAll(clickableSelector)].find((cand) => {
        if (cand === el || cand.contains(el) || el.contains(cand)) return false;
        if (
          (cand.tagName === 'SPAN' || cand.tagName === 'DIV') &&
          cand.children.length > 0
        ) {
          return false;
        }
        const cText = normalizeLabel(cand.textContent);
        const cAria = normalizeLabel(cand.getAttribute('aria-label'));
        return cText === 'following' || cAria === 'following';
      }) as HTMLElement | undefined;

      if (followingEl) {
        let target: Element = el;
        while (
          target.parentElement &&
          target.parentElement !== bar &&
          !target.parentElement.contains(followingEl)
        ) {
          target = target.parentElement;
        }
        target.setAttribute(FOR_YOU_TAB_ATTR, 'true');

        const forYouInteractive = el.closest(interactiveSelector) ?? el;
        const followingClickTarget = (followingEl.closest(interactiveSelector) ??
          followingEl) as HTMLElement;

        const forYouSelected =
          forYouInteractive.getAttribute('aria-selected') === 'true' ||
          forYouInteractive.getAttribute('aria-current') === 'page' ||
          (forYouInteractive.getAttribute('aria-selected') === null &&
            followingClickTarget.getAttribute('aria-selected') !== 'true');

        if (forYouSelected && bar.getAttribute(SWITCHED_ATTR) !== 'true') {
          bar.setAttribute(SWITCHED_ATTR, 'true');
          followingClickTarget.click();
        }
        return;
      }

      bar = bar.parentElement;
    }
  }
}

function getLabelledByText(doc: Document, el: Element): string {
  const raw = el.getAttribute('aria-labelledby');
  if (!raw) return '';
  return raw
    .split(/\s+/)
    .map((id) => doc.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function handleHomeTimeline(context: SiteProcessorContext): void {
  const { doc, win, state, silenceMedia } = context;
  if (!isHomePath(win.location.pathname)) {
    clearAttr(doc, HOME_TIMELINE_ATTR);
    return;
  }
  if (!resolveRuleValue(state.rules, 'x', 'hide_home_timeline')) return;

  const primary = doc.querySelector('[data-testid="primaryColumn"]');
  if (primary) {
    const candidates = primary.querySelectorAll(
      'section, [aria-label*="Timeline" i]',
    );
    for (const el of candidates) {
      if (
        el.querySelector(
          '[data-testid="tweetTextarea_0"], [data-testid="tweetButtonInline"], [role="tablist"]',
        )
      ) {
        continue;
      }

      const labelSource = [
        el.getAttribute('aria-label') ?? '',
        getLabelledByText(doc, el),
        ...[...el.querySelectorAll('h1, h2, [role="heading"]')].map(
          (h) => h.textContent ?? '',
        ),
      ].join(' ');

      const isTimeline =
        HOME_TIMELINE_LABEL_PATTERN.test(labelSource) ||
        el.querySelector(
          '[data-testid="cellInnerDiv"], article[data-testid="tweet"], [role="progressbar"]',
        ) !== null;

      if (!isTimeline) continue;

      el.setAttribute(HOME_TIMELINE_ATTR, 'true');
      silenceMedia(el);
    }
  }

  // Universal 2026 fallback when primaryColumn or <section> timeline wrappers are omitted
  const searchRoot =
    primary ??
    doc.querySelector('main, [role="main"]') ??
    doc.querySelector('#react-root') ??
    doc.body;
  if (!searchRoot) return;
  const scopedSearchRoots = getScopedRoots(searchRoot, context);
  if (scopedSearchRoots.length === 0) return;

  for (const el of collectScopedTargets(
    scopedSearchRoots,
    context.isFullScan,
    'article, [data-testid="cellInnerDiv"]',
  )) {
    if (!searchRoot.contains(el)) continue;
    if (
      el.closest(
        `[role="dialog"], [data-testid="sidebarColumn"], [role="complementary"], aside, [${WIDGET_ATTR}], [${HOME_TIMELINE_ATTR}="true"]`,
      )
    ) {
      continue;
    }
    if (el.querySelector('a[href*="/i/trending/"]')) continue;

    let target: Element = el;
    let parent = target.parentElement;
    while (parent && parent !== searchRoot && !isRootBoundary(parent, doc)) {
      if (parent.querySelector(TIMELINE_GUARD_SELECTOR)) break;
      if (countDistinctWidgetHeadings(parent) > 0) break;
      target = parent;
      parent = target.parentElement;
    }

    target.setAttribute(HOME_TIMELINE_ATTR, 'true');
    silenceMedia(target);
  }

  for (const pill of queryMatchingElements(
    scopedSearchRoots,
    'button, [role="button"]',
  )) {
    if (!searchRoot.contains(pill)) continue;
    if (
      pill.closest(
        `article, nav, header[role="banner"], [role="dialog"], [data-testid="sidebarColumn"], [role="complementary"], aside, [${HOME_TIMELINE_ATTR}="true"]`,
      )
    ) {
      continue;
    }
    const text = normalizeLabel(pill.textContent);
    if (SHOW_POSTS_PILL_PATTERN.test(text)) {
      pill.setAttribute(HOME_TIMELINE_ATTR, 'true');
    }
  }
}

function isPromotedTweet(container: Element): boolean {
  if (container.querySelector('[data-testid="placementTracking"]')) {
    return true;
  }

  // Only inspect metadata spans outside tweet body text, user names, link cards, and action bars.
  const spans = container.querySelectorAll('span');
  for (const span of spans) {
    if (
      span.closest(
        '[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="card.wrapper"], [role="group"]',
      )
    ) {
      continue;
    }
    if (span.children.length > 0) continue;
    const text = (span.textContent ?? '').trim();
    if (PROMOTED_LABEL_PATTERN.test(text)) {
      return true;
    }
  }
  return false;
}

function handlePromotedPosts(context: SiteProcessorContext): void {
  const { roots, state, collapseElement, markCounted, recordHidden } = context;
  if (!resolveRuleValue(state.rules, 'x', 'hide_promoted_posts')) return;

  let hiddenCount = 0;
  for (const root of roots) {
    const candidates: Element[] = [];
    if (
      root.matches('[data-testid="cellInnerDiv"], article[data-testid="tweet"]')
    ) {
      candidates.push(root);
    }
    const found = root.querySelectorAll(
      '[data-testid="cellInnerDiv"], article[data-testid="tweet"]',
    );
    for (const el of found) {
      candidates.push(el);
    }

    for (const candidate of candidates) {
      const host =
        (candidate.closest('[data-testid="cellInnerDiv"]') as HTMLElement | null) ??
        (candidate as HTMLElement);
      if (host.getAttribute(PROMOTED_ATTR) === 'true') continue;
      if (!isPromotedTweet(host)) continue;

      host.setAttribute(PROMOTED_ATTR, 'true');
      const collapsed = collapseElement(host, {
        ruleKey: 'hide_promoted_posts',
        contentType: 'ads',
        label: 'Promoted post',
      });
      if (collapsed && markCounted(host, 'hide_promoted_posts')) {
        hiddenCount += 1;
      }
    }
  }

  if (hiddenCount > 0) {
    recordHidden('ads', hiddenCount);
  }
}

function isHeadingCandidate(el: Element): boolean {
  if (el.matches('h1, h2, h3, [role="heading"]')) {
    return el.querySelector('article, nav, input, textarea') === null;
  }
  return el.children.length === 0;
}

function countDistinctWidgetHeadings(container: Element): number {
  const matched = new Set<string>();
  for (const el of container.querySelectorAll('h1, h2, h3, [role="heading"], span, div')) {
    if (el.closest('article, [contenteditable="true"], [role="textbox"], textarea, input')) {
      continue;
    }
    if (!isHeadingCandidate(el)) continue;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (text.length === 0 || text.length > 80) continue;
    for (const rule of RIGHT_RAIL_WIDGET_RULES) {
      if (rule.titlePattern.test(text)) {
        matched.add(rule.widgetType);
        break;
      }
    }
  }
  return matched.size;
}

function findSidebarCardContainer(
  node: Element,
  stopRoot: Element,
  doc: Document,
): Element | null {
  const semantic = node.closest('section, aside, [role="region"]');
  if (
    semantic &&
    semantic !== stopRoot &&
    stopRoot.contains(semantic) &&
    !isRootBoundary(semantic, doc) &&
    !semantic.querySelector(SIDEBAR_GUARD_SELECTOR) &&
    countDistinctWidgetHeadings(semantic) <= 1
  ) {
    return semantic;
  }

  const nodeTextLen = (node.textContent ?? '').trim().length;
  const hasCardContent = (el: Element): boolean =>
    el.querySelector('a, button, ul, li, [data-testid="trend"], [data-testid="UserCell"]') !==
      null || (el.textContent ?? '').trim().length > nodeTextLen;

  let candidate: Element | null = null;
  let current: Element | null = node.closest('div') ?? node.parentElement;

  while (
    current &&
    current !== stopRoot &&
    stopRoot.contains(current) &&
    !isRootBoundary(current, doc)
  ) {
    if (current.matches('div')) {
      if (current.querySelector(SIDEBAR_GUARD_SELECTOR)) break;
      if (countDistinctWidgetHeadings(current) > 1) break;
      if (candidate && hasCardContent(candidate)) {
        const hasOtherSiblingBlock = [...current.children].some(
          (child) =>
            child !== candidate &&
            !child.contains(candidate!) &&
            (child.matches('section, aside, [role="region"]') ||
              child.querySelector(
                'h1, h2, h3, [role="heading"], section, aside, [role="region"]',
              ) !== null),
        );
        if (hasOtherSiblingBlock) break;
      }
      candidate = current;
    }
    current = current.parentElement;
  }

  return candidate;
}

function hasDifferentSemanticHeading(
  node: Element,
  widgetType: string,
  doc: Document,
): boolean {
  const semantic = node.closest('section, aside, [role="region"]');
  if (!semantic || isRootBoundary(semantic, doc)) return false;
  for (const h of semantic.querySelectorAll('h1, h2, h3, [role="heading"]')) {
    const hText = (h.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!hText) continue;
    for (const otherRule of RIGHT_RAIL_WIDGET_RULES) {
      if (otherRule.widgetType !== widgetType && otherRule.titlePattern.test(hText)) {
        return true;
      }
    }
  }
  return false;
}

function handleRightRailWidgets(context: SiteProcessorContext): void {
  const { doc, state, markCounted, recordHidden } = context;
  const anyWidgetRuleEnabled = RIGHT_RAIL_WIDGET_RULES.some((rule) =>
    resolveRuleValue(state.rules, 'x', rule.ruleKey),
  );
  if (!anyWidgetRuleEnabled) return;

  // Pass 1: semantic containers (<section>, <aside>, [role="region"]) inside ALL sidebars/complementary landmarks
  const sidebars = doc.querySelectorAll(
    '[data-testid="sidebarColumn"], [role="complementary"]',
  );
  for (const sidebar of sidebars) {
    const sidebarRoots = getScopedRoots(sidebar, context);
    if (sidebarRoots.length === 0) continue;
    const widgetSet = collectScopedTargets(
      sidebarRoots,
      context.isFullScan,
      'section, aside, [role="region"]',
    );
    for (const widget of widgetSet) {
      if (!sidebar.contains(widget) || widget === sidebar) continue;
      if (widget.parentElement?.closest(`[${WIDGET_ATTR}]`)) continue;
      if (widget.querySelector('[role="search"], [data-testid="SearchBox_Search_Input"]')) {
        continue;
      }

      const labelSource = [
        widget.getAttribute('aria-label') ?? '',
        ...[...widget.querySelectorAll('h1, h2, h3, [role="heading"]')].map(
          (h) => h.textContent ?? '',
        ),
      ].join(' ');

      const hasPremiumLink = widget.querySelector('a[href*="/i/premium"]') !== null;
      let matched = false;

      if (labelSource.trim()) {
        for (const rule of RIGHT_RAIL_WIDGET_RULES) {
          if (!resolveRuleValue(state.rules, 'x', rule.ruleKey)) continue;
          if (!rule.pattern.test(labelSource)) continue;

          widget.setAttribute(WIDGET_ATTR, rule.widgetType);
          if (markCounted(widget, rule.ruleKey)) {
            recordHidden(
              rule.widgetType === 'premium' ? 'ads' : 'recommendations',
              1,
            );
          }
          matched = true;
          break;
        }
      }

      if (
        !matched &&
        hasPremiumLink &&
        resolveRuleValue(state.rules, 'x', 'hide_premium_upsell')
      ) {
        widget.setAttribute(WIDGET_ATTR, 'premium');
        if (markCounted(widget, 'hide_premium_upsell')) {
          recordHidden('ads', 1);
        }
      }
    }
  }

  // Pass 2: scan scoped roots (full body only on full scan) so plain <div> cards, <aside> cards with
  // <span> titles, and async-hydrated right rails outside <main> or secondary [role="complementary"] are caught.
  if (doc.body) {
    const bodyRoots: ReadonlyArray<Document | Element> = context.isFullScan
      ? [doc.body]
      : context.roots;
    for (const node of queryMatchingElements(
      bodyRoots,
      'h1, h2, h3, [role="heading"], span, div',
    )) {
      if (
        node.closest(
          `[${WIDGET_ATTR}], article, header[role="banner"], footer, nav, [role="search"], [role="dialog"], [contenteditable="true"], [role="textbox"], textarea, input, [data-testid="tweetText"], [data-testid="tweetTextarea_0"], [data-testid="primaryColumn"]`,
        )
      ) {
        continue;
      }
      if (!isHeadingCandidate(node)) continue;
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text.length === 0 || text.length > 80) continue;

      for (const rule of RIGHT_RAIL_WIDGET_RULES) {
        if (!resolveRuleValue(state.rules, 'x', rule.ruleKey)) continue;
        if (!rule.titlePattern.test(text)) continue;
        if (hasDifferentSemanticHeading(node, rule.widgetType, doc)) continue;

        const card = findSidebarCardContainer(node, doc.body, doc);
        if (!card || card.closest(`[${WIDGET_ATTR}]`)) break;

        card.setAttribute(WIDGET_ATTR, rule.widgetType);
        if (markCounted(card, rule.ruleKey)) {
          recordHidden(
            rule.widgetType === 'premium' ? 'ads' : 'recommendations',
            1,
          );
        }
        break;
      }
    }

    if (resolveRuleValue(state.rules, 'x', 'hide_premium_upsell')) {
      for (const link of queryMatchingElements(bodyRoots, 'a[href*="/i/premium"]')) {
        if (
          link.closest(
            `[${WIDGET_ATTR}], article, header[role="banner"], footer, nav, [role="dialog"], [role="menu"], [data-testid="primaryColumn"]`,
          )
        ) {
          continue;
        }
        const card = findSidebarCardContainer(link, doc.body, doc);
        if (!card || card.closest(`[${WIDGET_ATTR}]`)) continue;

        card.setAttribute(WIDGET_ATTR, 'premium');
        if (markCounted(card, 'hide_premium_upsell')) {
          recordHidden('ads', 1);
        }
      }
    }
  }

  // Pass 3: inline Who to follow & Premium upsells inside primaryColumn
  const primary = doc.querySelector('[data-testid="primaryColumn"]');
  if (!primary) return;
  const primaryRoots = getScopedRoots(primary, context);
  if (primaryRoots.length === 0) return;

  if (resolveRuleValue(state.rules, 'x', 'hide_who_to_follow')) {
    const cells = collectScopedTargets(
      primaryRoots,
      context.isFullScan,
      '[data-testid="cellInnerDiv"]',
    );
    for (const cell of cells) {
      if (!primary.contains(cell)) continue;
      if (cell.getAttribute(WIDGET_ATTR) === 'who-to-follow') continue;
      if (cell.querySelector('article[data-testid="tweet"]')) continue;

      const isFollowRow =
        cell.querySelector('[data-testid="UserCell"], a[href*="/i/connect_people"]') !==
        null;
      if (
        isFollowRow &&
        cell.previousElementSibling?.getAttribute(WIDGET_ATTR) === 'who-to-follow'
      ) {
        cell.setAttribute(WIDGET_ATTR, 'who-to-follow');
        continue;
      }

      const hasHeading = [...cell.querySelectorAll('h1, h2, h3, [role="heading"], span')].some(
        (el) =>
          el.children.length === 0 &&
          INLINE_WHO_TO_FOLLOW_PATTERN.test((el.textContent ?? '').trim()),
      );
      if (!hasHeading) continue;

      cell.setAttribute(WIDGET_ATTR, 'who-to-follow');
      if (markCounted(cell, 'hide_who_to_follow')) {
        recordHidden('recommendations', 1);
      }

      let sibling = cell.nextElementSibling;
      while (sibling && sibling.matches('[data-testid="cellInnerDiv"]')) {
        if (sibling.querySelector('article[data-testid="tweet"]')) break;
        const sibIsFollowRow =
          sibling.querySelector('[data-testid="UserCell"], a[href*="/i/connect_people"]') !==
          null;
        if (!sibIsFollowRow) break;
        sibling.setAttribute(WIDGET_ATTR, 'who-to-follow');
        sibling = sibling.nextElementSibling;
      }
    }
  }

  if (resolveRuleValue(state.rules, 'x', 'hide_premium_upsell')) {
    const upsellCandidates = collectScopedTargets(
      primaryRoots,
      context.isFullScan,
      '[data-testid="cellInnerDiv"], [data-testid="super-upsell-UpsellCardRenderProperties"], [data-testid="premiumUpsell"], [data-testid="verified_orgs_upsell"]',
    );
    for (const el of upsellCandidates) {
      if (!primary.contains(el)) continue;
      if (el.querySelector('article[data-testid="tweet"]')) continue;
      if (el.closest(`[${PREMIUM_UPSELL_ATTR}="true"]`)) continue;
      if (!el.querySelector('a[href*="/i/premium"]')) continue;
      const text = el.textContent ?? '';
      if (!/premium|get verified/i.test(text)) continue;

      el.setAttribute(PREMIUM_UPSELL_ATTR, 'true');
      if (markCounted(el, 'hide_premium_upsell')) {
        recordHidden('ads', 1);
      }
    }
  }
}

function handleNavItems(context: SiteProcessorContext): void {
  const { doc, state } = context;
  const hideCommunities = resolveRuleValue(state.rules, 'x', 'hide_communities_nav');
  const hidePremium = resolveRuleValue(state.rules, 'x', 'hide_premium_upsell');
  if (!hideCommunities && !hidePremium) return;

  const scanRoots: ReadonlyArray<Document | Element> = context.isFullScan
    ? [doc]
    : context.roots;
  const navScopes = collectScopedTargets(
    scanRoots,
    context.isFullScan,
    'header[role="banner"] nav, nav[role="navigation"], [role="menu"]',
  );
  for (const scope of navScopes) {
    for (const item of scope.querySelectorAll('a, [role="menuitem"]')) {
      const href = (item.getAttribute('href') ?? '').toLowerCase();
      const testId = item.getAttribute('data-testid') ?? '';
      const ariaLabel = (item.getAttribute('aria-label') ?? '').trim();
      const text = (item.textContent ?? '').replace(/\s+/g, ' ').trim();

      if (
        hideCommunities &&
        (href.includes('/communities') ||
          /communities/i.test(testId) ||
          /^communities\b/i.test(ariaLabel) ||
          /^communities$/i.test(text))
      ) {
        item.setAttribute(COMMUNITIES_NAV_ATTR, 'true');
      }

      if (
        hidePremium &&
        (href.includes('/i/premium') ||
          href.includes('verified-orgs') ||
          /^(premium|verified orgs)\b/i.test(ariaLabel) ||
          /^(premium|verified orgs)$/i.test(text))
      ) {
        item.setAttribute(PREMIUM_UPSELL_ATTR, 'true');
      }
    }
  }
}

function stampNumericNodesInside(container: Element, attr: string): void {
  for (const node of container.querySelectorAll(
    '[data-testid="app-text-transition-container"]',
  )) {
    if (!node.matches('svg') && !node.querySelector('svg')) {
      node.setAttribute(attr, 'true');
    }
  }

  for (const leaf of container.querySelectorAll('span, div')) {
    if (leaf.children.length > 0) continue;
    if (leaf.closest('svg')) continue;
    const text = (leaf.textContent ?? '').trim();
    if (text.length === 0 || text.length > 16 || !COMPACT_NUMBER_PATTERN.test(text)) {
      continue;
    }

    let target: Element = leaf;
    let parent = target.parentElement;
    while (
      parent &&
      parent !== container &&
      parent.matches('span, div') &&
      !parent.querySelector('svg') &&
      (parent.textContent ?? '').trim() === text
    ) {
      target = parent;
      parent = target.parentElement;
    }

    if (!target.matches('svg') && !target.querySelector('svg')) {
      target.setAttribute(attr, 'true');
    }
  }
}

function handleMetricCounts(context: SiteProcessorContext): void {
  const { doc, state } = context;
  const scanRoots: ReadonlyArray<Document | Element> = context.isFullScan
    ? [doc]
    : context.roots;

  if (resolveRuleValue(state.rules, 'x', 'hide_like_counts')) {
    const targets = collectScopedTargets(
      scanRoots,
      context.isFullScan,
      '[data-testid="like"], [data-testid="unlike"], [role="group"] button[aria-label*="like" i], [role="group"] [role="button"][aria-label*="like" i], a[href*="/status/"][href$="/likes"]',
    );
    for (const el of targets) {
      stampNumericNodesInside(el, LIKE_COUNT_ATTR);
    }
  }

  if (resolveRuleValue(state.rules, 'x', 'hide_repost_counts')) {
    const targets = collectScopedTargets(
      scanRoots,
      context.isFullScan,
      '[data-testid="retweet"], [data-testid="unretweet"], [role="group"] button[aria-label*="repost" i], [role="group"] button[aria-label*="retweet" i], a[href*="/status/"][href$="/retweets"], a[href*="/status/"][href$="/quotes"]',
    );
    for (const el of targets) {
      stampNumericNodesInside(el, REPOST_COUNT_ATTR);
    }
  }

  if (resolveRuleValue(state.rules, 'x', 'hide_reply_counts')) {
    const targets = collectScopedTargets(
      scanRoots,
      context.isFullScan,
      '[data-testid="reply"], [role="group"] button[aria-label*="repl" i], [role="group"] [role="button"][aria-label*="repl" i]',
    );
    for (const el of targets) {
      stampNumericNodesInside(el, REPLY_COUNT_ATTR);
    }
  }

  if (resolveRuleValue(state.rules, 'x', 'hide_view_counts')) {
    const viewTargets = collectScopedTargets(
      scanRoots,
      context.isFullScan,
      'a[href*="/status/"][href$="/analytics"], [role="group"] [aria-label*="view" i]',
    );
    for (const el of viewTargets) {
      if (
        !el.matches('a[href*="/status/"][href$="/analytics"]') &&
        !/\bviews?\b/i.test(el.getAttribute('aria-label') ?? '')
      ) {
        continue;
      }
      stampNumericNodesInside(el, VIEW_COUNT_ATTR);
    }

    const articles = collectScopedTargets(
      scanRoots,
      context.isFullScan,
      'article[data-testid="tweet"]',
    );
    for (const article of articles) {
      for (const node of article.querySelectorAll('span, div, a')) {
        if (
          node.closest(
            '[data-testid="tweetText"], [data-testid="User-Name"], [role="group"], time, svg',
          )
        ) {
          continue;
        }
        if (node.querySelector('svg, time')) continue;
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text.length === 0 || text.length > 32 || !VIEW_COUNT_TEXT_PATTERN.test(text)) {
          continue;
        }
        if (node.children.length === 0 || node.matches('a')) {
          node.setAttribute(VIEW_COUNT_ATTR, 'true');
        }
      }
    }
  }
}

function handleFollowerCounts(context: SiteProcessorContext): void {
  const { doc, state } = context;
  if (!resolveRuleValue(state.rules, 'x', 'hide_follower_counts')) return;

  const scanRoots: ReadonlyArray<Document | Element> = context.isFullScan
    ? [doc]
    : context.roots;
  for (const link of collectScopedTargets(
    scanRoots,
    context.isFullScan,
    FOLLOWER_LINK_SELECTOR,
  )) {
    if (link.closest('article[data-testid="tweet"] [data-testid="tweetText"]')) {
      continue;
    }
    stampNumericNodesInside(link, FOLLOWER_COUNT_ATTR);
  }

  const scopes = doc.querySelectorAll(
    '[data-testid="primaryColumn"], [data-testid="HoverCard"], [role="dialog"]',
  );
  for (const scope of scopes) {
    const scopedRoots = getScopedRoots(scope, context);
    if (scopedRoots.length === 0) continue;
    for (const node of queryMatchingElements(scopedRoots, 'span, div, button')) {
      if (
        node.closest(
          `article[data-testid="tweet"], [data-testid="UserDescription"], ${FOLLOWER_LINK_SELECTOR}`,
        )
      ) {
        continue;
      }
      if (node.querySelector('h1, svg')) continue;
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (
        text.length === 0 ||
        text.length > 40 ||
        !FOLLOWER_COUNT_TEXT_PATTERN.test(text)
      ) {
        continue;
      }

      const beforeCount = node.querySelectorAll(`[${FOLLOWER_COUNT_ATTR}="true"]`).length;
      stampNumericNodesInside(node, FOLLOWER_COUNT_ATTR);
      const afterCount = node.querySelectorAll(`[${FOLLOWER_COUNT_ATTR}="true"]`).length;
      if (afterCount === beforeCount && node.children.length === 0) {
        node.setAttribute(FOLLOWER_COUNT_ATTR, 'true');
      }
    }
  }
}

/**
 * Full X (Twitter) site adapter mapped 1:1 to `PLATFORM_SWITCHES.x` (17
 * switches) plus cross-platform visual modifiers and Creator Mode preservation.
 */
export const xAdapter: SiteAdapter = {
  platform: 'x',
  hostnames: ['x.com', 'twitter.com'],
  containerSelectors: ['#react-root'],
  staticCss: xCss,
  blockedRoutes: [
    {
      ruleKey: 'redirect_explore',
      pattern: /^\/explore(\/|$)/,
      defaultTarget: '/home',
      contentType: 'redirect',
    },
  ],
  domTargets: [],
  syncRoute({ doc, win }) {
    updateRouteAttr(doc, win.location.pathname);
  },
  onStateApplied({ doc, win, state }) {
    updateRouteAttr(doc, win.location.pathname);
    if (!resolveRuleValue(state.rules, 'x', 'hide_for_you_tab')) {
      clearAttr(doc, SWITCHED_ATTR);
    }
  },
  onRuleDisabled({ doc, ruleKey, releaseMedia }) {
    if (ruleKey === 'hide_for_you_tab') {
      clearAttr(doc, FOR_YOU_TAB_ATTR);
      clearAttr(doc, SWITCHED_ATTR);
    } else if (ruleKey === 'hide_home_timeline') {
      for (const el of doc.querySelectorAll(`[${HOME_TIMELINE_ATTR}="true"]`)) {
        releaseMedia?.(el);
      }
      clearAttr(doc, HOME_TIMELINE_ATTR);
    } else if (ruleKey === 'hide_promoted_posts') {
      clearAttr(doc, PROMOTED_ATTR);
    } else if (ruleKey === 'hide_communities_nav') {
      clearAttr(doc, COMMUNITIES_NAV_ATTR);
    } else if (ruleKey === 'hide_premium_upsell') {
      clearAttr(doc, PREMIUM_UPSELL_ATTR);
      for (const el of doc.querySelectorAll(`[${WIDGET_ATTR}="premium"]`)) {
        el.removeAttribute(WIDGET_ATTR);
      }
    } else if (ruleKey === 'hide_like_counts') {
      clearAttr(doc, LIKE_COUNT_ATTR);
    } else if (ruleKey === 'hide_repost_counts') {
      clearAttr(doc, REPOST_COUNT_ATTR);
    } else if (ruleKey === 'hide_reply_counts') {
      clearAttr(doc, REPLY_COUNT_ATTR);
    } else if (ruleKey === 'hide_view_counts') {
      clearAttr(doc, VIEW_COUNT_ATTR);
    } else if (ruleKey === 'hide_follower_counts') {
      clearAttr(doc, FOLLOWER_COUNT_ATTR);
    } else {
      const widgetMatch = RIGHT_RAIL_WIDGET_RULES.find(
        (rule) => rule.ruleKey === ruleKey,
      );
      if (widgetMatch) {
        for (const el of doc.querySelectorAll(
          `[${WIDGET_ATTR}="${widgetMatch.widgetType}"]`,
        )) {
          el.removeAttribute(WIDGET_ATTR);
        }
      }
    }
  },
  onCleanup({ doc }) {
    doc.documentElement?.removeAttribute(ROUTE_ATTR);
    for (const attr of [
      FOR_YOU_TAB_ATTR,
      SWITCHED_ATTR,
      HOME_TIMELINE_ATTR,
      PROMOTED_ATTR,
      WIDGET_ATTR,
      COMMUNITIES_NAV_ATTR,
      PREMIUM_UPSELL_ATTR,
      LIKE_COUNT_ATTR,
      REPOST_COUNT_ATTR,
      REPLY_COUNT_ATTR,
      VIEW_COUNT_ATTR,
      FOLLOWER_COUNT_ATTR,
    ]) {
      clearAttr(doc, attr);
    }
  },
  processDom(context) {
    updateRouteAttr(context.doc, context.win.location.pathname);
    handleForYouTab(context);
    handleHomeTimeline(context);
    handlePromotedPosts(context);
    handleRightRailWidgets(context);
    handleNavItems(context);
    handleMetricCounts(context);
    handleFollowerCounts(context);
  },
};
