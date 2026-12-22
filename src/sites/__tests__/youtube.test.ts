// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.youtube.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { createContentEngine } from '../../engine/controller.ts';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { resolveSiteAdapter, youtubeAdapter } from '../index.ts';
import youtubeCss from '../youtube.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('youtubeAdapter', () => {
  let store: ReturnType<typeof createStorageStore>;
  let engine: ReturnType<typeof createContentEngine> | null = null;

  beforeEach(async () => {
    fakeBrowser.reset();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.className = '';
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    engine?.destroy();
    engine = null;
  });

  it('resolves youtube.com and maps all 20 YouTube switches 1:1', () => {
    expect(resolveSiteAdapter('www.youtube.com')).toBe(youtubeAdapter);
    expect(resolveSiteAdapter('m.youtube.com')).toBe(youtubeAdapter);

    const routeRuleKeys = new Set(
      youtubeAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    const targetRuleKeys = new Set(
      youtubeAdapter.domTargets.map((target) => target.ruleKey),
    );

    for (const def of PLATFORM_SWITCHES.youtube) {
      const attr = `data-${def.cssKey}`;
      const covered =
        youtubeCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        targetRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'block_entire_site';
      expect(covered, `Missing YouTube mapping for ${def.ruleKey}`).toBe(true);
    }

    // Do not break host flex/grid layouts with display: revert !important
    expect(youtubeCss).not.toContain('display: revert');
    expect(youtubeCss).not.toContain('yt-spec-icon-badge-shape__badge');
  });

  it('collapses Shorts shelves, marks data-fl-counted once, and emits ITEMS_HIDDEN', async () => {
    const app = document.createElement('ytd-app');
    const manager = document.createElement('div');
    manager.id = 'page-manager';
    const browse = document.createElement('ytd-browse');
    browse.setAttribute('page-subtype', 'home');
    const shelf = document.createElement('ytd-reel-shelf-renderer');
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    shelf.appendChild(video);
    browse.appendChild(shelf);
    manager.appendChild(browse);
    app.appendChild(manager);
    document.body.appendChild(app);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: youtubeAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    await engine.start();
    const state = await store.getEffectiveState();
    state.rules.youtube['hide_shorts_home'] = true;

    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(shelf)).toBe(true);
    expect(shelf.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(video.muted).toBe(true);

    // Re-applying the same state must NOT double-count the shelf
    engine.applyState(state);
    await wait(50);

    engine.destroy();
    engine = null;
    await wait(10);

    const shortsEvents = itemsHidden.filter(
      (event) => event.platform === 'youtube' && event.contentType === 'shorts',
    );
    const totalCount = shortsEvents.reduce((sum, ev) => sum + ev.count, 0);
    expect(totalCount).toBe(1);
  });

  it('redirects /shorts/<id> to /watch?v=<id> even when defaultRedirects.youtube is set, redirects bare /shorts, and keeps hide_home_feed on /', async () => {
    window.history.replaceState(null, '', '/shorts/dQw4w9WgXcQ');
    const navigate = vi.fn();

    engine = createContentEngine({
      adapter: youtubeAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
    });

    await engine.start();

    const stateToWatch = await store.getEffectiveState();
    stateToWatch.rules.youtube['redirect_shorts_to_watch'] = true;
    stateToWatch.defaultRedirects = { youtube: '/feed/subscriptions' };
    engine.applyState(stateToWatch);

    expect(navigate).toHaveBeenCalledWith(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );

    engine.destroy();
    engine = null;

    window.history.replaceState(null, '', '/shorts/');
    const navigateSubs = vi.fn();
    engine = createContentEngine({
      adapter: youtubeAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateSubs,
    });
    await engine.start();

    const stateToSubs = await store.getEffectiveState();
    stateToSubs.rules.youtube['redirect_shorts_to_watch'] = true;
    stateToSubs.defaultRedirects = { youtube: '/feed/subscriptions' };
    engine.applyState(stateToSubs);

    expect(navigateSubs).toHaveBeenCalledWith(
      'https://www.youtube.com/feed/subscriptions',
    );

    engine.destroy();
    engine = null;

    // hide_home_feed hides the feed via CSS on / without redirecting away
    window.history.replaceState(null, '', '/');
    const navigateHome = vi.fn();
    engine = createContentEngine({
      adapter: youtubeAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateHome,
    });
    await engine.start();

    const homeState = await store.getEffectiveState();
    homeState.rules.youtube['hide_home_feed'] = true;
    homeState.defaultRedirects = { youtube: '/feed/subscriptions' };
    engine.applyState(homeState);

    expect(navigateHome).not.toHaveBeenCalled();
    expect(
      document.documentElement.hasAttribute('data-fl-youtube-hide-home-feed'),
    ).toBe(true);
  });

  it('does not double-count nested ad slot renderers', async () => {
    const adSlot = document.createElement('ytd-ad-slot-renderer');
    const nestedLayout = document.createElement('ytd-in-feed-ad-layout-renderer');
    adSlot.appendChild(nestedLayout);
    document.body.appendChild(adSlot);

    const itemsHidden: ItemsHiddenEvent[] = [];
    engine = createContentEngine({
      adapter: youtubeAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch: vi.fn(async () => ({ ok: true, data: undefined })),
    });

    await engine.start();
    const state = await store.getEffectiveState();
    state.rules.youtube['hide_merch_shelf'] = true;
    engine.applyState(state);
    await wait(50);

    engine.destroy();
    engine = null;
    await wait(10);

    const adsCount = itemsHidden
      .filter((event) => event.platform === 'youtube' && event.contentType === 'ads')
      .reduce((sum, ev) => sum + ev.count, 0);
    expect(adsCount).toBe(1);
  });
});
