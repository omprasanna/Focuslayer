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
        linkedinCss.includes(attr) || def.ruleKey === 'block_entire_site',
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

  it('hides 2025/2026 LinkedIn SDUI news feed, sort bar, premium upsell, right-rail ad, and floating messaging overlay while preserving composer & nav', async () => {
    document.body.innerHTML = `
      <div class="application-outlet">
        <header>
          <nav>
            <a href="/jobs/">Jobs</a>
            <a href="/messaging/">Messaging</a>
            <a href="/notifications/">Notifications</a>
            <a href="/search/">Search</a>
            <a href="/company/premium-logistics/">Premium Logistics</a>
          </nav>
          <a class="_abc123" href="/try-offer">Activate Premium for ₹0</a>
        </header>
        <main class="_obfMain">
          <div class="_obfFeedCol">
            <div class="_obfComposer">
              <button type="button">Start a post</button>
              <span>Video</span><span>Photo</span><span>Write article</span>
            </div>
            <div class="_obfSortWrap">
              <button type="button">Sort by: Top</button>
            </div>
            <div class="_obfPost1" data-testid="post-one">Post from feed 1</div>
            <div data-testid="mainFeed">
              <div role="listitem">SDUI Feed Item 1</div>
              <div role="listitem">SDUI Feed Item 2</div>
            </div>
            <div data-testid="newsletter-card">My Newsletter</div>
          </div>
          <aside class="_obfRightRail">
            <div class="_obfAdCard">
              <p>See who's hiring on LinkedIn</p>
            </div>
            <iframe title="advertisement banner" srcdoc=""></iframe>
          </aside>
        </main>
        <aside aria-label="Messaging overlay">
          <button type="button">Messaging</button>
        </aside>
      </div>
    `;

    const itemsHidden: ItemsHiddenEvent[] = [];
    engine = createContentEngine({
      adapter: linkedinAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch: vi.fn(async () => ({ ok: true, data: undefined })),
    });

    await engine.start();
    const state = await store.getEffectiveState();
    state.rules.linkedin['hide_news_feed'] = true;
    state.rules.linkedin['hide_feed_sort_algorithmic'] = true;
    state.rules.linkedin['hide_premium_upsells'] = true;
    state.rules.linkedin['hide_right_rail_ads'] = true;
    state.rules.linkedin['hide_messaging_overlay'] = true;
    engine.applyState(state);
    await wait(60);

    // Feed items & sort bar marked for hiding (sort row keeps SORT_ATTR only)
    expect(document.querySelector('[data-testid="post-one"]')?.getAttribute('data-fl-li-feed-item')).toBe('true');
    const sduiItems = document.querySelectorAll('[data-testid="mainFeed"] [role="listitem"]');
    expect(sduiItems[0]?.getAttribute('data-fl-li-feed-item')).toBe('true');
    expect(sduiItems[1]?.getAttribute('data-fl-li-feed-item')).toBe('true');
    const sortWrap = document.querySelector('._obfSortWrap')!;
    expect(sortWrap.getAttribute('data-fl-li-sort')).toBe('true');
    expect(sortWrap.hasAttribute('data-fl-li-feed-item')).toBe(false);

    // Dynamically appended feed sibling after first pass MUST still be hidden via sortRow fallback
    const dynamicPost = document.createElement('div');
    dynamicPost.setAttribute('data-testid', 'post-dynamic');
    dynamicPost.textContent = 'Post loaded on scroll';
    document.querySelector('._obfFeedCol')?.appendChild(dynamicPost);
    await wait(60);
    expect(dynamicPost.getAttribute('data-fl-li-feed-item')).toBe('true');

    // Disabling hide_news_feed while hide_feed_sort_algorithmic remains ON keeps SORT_ATTR
    const sortOnlyState = await store.getEffectiveState();
    sortOnlyState.rules.linkedin['hide_feed_sort_algorithmic'] = true;
    sortOnlyState.rules.linkedin['hide_news_feed'] = false;
    engine.applyState(sortOnlyState);
    await wait(40);
    expect(document.querySelectorAll('[data-fl-li-feed-item]')).toHaveLength(0);
    expect(sortWrap.getAttribute('data-fl-li-sort')).toBe('true');

    // Re-apply full test state before verifying all remaining rules
    engine.applyState(state);
    await wait(40);

    // Premium upsell, right-rail ad card/iframe, and messaging overlay marked
    expect(document.querySelector('._abc123')?.getAttribute('data-fl-li-premium')).toBe('true');
    expect(document.querySelector('._obfAdCard')?.getAttribute('data-fl-li-right-ad')).toBe('true');
    expect(document.querySelector('iframe[title="advertisement banner"]')?.getAttribute('data-fl-li-right-ad')).toBe('true');
    expect(document.querySelector('aside[aria-label="Messaging overlay"]')?.getAttribute('data-fl-li-msg-overlay')).toBe('true');

    // Strictly preserved: composer ("Start a post"), Jobs, Messaging nav, Notifications, Search
    expect(document.querySelector('._obfComposer')?.hasAttribute('data-fl-li-feed-item')).toBe(false);
    expect(document.querySelector('nav a[href="/jobs/"]')?.hasAttribute('data-fl-li-premium')).toBe(false);
    expect(document.querySelector('nav a[href="/messaging/"]')?.hasAttribute('data-fl-li-msg-overlay')).toBe(false);
    expect(document.querySelector('nav a[href="/notifications/"]')?.hasAttribute('data-fl-li-feed-item')).toBe(false);
    expect(document.querySelector('nav a[href="/search/"]')?.hasAttribute('data-fl-li-feed-item')).toBe(false);

    // Live toggle OFF restores all stamped attributes cleanly
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(document.querySelectorAll('[data-fl-li-feed-item]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-li-sort]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-li-premium]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-li-right-ad]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-li-msg-overlay]')).toHaveLength(0);

    // Confirm messaging overlay selector is scoped away on /messaging/ route
    expect(linkedinCss).toContain('html:not([data-fl-linkedin-route="messaging"])');
    expect(linkedinCss).toContain('[data-testid="mainFeed"]');
    expect(linkedinCss).toContain('[data-fl-li-feed-item="true"]');
    expect(linkedinCss).toContain(
      'html[data-fl-linkedin-route="feed"][data-fl-linkedin-hide-news-feed] [data-fl-li-sort="true"]',
    );

    // Ensure broad false-positive selectors were removed
    expect(linkedinCss).not.toContain('a[href*="premium" i]');
    expect(linkedinCss).toContain(':not([data-testid*="newsletter" i])');
    expect(linkedinCss).toContain(':not([data-view-name*="newsletter" i])');
    expect(
      document.querySelector('a[href="/company/premium-logistics/"]')!.matches('a[href*="/premium/"], a[href*="/premium?"], a[href*="/try-premium"]'),
    ).toBe(false);
    expect(
      document.querySelector('[data-testid="newsletter-card"]')!.matches('[data-testid*="news" i]:not([data-testid*="newsletter" i])'),
    ).toBe(false);
  });
});
