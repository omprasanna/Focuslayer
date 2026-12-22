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
        targetRuleKeys.has(def.ruleKey) ||
        def.ruleKey === 'block_entire_site';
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

  it('collapses standalone Comet Reels shelf without [role="feed"] or FeedUnit wrapper, pauses video, preserves organic posts, and restores on toggle OFF', async () => {
    document.body.innerHTML = `
      <div role="main">
        <div class="organic-post-above">
          <p>Normal friend post above reels</p>
        </div>
        <div class="reels-shelf-card">
          <div class="shelf-header">
            <span>Reels</span>
          </div>
          <div class="shelf-carousel">
            <a href="/reel/111111">Reel 1</a>
            <a href="/reel/222222">Reel 2</a>
          </div>
        </div>
        <div class="organic-post-below">
          <p>Normal friend post below reels</p>
        </div>
      </div>
    `;

    const shelf = document.querySelector('.reels-shelf-card') as HTMLElement;
    const video = document.createElement('video');
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    shelf.querySelector('.shelf-carousel')!.appendChild(video);

    const itemsHidden: ItemsHiddenEvent[] = [];
    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch: vi.fn(async () => ({ ok: true, data: undefined })),
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_reels_feed'] = true;
    engine.applyState(state);
    await wait(60);

    expect(isCollapsedPlaceholder(shelf)).toBe(true);
    expect(shelf.getAttribute('data-fl-fb-reels-unit')).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(
      isCollapsedPlaceholder(document.querySelector('.organic-post-above') as HTMLElement),
    ).toBe(false);
    expect(
      isCollapsedPlaceholder(document.querySelector('.organic-post-below') as HTMLElement),
    ).toBe(false);

    // Toggle OFF restores shelf cleanly
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(isCollapsedPlaceholder(shelf)).toBe(false);
    expect(shelf.hasAttribute('data-fl-fb-reels-unit')).toBe(false);

    engine.destroy();
    engine = null;
    await wait(10);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'reels')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(1);
  });

  it('detects Home feed route at /login/identify/?ctx=recover and marks News Feed container', async () => {
    window.history.replaceState(null, '', '/login/identify/?ctx=recover');
    document.body.innerHTML = `
      <div role="banner">
        <a aria-label="Home" aria-current="page" href="/">Home</a>
      </div>
      <div role="main">
        <div aria-label="Stories">Stories tray</div>
        <h3>News Feed posts</h3>
        <div class="feed-posts-wrapper">
          <div>Post 1</div>
          <div>Post 2</div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_news_feed'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.documentElement.getAttribute('data-fl-facebook-route')).toBe('home');
    const feedWrapper = document.querySelector('.feed-posts-wrapper')!;
    expect(feedWrapper.getAttribute('data-fl-fb-news-feed')).toBe('true');
    // Stories stays independent
    expect(document.querySelector('[aria-label="Stories"]')?.hasAttribute('data-fl-fb-news-feed')).toBe(false);

    // Toggle OFF clears marker
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    expect(feedWrapper.hasAttribute('data-fl-fb-news-feed')).toBe(false);
  });

  it('hides middle-column News Feed below Stories/composer without [role="feed"] or heading', async () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div class="center-col">
            <div class="composer-slot"><span>What's on your mind, Soyam?</span></div>
            <div aria-label="Stories">Stories tray</div>
            <div class="pymk-slot"><span>People you may know</span></div>
            <div class="feed-post-slot"><p>It's Shyamal post</p></div>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_news_feed'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.querySelector('.composer-slot')?.hasAttribute('data-fl-fb-news-feed')).toBe(false);
    expect(document.querySelector('[aria-label="Stories"]')?.hasAttribute('data-fl-fb-news-feed')).toBe(false);
    expect(document.querySelector('.pymk-slot')?.getAttribute('data-fl-fb-news-feed')).toBe('true');
    expect(document.querySelector('.feed-post-slot')?.getAttribute('data-fl-fb-news-feed')).toBe('true');
  });

  it('hides People You May Know on profile page without hiding Profile header or tabs', async () => {
    window.history.replaceState(null, '', '/profile.php?id=61583820802764');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div class="profile-header">
            <h1>Soyam Sahoo</h1>
            <button>Add to story</button>
            <button>Edit profile</button>
          </div>
          <div class="pymk-card">
            <span>People You May Know</span>
            <a href="/friends">See all</a>
            <div><button>Add friend</button></div>
          </div>
          <div role="tablist"><span>All</span><span>About</span><span>Friends</span></div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_people_you_may_know'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(document.querySelector('.pymk-card') as HTMLElement)).toBe(true);
    expect(isCollapsedPlaceholder(document.querySelector('.profile-header') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('[role="tablist"]') as HTMLElement)).toBe(false);
  });

  it('hides /groups/discover suggestion sections and right-rail Contacts while preserving sidebar', async () => {
    window.history.replaceState(null, '', '/groups/discover');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="navigation" class="groups-sidebar">
          <a href="/groups/feed/">Your feed</a>
          <a href="/groups/discover/">Discover</a>
          <a href="/groups/joins/">Your groups</a>
          <button>Create new group</button>
        </div>
        <div role="main">
          <div class="groups-suggested-section">
            <h2>Suggested for you</h2>
            <p>Groups you might be interested in.</p>
            <button>Join group</button>
          </div>
          <div class="groups-more-section">
            <h2>More suggestions</h2>
            <button>Join group</button>
          </div>
        </div>
        <div role="complementary">
          <div class="contacts-section">
            <h3>Contacts</h3>
            <ul><li>Alice</li><li>Bob</li></ul>
          </div>
          <div class="sponsored-section">
            <h3>Sponsored</h3>
            <div>Ad content</div>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_groups_discover'] = true;
    state.rules.facebook['hide_right_rail_contacts'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(document.querySelector('.groups-suggested-section') as HTMLElement)).toBe(true);
    expect(isCollapsedPlaceholder(document.querySelector('.groups-more-section') as HTMLElement)).toBe(true);
    expect(isCollapsedPlaceholder(document.querySelector('.groups-sidebar') as HTMLElement)).toBe(false);
    expect(document.querySelector('.contacts-section')?.getAttribute('data-fl-fb-contacts')).toBe('true');
    expect(document.querySelector('.sponsored-section')?.hasAttribute('data-fl-fb-contacts')).toBe(false);
  });

  it('activates blank white screen, silences media, skips IntentionalityOverlay, and skips redirects when block_entire_site is enabled', async () => {
    window.history.replaceState(null, '', '/reels/123');
    document.body.innerHTML = `<div id="mount_0_0_root"><video></video></div>`;
    const video = document.querySelector('video')!;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
    const navigate = vi.fn();

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
      navigate,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['block_entire_site'] = true;
    state.rules.facebook['redirect_reels'] = true;
    state.intentionality = { ...state.intentionality, enabled: true };
    engine.applyState(state);
    await wait(30);

    expect(document.documentElement.getAttribute('data-fl-block-entire-site')).toBe('true');
    expect(document.documentElement.hasAttribute('data-fl-facebook-block-entire-site')).toBe(true);
    expect(pauseSpy).toHaveBeenCalled();
    expect(document.querySelector('focuslayer-intentionality-overlay')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not collapse a Facebook Profile page containing a /reel/ link when hide_reels_feed is enabled', async () => {
    window.history.replaceState(null, '', '/profile.php?id=100012345');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div class="profile-wrapper">
            <div class="profile-header">
              <h1>Jane Doe</h1>
              <button>Edit profile</button>
            </div>
            <div role="tablist"><span>Posts</span><span>Reels</span></div>
            <div class="profile-reel-slot">
              <a href="/reel/999888">Watch reel</a>
            </div>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_reels_feed'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(document.querySelector('.profile-header') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('[role="tablist"]') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('.profile-wrapper') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('.profile-reel-slot') as HTMLElement)).toBe(true);
  });

  it('does not climb out of the feed column on subsequent mutations under hide_news_feed', async () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div class="layout-row">
            <div class="center-col">
              <div class="composer-slot"><span>What's on your mind?</span></div>
              <div aria-label="Stories">Stories tray</div>
              <div class="feed-post-1">Post 1</div>
            </div>
            <div class="outer-sibling-panel">Legitimate side panel</div>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_news_feed'] = true;
    engine.applyState(state);
    await wait(50);

    expect(document.querySelector('.feed-post-1')?.getAttribute('data-fl-fb-news-feed')).toBe('true');
    expect(document.querySelector('.outer-sibling-panel')?.hasAttribute('data-fl-fb-news-feed')).toBe(false);

    // Trigger a second mutation after feed-post-1 is already stamped
    const extraPost = document.createElement('div');
    extraPost.className = 'feed-post-2';
    extraPost.textContent = 'Post 2';
    document.querySelector('.center-col')!.appendChild(extraPost);
    await wait(60);

    expect(extraPost.getAttribute('data-fl-fb-news-feed')).toBe('true');
    expect(document.querySelector('.outer-sibling-panel')?.hasAttribute('data-fl-fb-news-feed')).toBe(false);
  });

  it('collapses only the Sponsored article inside a shared [role="feed"] > div wrapper without hiding organic posts', async () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div role="feed">
            <div class="shared-wrapper">
              <div role="article" class="organic-article">
                <span>Alice</span>
                <p>Weekend hike photos</p>
              </div>
              <div role="article" class="sponsored-article">
                <header><span>Sponsored</span></header>
                <p>Buy widgets now</p>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_sponsored_posts'] = true;
    engine.applyState(state);
    await wait(50);

    expect(isCollapsedPlaceholder(document.querySelector('.shared-wrapper') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('.organic-article') as HTMLElement)).toBe(false);
    expect(isCollapsedPlaceholder(document.querySelector('.sponsored-article') as HTMLElement)).toBe(true);
  });

  it('does not collapse a Profile Reels tab link when hide_reels_feed is enabled without hide_reels_nav', async () => {
    window.history.replaceState(null, '', '/jane');
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="main">
          <div class="profile-header">
            <h1>Jane Doe</h1>
          </div>
          <div role="tablist">
            <a role="tab" href="/jane/">Posts</a>
            <a role="tab" class="profile-reels-tab" href="/jane/reels/">Reels</a>
          </div>
        </div>
      </div>
    `;

    engine = createContentEngine({
      adapter: facebookAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.facebook['hide_reels_feed'] = true;
    state.rules.facebook['hide_reels_nav'] = false;
    engine.applyState(state);
    await wait(50);

    expect(
      isCollapsedPlaceholder(document.querySelector('.profile-reels-tab') as HTMLElement),
    ).toBe(false);
    expect(
      document.querySelector('.profile-reels-tab')?.hasAttribute('data-fl-fb-reels-unit'),
    ).toBe(false);
  });
});
