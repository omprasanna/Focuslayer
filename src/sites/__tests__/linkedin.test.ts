// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.linkedin.com/feed/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { createContentEngine } from '../../engine/controller.ts';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { linkedinAdapter, resolveSiteAdapter } from '../index.ts';
import linkedinCss from '../linkedin.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('linkedinAdapter', () => {
  let store: ReturnType<typeof createStorageStore>;
  let engine: ReturnType<typeof createContentEngine> | null = null;

  beforeEach(async () => {
    fakeBrowser.reset();
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    document.documentElement.className = '';
    sessionStorage.clear();
    window.history.replaceState(null, '', '/feed/');
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date('2026-12-20T10:00:00.000Z'));
  });

  afterEach(() => {
    engine?.destroy();
    engine = null;
  });

  it('resolves linkedin.com and maps all 14 switches 1:1 without display: revert', () => {
    expect(resolveSiteAdapter('www.linkedin.com')).toBe(linkedinAdapter);

    for (const def of PLATFORM_SWITCHES.linkedin) {
      const attr = `data-${def.cssKey}`;
      expect(
        linkedinCss.includes(attr),
        `Missing LinkedIn mapping for ${def.ruleKey}`,
      ).toBe(true);
    }

    expect(linkedinCss).not.toContain('display: revert');
    expect(linkedinCss).not.toContain('.feed-shared-linkedin-video video');
  });

  it('collapses promoted & suggested posts, avoids description false positives, and counts once', async () => {
    const main = document.createElement('main');
    main.className = 'scaffold-layout__main';

    const promoted = document.createElement('div');
    promoted.className = 'feed-shared-update-v2';
    const promLabel = document.createElement('span');
    promLabel.textContent = 'Promoted';
    promoted.appendChild(promLabel);

    const suggested = document.createElement('div');
    suggested.className = 'feed-shared-update-v2';
    const sugLabel = document.createElement('span');
    sugLabel.textContent = 'Suggested';
    suggested.appendChild(sugLabel);

    const organic = document.createElement('div');
    organic.className = 'feed-shared-update-v2';
    const desc = document.createElement('div');
    desc.className = 'feed-shared-update-v2__description';
    const descWord = document.createElement('span');
    descWord.textContent = 'Promoted';
    desc.appendChild(descWord);
    organic.appendChild(desc);

    // Comment saying "Promoted" must NOT collapse organic post
    const commentedPost = document.createElement('div');
    commentedPost.className = 'feed-shared-update-v2';
    const commentsList = document.createElement('div');
    commentsList.className = 'comments-comments-list';
    const commentSpan = document.createElement('span');
    commentSpan.textContent = 'Promoted';
    commentsList.appendChild(commentSpan);
    commentedPost.appendChild(commentsList);

    main.append(promoted, suggested, organic, commentedPost);
    document.body.appendChild(main);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const navigate = vi.fn();
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: linkedinAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    const startPromise = engine.start();
    // Route attribute must be set synchronously on start() for zero-FOUC
    expect(document.documentElement.getAttribute('data-fl-linkedin-route')).toBe('feed');
    await startPromise;
    const state = await store.getEffectiveState();
    state.rules.linkedin['hide_news_feed'] = true;
    state.rules.linkedin['hide_promoted_posts'] = true;
    state.rules.linkedin['hide_suggested_posts'] = true;
    state.defaultRedirects = { linkedin: '/jobs/' };
    engine.applyState(state);
    await wait(50);

    // hide_news_feed hides in-place on /feed/ without redirecting away
    expect(navigate).not.toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-fl-linkedin-route')).toBe('feed');
    expect(isCollapsedPlaceholder(promoted)).toBe(true);
    expect(isCollapsedPlaceholder(suggested)).toBe(true);
    expect(isCollapsedPlaceholder(organic)).toBe(false);
    expect(isCollapsedPlaceholder(commentedPost)).toBe(false);
    expect(promoted.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(suggested.getAttribute(COUNTED_ATTR)).toBe('true');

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
        .filter((e) => e.contentType === 'recommendations')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
  });
});
