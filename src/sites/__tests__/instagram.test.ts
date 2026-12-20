// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.instagram.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { createContentEngine } from '../../engine/controller.ts';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { instagramAdapter, resolveSiteAdapter } from '../index.ts';
import instagramCss from '../instagram.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('instagramAdapter', () => {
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

  it('resolves instagram.com and maps all 15 Instagram switches 1:1', () => {
    expect(resolveSiteAdapter('www.instagram.com')).toBe(instagramAdapter);

    const routeRuleKeys = new Set(
      instagramAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    for (const def of PLATFORM_SWITCHES.instagram) {
      const attr = `data-${def.cssKey}`;
      const covered =
        instagramCss.includes(attr) || routeRuleKeys.has(def.ruleKey);
      expect(covered, `Missing Instagram mapping for ${def.ruleKey}`).toBe(true);
    }

    // Avoid display: revert breaking host layouts and avoid blurring playing videos
    expect(instagramCss).not.toContain('display: revert');
    expect(instagramCss).not.toContain('article video');
  });

  it('collapses Stories tray & Reel feed cards with placeholders and avoids double counting', async () => {
    const main = document.createElement('main');
    main.setAttribute('role', 'main');

    const stories = document.createElement('div');
    stories.setAttribute('aria-label', 'Stories');
    stories.innerHTML = '<div>Story ring</div>';

    const reelArticle = document.createElement('article');
    const reelLink = document.createElement('a');
    reelLink.href = '/reel/ABC123/';
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    reelArticle.append(reelLink, video);

    const suggestedArticle = document.createElement('article');
    const header = document.createElement('header');
    const sugLabel = document.createElement('span');
    sugLabel.textContent = 'Suggested for you';
    header.appendChild(sugLabel);
    suggestedArticle.appendChild(header);

    const normalArticle = document.createElement('article');
    normalArticle.textContent = 'Regular following post';

    main.append(stories, reelArticle, suggestedArticle, normalArticle);

    // Outer layout section containing <main> must NOT be tagged as suggested accounts
    const outerSection = document.createElement('section');
    const outerHeading = document.createElement('span');
    outerHeading.textContent = 'Suggested for you';
    outerSection.append(outerHeading, main);

    // Sidebar suggested accounts widget (nested aside inside section must count once)
    const sugSection = document.createElement('section');
    const sugAside = document.createElement('aside');
    const sugAsideHeading = document.createElement('h3');
    sugAsideHeading.textContent = 'Suggested for you';
    sugAside.appendChild(sugAsideHeading);
    sugSection.appendChild(sugAside);
    document.body.append(outerSection, sugSection);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    const startPromise = engine.start();
    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('home');
    await startPromise;
    const state = await store.getEffectiveState();
    state.rules.instagram['hide_stories_tray'] = true;
    state.rules.instagram['hide_reels_feed'] = true;
    state.rules.instagram['hide_suggested_posts'] = true;
    state.rules.instagram['hide_suggested_accounts'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(stories)).toBe(true);
    expect(isCollapsedPlaceholder(reelArticle)).toBe(true);
    expect(isCollapsedPlaceholder(suggestedArticle)).toBe(true);
    expect(isCollapsedPlaceholder(normalArticle)).toBe(false);
    expect(outerSection.hasAttribute('data-fl-ig-suggested-accounts')).toBe(false);
    expect(sugSection.getAttribute('data-fl-ig-suggested-accounts')).toBe('true');
    expect(sugAside.hasAttribute('data-fl-ig-suggested-accounts')).toBe(false);
    expect(stories.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(reelArticle.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();

    // Re-apply must NOT double count
    engine.applyState(state);
    await wait(50);

    engine.destroy();
    engine = null;
    await wait(10);

    expect(
      itemsHidden
        .filter((e) => e.contentType === 'stories')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'reels')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'recommendations')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(2); // suggestedArticle + sugAside
  });

  it('hides / in-place, resolves /?variant=following separately, and redirects /reels/* and /explore/* cleanly', async () => {
    const navigate = vi.fn();
    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
    });

    const startPromise = engine.start();
    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('home');
    await startPromise;

    const state = await store.getEffectiveState();
    state.rules.instagram['redirect_reels'] = true;
    state.rules.instagram['redirect_explore'] = true;
    state.rules.instagram['hide_home_feed'] = true;
    state.defaultRedirects = { instagram: '/?variant=following' };

    engine.applyState(state);
    expect(navigate).not.toHaveBeenCalled();
    expect(
      document.documentElement.hasAttribute('data-fl-instagram-hide-home-feed'),
    ).toBe(true);

    // /?variant=following resolves to 'following' route so home-feed CSS does not hide it
    engine.destroy();
    engine = null;
    window.history.replaceState(null, '', '/?variant=following');
    const navigateLoop = vi.fn();
    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateLoop,
    });
    const followStart = engine.start();
    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('following');
    await followStart;
    engine.applyState(state);
    expect(navigateLoop).not.toHaveBeenCalled();

    // /reels/abc redirects cleanly
    engine.destroy();
    engine = null;
    window.history.replaceState(null, '', '/reels/abc/');
    const navigateReel = vi.fn();
    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateReel,
    });
    await engine.start();
    engine.applyState(state);
    expect(navigateReel).toHaveBeenCalledWith(
      'https://www.instagram.com/?variant=following',
    );

    // /explore/ redirects cleanly
    engine.destroy();
    engine = null;
    window.history.replaceState(null, '', '/explore/');
    const navigateExplore = vi.fn();
    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate: navigateExplore,
    });
    await engine.start();
    engine.applyState(state);
    expect(navigateExplore).toHaveBeenCalledWith(
      'https://www.instagram.com/?variant=following',
    );
  });
});
