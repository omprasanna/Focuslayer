// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://x.com/home" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { createContentEngine } from '../../engine/controller.ts';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { resolveSiteAdapter, xAdapter } from '../index.ts';
import xCss from '../x.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('xAdapter', () => {
  let store: ReturnType<typeof createStorageStore>;
  let engine: ReturnType<typeof createContentEngine> | null = null;

  beforeEach(async () => {
    fakeBrowser.reset();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.className = '';
    sessionStorage.clear();
    window.history.replaceState(null, '', '/home');
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    engine?.destroy();
    engine = null;
  });

  it('resolves both x.com and twitter.com and maps all 16 X switches 1:1', () => {
    expect(resolveSiteAdapter('x.com')).toBe(xAdapter);
    expect(resolveSiteAdapter('twitter.com')).toBe(xAdapter);
    expect(resolveSiteAdapter('mobile.twitter.com')).toBe(xAdapter);

    const routeRuleKeys = new Set(
      xAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    for (const def of PLATFORM_SWITCHES.x) {
      const attr = `data-${def.cssKey}`;
      const covered =
        xCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'block_entire_site';
      expect(covered, `Missing X mapping for ${def.ruleKey}`).toBe(true);
    }

    // Avoid display: revert breaking host layouts and avoid blurring active videos
    expect(xCss).not.toContain('display: revert');
    expect(xCss).not.toContain('[data-testid="videoPlayer"] video');
  });

  it('marks "For you" tab, switches to "Following", hides promoted tweet once, and tags sidebar widgets', async () => {
    const main = document.createElement('main');
    main.setAttribute('role', 'main');

    // Tablist with "For you" selected and "Following" available
    const tablist = document.createElement('div');
    tablist.setAttribute('role', 'tablist');
    const forYouWrap = document.createElement('div');
    forYouWrap.setAttribute('role', 'presentation');
    const forYouTab = document.createElement('button');
    forYouTab.setAttribute('role', 'tab');
    forYouTab.setAttribute('aria-selected', 'true');
    forYouTab.textContent = 'For you';
    forYouWrap.appendChild(forYouTab);

    const followingTab = document.createElement('button');
    followingTab.setAttribute('role', 'tab');
    followingTab.setAttribute('aria-selected', 'false');
    followingTab.textContent = 'Following';
    const followingClickSpy = vi.fn();
    followingTab.addEventListener('click', followingClickSpy);

    tablist.append(forYouWrap, followingTab);
    main.appendChild(tablist);

    // Promoted tweet
    const promotedCell = document.createElement('div');
    promotedCell.setAttribute('data-testid', 'cellInnerDiv');
    const promotedArticle = document.createElement('article');
    promotedArticle.setAttribute('data-testid', 'tweet');
    const adBadge = document.createElement('span');
    adBadge.textContent = 'Ad';
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    promotedArticle.append(adBadge, video);
    promotedCell.appendChild(promotedArticle);

    // Organic tweet mentioning "Ad" only inside tweetText, User-Name, or link card must NOT be hidden
    const organicCell = document.createElement('div');
    organicCell.setAttribute('data-testid', 'cellInnerDiv');
    const organicArticle = document.createElement('article');
    organicArticle.setAttribute('data-testid', 'tweet');
    const tweetText = document.createElement('div');
    tweetText.setAttribute('data-testid', 'tweetText');
    const wordSpan = document.createElement('span');
    wordSpan.textContent = 'Ad';
    tweetText.appendChild(wordSpan);
    const userName = document.createElement('div');
    userName.setAttribute('data-testid', 'User-Name');
    const userAdSpan = document.createElement('span');
    userAdSpan.textContent = 'Ad';
    userName.appendChild(userAdSpan);
    const linkCard = document.createElement('div');
    linkCard.setAttribute('data-testid', 'card.wrapper');
    const cardAdSpan = document.createElement('span');
    cardAdSpan.textContent = 'Promoted';
    linkCard.appendChild(cardAdSpan);
    organicArticle.append(userName, tweetText, linkCard);
    organicCell.appendChild(organicArticle);

    // Sidebar widgets (nested <aside> inside <section> must only be counted once)
    const sidebar = document.createElement('div');
    sidebar.setAttribute('data-testid', 'sidebarColumn');
    const trendingSection = document.createElement('section');
    const trendingHeading = document.createElement('h2');
    trendingHeading.textContent = "What's happening";
    const nestedTrendingAside = document.createElement('aside');
    nestedTrendingAside.setAttribute('aria-label', 'Trending now');
    trendingSection.append(trendingHeading, nestedTrendingAside);
    sidebar.appendChild(trendingSection);

    main.append(promotedCell, organicCell, sidebar);
    document.body.appendChild(main);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    const startPromise = engine.start();
    // Route attribute must be set synchronously at start() for zero-FOUC
    expect(document.documentElement.getAttribute('data-fl-x-route')).toBe('home');
    await startPromise;
    const state = await store.getEffectiveState();
    state.rules.x['hide_for_you_tab'] = true;
    state.rules.x['hide_promoted_posts'] = true;
    state.rules.x['hide_trending'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-x-route')).toBe('home');
    expect(forYouWrap.getAttribute('data-fl-x-for-you-tab')).toBe('true');
    expect(followingClickSpy).toHaveBeenCalledTimes(1);

    expect(isCollapsedPlaceholder(promotedCell)).toBe(true);
    expect(promotedCell.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(isCollapsedPlaceholder(organicCell)).toBe(false);
    expect(trendingSection.getAttribute('data-fl-x-widget')).toBe('trending');
    expect(trendingSection.getAttribute(COUNTED_ATTR)).toBe('true');

    // Re-scan must not double-count or double-click
    engine.applyState(state);
    await wait(50);
    expect(followingClickSpy).toHaveBeenCalledTimes(1);

    engine.destroy();
    engine = null;
    await wait(10);

    const adsTotal = itemsHidden
      .filter((ev) => ev.platform === 'x' && ev.contentType === 'ads')
      .reduce((sum, ev) => sum + ev.count, 0);
    expect(adsTotal).toBe(1);

    const recTotal = itemsHidden
      .filter((ev) => ev.platform === 'x' && ev.contentType === 'recommendations')
      .reduce((sum, ev) => sum + ev.count, 0);
    expect(recTotal).toBe(1);
  });

  it('redirects /explore to /home when redirect_explore is enabled', async () => {
    window.history.replaceState(null, '', '/explore/tabs/trending');
    const navigate = vi.fn();

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
    });

    await engine.start();
    const state = await store.getEffectiveState();
    state.rules.x['redirect_explore'] = true;
    state.defaultRedirects = { x: '/home' };
    engine.applyState(state);

    expect(navigate).toHaveBeenCalledWith('https://x.com/home');
  });
});
