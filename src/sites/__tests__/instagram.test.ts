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
        instagramCss.includes(attr) ||
        routeRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'block_entire_site';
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

  it('hides modern Comet comments, follower counts, like/view counts, suggested accounts, suggested posts divider, and restores cleanly', async () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <main>
          <header class="profile-header">
            <h1>acme_creator</h1>
            <button>Follow</button>
            <ul>
              <li class="followers-stat"><span>12.4K followers</span></li>
              <li class="following-stat"><span>350 following</span></li>
            </ul>
          </header>

          <div class="feed-col">
            <article class="following-post">
              <div class="action-bar">
                <button><svg aria-label="Like"></svg></button>
                <span class="like-num">420</span>
                <button><svg aria-label="Comment"></svg></button>
                <span class="comment-num">19</span>
              </div>
              <div class="likes-text"><span>1,234 likes</span></div>
              <div class="liked-by-text"><span>Liked by alice and 42 others</span></div>
              <div class="views-text"><span>5.2K views</span></div>
              <button class="view-comments-btn">View all 142 comments</button>
              <form class="comment-form">
                <textarea placeholder="Add a comment..."></textarea>
              </form>
            </article>

            <div class="suggested-divider"><span>Suggested Posts</span></div>

            <article class="after-divider-post">
              <p>Algorithmic post after divider</p>
            </article>

            <article class="inline-suggested-post">
              <div><span>Suggested for you</span></div>
              <p>Inline recommendation</p>
            </article>
          </div>
        </main>

        <div class="right-sidebar">
          <div class="suggested-accounts-widget">
            <div class="widget-header">
              <span>Suggested for you</span>
              <a href="/explore/people/">See All</a>
            </div>
            <div class="row"><span>bob</span><button>Follow</button></div>
          </div>
        </div>

        <div role="dialog" class="post-modal">
          <ul class="comment-thread">
            <li>
              <span>Great photo!</span>
              <button>Reply</button>
            </li>
          </ul>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.instagram['hide_comments'] = true;
    state.rules.instagram['hide_follower_counts'] = true;
    state.rules.instagram['hide_like_counts'] = true;
    state.rules.instagram['hide_suggested_accounts'] = true;
    state.rules.instagram['hide_suggested_posts'] = true;
    engine.applyState(state);
    await wait(60);

    // Comments hidden (while post itself stays visible)
    expect(document.querySelector('.view-comments-btn')?.getAttribute('data-fl-ig-comments')).toBe('true');
    expect(document.querySelector('.comment-form')?.getAttribute('data-fl-ig-comments')).toBe('true');
    expect(document.querySelector('.comment-thread')?.getAttribute('data-fl-ig-comments')).toBe('true');
    expect(document.querySelector('.comment-num')?.getAttribute('data-fl-ig-comments')).toBe('true');
    expect(isCollapsedPlaceholder(document.querySelector('.following-post') as HTMLElement)).toBe(false);

    // Follower counts hidden (while profile h1 & Follow stay untouched)
    expect(document.querySelector('.followers-stat')?.getAttribute('data-fl-ig-follower-count')).toBe('true');
    expect(document.querySelector('.following-stat')?.getAttribute('data-fl-ig-follower-count')).toBe('true');
    expect(document.querySelector('h1')?.hasAttribute('data-fl-ig-follower-count')).toBe(false);

    // Like & view counts hidden
    expect(document.querySelector('.like-num')?.getAttribute('data-fl-ig-like-count')).toBe('true');
    expect(document.querySelector('.likes-text span')?.getAttribute('data-fl-ig-like-count')).toBe('true');
    expect(document.querySelector('.liked-by-text span')?.getAttribute('data-fl-ig-like-count')).toBe('true');
    expect(document.querySelector('.views-text span')?.getAttribute('data-fl-ig-like-count')).toBe('true');

    // Suggested accounts Comet <div> sidebar widget hidden (main untouched)
    expect(document.querySelector('.suggested-accounts-widget')?.getAttribute('data-fl-ig-suggested-accounts')).toBe('true');
    expect(document.querySelector('main')?.hasAttribute('data-fl-ig-suggested-accounts')).toBe(false);

    // Suggested Posts divider + subsequent article + inline suggested post collapsed
    expect(document.querySelector('.suggested-divider')?.getAttribute('data-fl-ig-suggested-post')).toBe('true');
    expect(isCollapsedPlaceholder(document.querySelector('.after-divider-post') as HTMLElement)).toBe(true);
    expect(isCollapsedPlaceholder(document.querySelector('.inline-suggested-post') as HTMLElement)).toBe(true);

    // Live toggle OFF restores all markers
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(document.querySelectorAll('[data-fl-ig-comments]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-ig-follower-count]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-ig-like-count]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-ig-suggested-accounts]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-fl-ig-suggested-post]')).toHaveLength(0);
  });

  it('hides Explore grid tiles on /explore/ without role="main", silences video, and preserves search input', async () => {
    window.history.replaceState(null, '', '/explore/');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <main>
          <div class="search-box">
            <input type="search" placeholder="Search" />
          </div>
          <div class="grid-wrapper">
            <div class="tile-1"><a href="/p/POST1/">Post 1</a></div>
            <div class="tile-2"><a href="/reel/REEL2/"><video></video></a></div>
          </div>
        </main>
      </div>
    `;

    const video = document.querySelector('video')!;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});

    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.instagram['hide_explore_grid'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('explore');
    expect(document.querySelector('.tile-1')?.getAttribute('data-fl-ig-explore-grid')).toBe('true');
    expect(document.querySelector('.tile-2')?.getAttribute('data-fl-ig-explore-grid')).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(document.querySelector('.search-box')?.hasAttribute('data-fl-ig-explore-grid')).toBe(false);

    // Toggle OFF clears markers
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(document.querySelectorAll('[data-fl-ig-explore-grid]')).toHaveLength(0);
  });

  it('hides 2026 inline action-bar like, repost, and share counts across all Comet encodings without hiding icons', async () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <main>
          <article class="post-2026">
            <div class="action-bar-2026">
              <div class="like-group">
                <div>
                  <div role="button" class="like-btn">
                    <svg><title>Like</title></svg>
                  </div>
                </div>
                <div class="like-count-wrap">
                  <span role="button"><span>3,962</span></span>
                </div>
              </div>
              <div role="button" aria-label="Comment" class="comment-btn">
                <svg></svg>
              </div>
              <div role="button" aria-label="Repost" class="repost-btn">
                <svg></svg>
                <span class="repost-count-wrap"><span>202</span></span>
              </div>
              <button aria-label="Share" class="share-btn">
                <svg></svg>
              </button>
              <span class="share-count"><span>32</span></span>
            </div>
          </article>
        </main>
      </div>
    `;

    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.instagram['hide_like_counts'] = true;
    engine.applyState(state);
    await wait(60);

    // All three engagement counts are hidden
    expect(document.querySelector('.like-count-wrap')?.getAttribute('data-fl-ig-like-count')).toBe('true');
    expect(document.querySelector('.repost-count-wrap')?.getAttribute('data-fl-ig-like-count')).toBe('true');
    expect(document.querySelector('.share-count')?.getAttribute('data-fl-ig-like-count')).toBe('true');

    // No <svg> or container holding an <svg> is ever marked hidden
    for (const el of document.querySelectorAll('[data-fl-ig-like-count]')) {
      expect(el.matches('svg')).toBe(false);
      expect(el.querySelector('svg')).toBeNull();
    }
    expect(document.querySelector('.like-btn')?.hasAttribute('data-fl-ig-like-count')).toBe(false);
    expect(document.querySelector('.comment-btn')?.hasAttribute('data-fl-ig-like-count')).toBe(false);
    expect(document.querySelector('.repost-btn')?.hasAttribute('data-fl-ig-like-count')).toBe(false);
    expect(document.querySelector('.share-btn')?.hasAttribute('data-fl-ig-like-count')).toBe(false);

    // Live toggle OFF removes all markers cleanly
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(document.querySelectorAll('[data-fl-ig-like-count]')).toHaveLength(0);
  });

  it('preserves /direct/ DMs from hide_comments and hide_like_counts and maps /explore/people/ to explore-people route', async () => {
    window.history.replaceState(null, '', '/direct/t/12345/');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <main>
          <ul class="dm-thread">
            <li>
              <span>Hey, check this out</span>
              <button>Reply</button>
              <button aria-label="Like"><svg></svg></button>
              <span class="dm-reaction-num">1</span>
            </li>
          </ul>
          <form class="dm-reply-form">
            <textarea placeholder="Message..."></textarea>
          </form>
        </main>
      </div>
    `;

    engine = createContentEngine({
      adapter: instagramAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.instagram['hide_comments'] = true;
    state.rules.instagram['hide_like_counts'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('direct');
    expect(document.querySelector('.dm-thread')?.hasAttribute('data-fl-ig-comments')).toBe(false);
    expect(document.querySelector('.dm-reaction-num')?.hasAttribute('data-fl-ig-like-count')).toBe(false);

    // /explore/people/ must NOT receive data-fl-instagram-route="explore"
    window.history.replaceState(null, '', '/explore/people/');
    engine.applyState(state);
    await wait(30);
    expect(document.documentElement.getAttribute('data-fl-instagram-route')).toBe('explore-people');
  });
});
