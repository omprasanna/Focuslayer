// @vitest-environment happy-dom
// @vitest-environment-options { "url": "https://www.reddit.com/" }
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { ItemsHiddenEvent } from '../../engine/analyticsBuffer.ts';
import { createContentEngine } from '../../engine/controller.ts';
import { COUNTED_ATTR } from '../../engine/counting.ts';
import { isCollapsedPlaceholder } from '../../engine/placeholder.ts';
import { createStorageStore } from '../../storage/store.ts';
import { PLATFORM_SWITCHES } from '../../storage/switchRegistry.ts';
import { redditAdapter, resolveSiteAdapter } from '../index.ts';
import redditCss from '../reddit.css?raw';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('redditAdapter', () => {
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

  it('resolves reddit.com and maps all 16 Reddit switches 1:1', () => {
    expect(resolveSiteAdapter('www.reddit.com')).toBe(redditAdapter);
    expect(resolveSiteAdapter('old.reddit.com')).toBe(redditAdapter);

    const routeRuleKeys = new Set(
      redditAdapter.blockedRoutes.map((route) => route.ruleKey),
    );
    const targetRuleKeys = new Set(
      redditAdapter.domTargets.map((target) => target.ruleKey),
    );

    for (const def of PLATFORM_SWITCHES.reddit) {
      const attr = `data-${def.cssKey}`;
      const covered =
        redditCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        targetRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'block_entire_site';
      expect(covered, `Missing Reddit mapping for ${def.ruleKey}`).toBe(true);
    }

    // Avoid display: revert breaking host layouts and avoid blurring active videos
    expect(redditCss).not.toContain('display: revert');
    expect(redditCss).not.toMatch(/shreddit-player\s*\{/);
  });

  it('handles Shreddit ads, recommended posts, classic promoted posts, and open shadowRoot metrics', async () => {
    const feed = document.createElement('shreddit-feed');

    const adPost = document.createElement('shreddit-ad-post');
    const adContent = document.createElement('div');
    adContent.textContent = 'Sponsored';
    adPost.appendChild(adContent);

    const recPost = document.createElement('shreddit-post');
    recPost.setAttribute('recommendation-source', 'trending');
    const recShadow = recPost.attachShadow({ mode: 'open' });
    const scoreEl = document.createElement('span');
    scoreEl.setAttribute('data-testid', 'post-vote-score');
    scoreEl.textContent = '4.2k';
    recShadow.appendChild(scoreEl);

    const organicPost = document.createElement('shreddit-post');
    const organicShadow = organicPost.attachShadow({ mode: 'open' });
    const organicScore = document.createElement('span');
    organicScore.setAttribute('data-testid', 'post-vote-score');
    organicScore.textContent = '128';
    organicShadow.appendChild(organicScore);

    const classicAd = document.createElement('div');
    classicAd.className = 'promotedlink';

    feed.append(adPost, recPost, organicPost, classicAd);
    document.body.appendChild(feed);

    const itemsHidden: ItemsHiddenEvent[] = [];
    const sendAnalyticsBatch = vi.fn(async () => ({ ok: true, data: undefined }));

    engine = createContentEngine({
      adapter: redditAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch,
    });

    const startPromise = engine.start();
    // Route attribute must be set synchronously at start() for zero-FOUC
    expect(document.documentElement.getAttribute('data-fl-reddit-route')).toBe('home');
    await startPromise;
    const state = await store.getEffectiveState();
    state.rules.reddit['hide_promoted_posts'] = true;
    state.rules.reddit['hide_recommended_communities'] = true;
    state.rules.reddit['hide_upvotes'] = true;
    state.rules.reddit['hide_comment_counts'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-reddit-route')).toBe('home');
    expect(isCollapsedPlaceholder(adPost)).toBe(true);
    expect(isCollapsedPlaceholder(classicAd)).toBe(true);
    expect(isCollapsedPlaceholder(recPost)).toBe(true);
    expect(isCollapsedPlaceholder(organicPost)).toBe(false);
    expect(adPost.getAttribute(COUNTED_ATTR)).toBe('true');
    expect(recPost.getAttribute(COUNTED_ATTR)).toBe('true');

    // Open shadowRoot style injected for Shreddit metrics
    const injectedStyle = organicShadow.getElementById(
      'focuslayer-shreddit-metrics',
    );
    expect(injectedStyle).not.toBeNull();
    expect(injectedStyle?.textContent).toContain('post-vote-score');
    expect(injectedStyle?.textContent).toContain('comment-count');

    // Disabling only hide_upvotes updates shadow style in place without dropping hide_comment_counts
    const commentOnlyState = structuredClone(state);
    commentOnlyState.rules.reddit['hide_upvotes'] = false;
    engine.applyState(commentOnlyState);
    const updatedStyle = organicShadow.getElementById(
      'focuslayer-shreddit-metrics',
    );
    expect(updatedStyle).not.toBeNull();
    expect(updatedStyle?.textContent).not.toContain('post-vote-score');
    expect(updatedStyle?.textContent).toContain('comment-count');

    // Re-apply must NOT double-count
    engine.applyState(state);
    await wait(50);

    // Turning OFF metrics removes shadowRoot style cleanly
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(50);
    expect(
      organicShadow.getElementById('focuslayer-shreddit-metrics'),
    ).toBeNull();

    engine.destroy();
    engine = null;
    await wait(10);

    const adsCount = itemsHidden
      .filter((ev) => ev.platform === 'reddit' && ev.contentType === 'ads')
      .reduce((sum, ev) => sum + ev.count, 0);
    expect(adsCount).toBe(2); // shreddit-ad-post + .promotedlink

    const recCount = itemsHidden
      .filter(
        (ev) =>
          ev.platform === 'reddit' && ev.contentType === 'recommendations',
      )
      .reduce((sum, ev) => sum + ev.count, 0);
    expect(recCount).toBe(1);
  });
});
