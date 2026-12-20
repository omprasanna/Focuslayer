import { resolveRuleValue } from '../storage/switchRegistry.ts';
import type { SiteAdapter, SiteProcessorContext } from './types.ts';
import xCss from './x.css?raw';

const ROUTE_ATTR = 'data-fl-x-route';
const FOR_YOU_TAB_ATTR = 'data-fl-x-for-you-tab';
const SWITCHED_ATTR = 'data-fl-x-switched';
const PROMOTED_ATTR = 'data-fl-x-promoted';
const WIDGET_ATTR = 'data-fl-x-widget';

const PROMOTED_LABEL_PATTERN = /^(Ad|Promoted)$/i;

const RIGHT_RAIL_WIDGET_RULES: ReadonlyArray<{
  ruleKey: string;
  widgetType: string;
  pattern: RegExp;
}> = [
  {
    ruleKey: 'hide_trending',
    widgetType: 'trending',
    pattern: /what['’]s happening|trending/i,
  },
  {
    ruleKey: 'hide_who_to_follow',
    widgetType: 'who-to-follow',
    pattern: /who to follow|you might like/i,
  },
  {
    ruleKey: 'hide_premium_upsell',
    widgetType: 'premium',
    pattern: /subscribe to premium|upgrade to premium/i,
  },
  {
    ruleKey: 'hide_today_news',
    widgetType: 'today-news',
    pattern: /today['’]s news|live on x/i,
  },
];

function updateRouteAttr(doc: Document, pathname: string): void {
  const isHome = pathname === '/home' || pathname === '/';
  doc.documentElement?.setAttribute(ROUTE_ATTR, isHome ? 'home' : 'other');
}

function handleForYouTab(context: SiteProcessorContext): void {
  const { doc, state } = context;
  if (!resolveRuleValue(state.rules, 'x', 'hide_for_you_tab')) return;

  const tablists = doc.querySelectorAll('[role="tablist"]');
  for (const tablist of tablists) {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    let forYouTab: HTMLElement | null = null;
    let followingTab: HTMLElement | null = null;

    for (const tab of tabs) {
      const label = (tab.textContent ?? '').trim().toLowerCase();
      if (label === 'for you') {
        forYouTab = tab as HTMLElement;
      } else if (label === 'following') {
        followingTab = tab as HTMLElement;
      }
    }

    if (!forYouTab) continue;

    const wrapper =
      (forYouTab.closest('[role="presentation"]') as HTMLElement | null) ??
      forYouTab;
    wrapper.setAttribute(FOR_YOU_TAB_ATTR, 'true');

    if (
      followingTab &&
      forYouTab.getAttribute('aria-selected') === 'true' &&
      tablist.getAttribute(SWITCHED_ATTR) !== 'true'
    ) {
      tablist.setAttribute(SWITCHED_ATTR, 'true');
      followingTab.click();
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

function handleRightRailWidgets(context: SiteProcessorContext): void {
  const { doc, state, markCounted, recordHidden } = context;
  const sidebar = doc.querySelector('[data-testid="sidebarColumn"]');
  if (!sidebar) return;

  const widgets = sidebar.querySelectorAll('section, aside');
  for (const widget of widgets) {
    if (widget.parentElement?.closest(`[${WIDGET_ATTR}]`)) continue;
    const labelSource = [
      widget.getAttribute('aria-label') ?? '',
      widget.querySelector('h1, h2, h3, [role="heading"]')?.textContent ?? '',
    ].join(' ');

    if (!labelSource.trim()) continue;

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
      break;
    }
  }
}

/**
 * Full X (Twitter) site adapter mapped 1:1 to `PLATFORM_SWITCHES.x` (16
 * switches) plus cross-platform visual modifiers and Creator Mode preservation.
 */
export const xAdapter: SiteAdapter = {
  platform: 'x',
  hostnames: ['x.com', 'twitter.com'],
  containerSelectors: [
    'main[role="main"]',
    '[data-testid="primaryColumn"]',
    '#react-root',
  ],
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
      for (const el of doc.querySelectorAll(`[${SWITCHED_ATTR}]`)) {
        el.removeAttribute(SWITCHED_ATTR);
      }
    }
  },
  onRuleDisabled({ doc, ruleKey }) {
    if (ruleKey === 'hide_for_you_tab') {
      for (const el of doc.querySelectorAll(`[${FOR_YOU_TAB_ATTR}]`)) {
        el.removeAttribute(FOR_YOU_TAB_ATTR);
      }
      for (const el of doc.querySelectorAll(`[${SWITCHED_ATTR}]`)) {
        el.removeAttribute(SWITCHED_ATTR);
      }
    } else if (ruleKey === 'hide_promoted_posts') {
      for (const el of doc.querySelectorAll(`[${PROMOTED_ATTR}]`)) {
        el.removeAttribute(PROMOTED_ATTR);
      }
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
      PROMOTED_ATTR,
      WIDGET_ATTR,
    ]) {
      for (const el of doc.querySelectorAll(`[${attr}]`)) {
        el.removeAttribute(attr);
      }
    }
  },
  processDom(context) {
    handleForYouTab(context);
    handlePromotedPosts(context);
    handleRightRailWidgets(context);
  },
};
