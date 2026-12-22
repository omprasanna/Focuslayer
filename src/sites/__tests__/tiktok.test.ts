// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.tiktok.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createContentEngine } from '../../engine/controller.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { resolveSiteAdapter, tiktokAdapter } from '../index.ts';
import tiktokCss from '../tiktok.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('tiktokAdapter', () => {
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

  it('resolves tiktok.com and maps all 13 switches 1:1 without display: revert', () => {
    expect(resolveSiteAdapter('www.tiktok.com')).toBe(tiktokAdapter);

    const routeRuleKeys = new Set(
      tiktokAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    for (const def of PLATFORM_SWITCHES.tiktok) {
      const attr = `data-${def.cssKey}`;
      const covered =
        tiktokCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'stop_feed_autoplay_loop' ||
        def.ruleKey === 'block_entire_site';
      expect(covered, `Missing TikTok mapping for ${def.ruleKey}`).toBe(true);
    }

    expect(tiktokCss).not.toContain('display: revert');
  });

  it('stops feed autoplay loops and collapses For You items without affecting direct videos', async () => {
    const feed = document.createElement('div');
    feed.id = 'main-content-homepage_hot';
    const card = document.createElement('div');
    card.setAttribute('data-e2e', 'recommend-list-item-container');
    const video = document.createElement('video');
    video.loop = true;
    video.setAttribute('loop', '');
    video.autoplay = true;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    card.appendChild(video);
    feed.appendChild(card);
    document.body.appendChild(feed);

    engine = createContentEngine({
      adapter: tiktokAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    const startPromise = engine.start();
    // Route attribute must be set synchronously on start() for zero-FOUC
    expect(document.documentElement.getAttribute('data-fl-tiktok-route')).toBe('foryou');
    await startPromise;

    const state = await store.getEffectiveState();
    state.rules.tiktok['hide_for_you_feed'] = true;
    state.rules.tiktok['stop_feed_autoplay_loop'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-tiktok-route')).toBe('foryou');
    expect(isCollapsedPlaceholder(card)).toBe(true);
    expect(video.loop).toBe(false);
    expect(video.hasAttribute('loop')).toBe(false);
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('stops Following feed autoplay loops without muting or trapping visible videos', async () => {
    window.history.replaceState(null, '', '/following');
    const feed = document.createElement('div');
    feed.id = 'main-content-homepage_follow';
    const video = document.createElement('video');
    video.muted = false;
    video.loop = true;
    video.setAttribute('loop', '');
    video.autoplay = true;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    feed.appendChild(video);
    document.body.appendChild(feed);

    engine = createContentEngine({
      adapter: tiktokAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.tiktok['stop_feed_autoplay_loop'] = true;
    engine.applyState(state);
    await wait(50);

    expect(video.loop).toBe(false);
    expect(video.autoplay).toBe(false);
    expect(video.muted).toBe(false);
    expect(video.dataset.flMediaGuarded).toBeUndefined();
    expect(pauseSpy).toHaveBeenCalled();
  });

  it('redirects /foryou to /search in User Mode and /tiktokstudio/upload in Creator Mode, while allowing direct video URLs', async () => {
    const navigateUser = vi.fn();
    engine = createContentEngine({
      adapter: tiktokAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateUser,
    });
    await engine.start();

    const userState = await store.getEffectiveState();
    userState.activeMode = 'USER';
    userState.rules.tiktok['redirect_for_you'] = true;
    userState.defaultRedirects = {};
    engine.applyState(userState);
    expect(navigateUser).toHaveBeenCalledWith('https://www.tiktok.com/search');

    engine.destroy();
    engine = null;

    const navigateCreator = vi.fn();
    window.history.replaceState(null, '', '/foryou');
    engine = createContentEngine({
      adapter: tiktokAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateCreator,
    });
    await engine.start();

    const creatorState = await store.getEffectiveState();
    creatorState.activeMode = 'CREATOR';
    creatorState.rules.tiktok['redirect_for_you'] = true;
    creatorState.defaultRedirects = {};
    engine.applyState(creatorState);
    expect(navigateCreator).toHaveBeenCalledWith(
      'https://www.tiktok.com/tiktokstudio/upload',
    );

    // Direct video URL must NOT redirect
    engine.destroy();
    engine = null;
    window.history.replaceState(null, '', '/@creator/video/7400000000000000000');
    const navigateVideo = vi.fn();
    engine = createContentEngine({
      adapter: tiktokAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateVideo,
    });
    await engine.start();
    engine.applyState(userState);
    expect(navigateVideo).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-fl-tiktok-route')).toBe('video');
  });
});
