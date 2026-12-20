// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.facebook.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { createContentEngine } from '../../engine/controller.ts';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { facebookAdapter, resolveSiteAdapter } from '../index.ts';
import facebookCss from '../facebook.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('facebookAdapter', () => {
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

  it('resolves facebook.com and maps all 16 Facebook switches 1:1', () => {
    expect(resolveSiteAdapter('www.facebook.com')).toBe(facebookAdapter);

    const routeRuleKeys = new Set(
      facebookAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    const targetRuleKeys = new Set(
      facebookAdapter.domTargets.map((target) => target.ruleKey),
    );
    for (const def of PLATFORM_SWITCHES.facebook) {
      const attr = `data-${def.cssKey}`;
      const covered =
        facebookCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        targetRuleKeys.has(def.ruleKey);
      expect(covered, `Missing Facebook mapping for ${def.ruleKey}`).toBe(true);
    }
    expect(facebookCss).not.toContain('[role="article"] video');
  });

  it('keeps Sponsored posts visible by default (opt-in) and collapses them + Reels + Stories when enabled', async () => {
    const feed = document.createElement('div');
    feed.setAttribute('role', 'feed');

    const stories = document.createElement('div');
    stories.setAttribute('aria-label', 'Stories');

    const sponsoredUnit = document.createElement('div');
    sponsoredUnit.setAttribute('data-pagelet', 'FeedUnit_1');
    const spLabel = document.createElement('span');
    spLabel.textContent = 'Sponsored';
    const spVideo = document.createElement('video');
    const spPause = vi.spyOn(spVideo, 'pause').mockImplementation(() => {});
    sponsoredUnit.append(spLabel, spVideo);

    const organicUnit = document.createElement('div');
    organicUnit.setAttribute('data-pagelet', 'FeedUnit_2');
    const body = document.createElement('div');
    body.setAttribute('data-ad-preview', 'message');
    const word = document.createElement('span');
    word.textContent = 'Sponsored';
    body.appendChild(word);
    organicUnit.appendChild(body);

    const reelsUnit = document.createElement('div');
    reelsUnit.setAttribute('data-pagelet', 'FeedUnit_3');
    const reelsLink = document.createElement('a');
    reelsLink.href = '/reel/12345';
    reelsUnit.appendChild(reelsLink);

    // Organic post with a nested comment [role="article"] saying "Sponsored" must NOT collapse
    const commentedUnit = document.createElement('div');
    commentedUnit.setAttribute('data-pagelet', 'FeedUnit_4');
    const commentArticle = document.createElement('div');
    commentArticle.setAttribute('role', 'article');
    commentArticle.setAttribute('aria-label', 'Comment by Alice');
    const commentSpan = document.createElement('span');
    commentSpan.textContent = 'Sponsored';
    commentArticle.appendChild(commentSpan);
    commentedUnit.appendChild(commentArticle);

    feed.append(stories, sponsoredUnit, organicUnit, reelsUnit, commentedUnit);
    document.body.appendChild(feed);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    const startPromise = engine.start();
    // Route attribute must be set synchronously on start() for zero-FOUC
    expect(document.documentElement.getAttribute('data-fl-facebook-route')).toBe('home');
    await startPromise;
    await wait(50);

    // Safe Defaults: Sponsored posts MUST stay visible (opt-in)
    expect(isCollapsedPlaceholder(sponsoredUnit)).toBe(false);

    // Enable opt-in sponsored posts + reels + stories
    const state = await store.getEffectiveState();
    state.rules.facebook['hide_sponsored_posts'] = true;
    state.rules.facebook['hide_reels_feed'] = true;
    state.rules.facebook['hide_stories_tray'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(sponsoredUnit)).toBe(true);
    expect(spPause).toHaveBeenCalled();
    expect(isCollapsedPlaceholder(organicUnit)).toBe(false);
    expect(isCollapsedPlaceholder(commentedUnit)).toBe(false);
    expect(isCollapsedPlaceholder(commentArticle)).toBe(false);
    expect(isCollapsedPlaceholder(reelsUnit)).toBe(true);
    expect(isCollapsedPlaceholder(stories)).toBe(true);
    expect(sponsoredUnit.getAttribute(COUNTED_ATTR)).toBe('true');

    engine.destroy();
    engine = null;
    await wait(10);

    expect(
      itemsHidden
        .filter((e) => e.contentType === 'ads')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'reels')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'stories')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
  });

  it('redirects /reel/* to /?sk=h_chr when redirect_reels is enabled', async () => {
    window.history.replaceState(null, '', '/reel/999');
    const navigate = vi.fn();

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['redirect_reels'] = true;
    state.defaultRedirects = { facebook: '/?sk=h_chr' };
    engine.applyState(state);

    expect(navigate).toHaveBeenCalledWith('https://www.facebook.com/?sk=h_chr');
  });

  it('ignores /watch/ links inside post bodies or comments when hide_watch_videos is enabled', async () => {
    const feed = document.createElement('div');
    feed.setAttribute('role', 'feed');

    const watchUnit = document.createElement('div');
    watchUnit.setAttribute('data-pagelet', 'FeedUnit_watch');
    const topWatchLink = document.createElement('a');
    topWatchLink.href = '/watch/?v=123';
    watchUnit.appendChild(topWatchLink);

    const bodyWatchUnit = document.createElement('div');
    bodyWatchUnit.setAttribute('data-pagelet', 'FeedUnit_body_watch');
    const body = document.createElement('div');
    body.setAttribute('data-ad-preview', 'message');
    const bodyWatchLink = document.createElement('a');
    bodyWatchLink.href = '/watch/?v=456';
    body.appendChild(bodyWatchLink);
    bodyWatchUnit.appendChild(body);

    const commentWatchUnit = document.createElement('div');
    commentWatchUnit.setAttribute('data-pagelet', 'FeedUnit_comment_watch');
    const comment = document.createElement('div');
    comment.setAttribute('aria-label', 'Comment by Bob');
    const commentWatchLink = document.createElement('a');
    commentWatchLink.href = '/watch/?v=789';
    comment.appendChild(commentWatchLink);
    commentWatchUnit.appendChild(comment);

    feed.append(watchUnit, bodyWatchUnit, commentWatchUnit);
    document.body.appendChild(feed);

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_watch_videos'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(watchUnit)).toBe(true);
    expect(isCollapsedPlaceholder(bodyWatchUnit)).toBe(false);
    expect(isCollapsedPlaceholder(commentWatchUnit)).toBe(false);
  });
});
