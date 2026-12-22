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

  it('hides all 12 reported 2025/2026 X switches while preserving icons, composer, search, and analytics links, and restores on toggle OFF', async () => {
    document.body.innerHTML = `
      <div id="react-root">
        <header role="banner">
          <nav role="navigation">
            <a href="/home" class="nav-home">Home</a>
            <a href="/i/communities" class="nav-communities"><span>Communities</span></a>
            <a href="/i/premium_sign_up" class="nav-premium"><span>Premium</span></a>
          </nav>
        </header>

        <main role="main">
          <div data-testid="primaryColumn">
            <div data-testid="ScrollSnap-List">
              <div role="tab" aria-selected="true" class="tab-for-you"><span>For you</span></div>
              <div role="tab" aria-selected="false" class="tab-following"><span>Following</span></div>
            </div>

            <div class="inline-composer">
              <div data-testid="tweetTextarea_0" contenteditable="true"></div>
              <button data-testid="tweetButtonInline">Post</button>
            </div>

            <section class="home-timeline-section">
              <div data-testid="cellInnerDiv" class="tweet-cell">
                <article data-testid="tweet">
                  <div data-testid="tweetText"><span>Hello world</span></div>
                  <video class="timeline-video"></video>
                  <div class="tweet-detail-views"><span class="detail-views-label">1.2K Views</span></div>
                  <a href="/alice/status/123/likes" class="detail-likes"><span class="detail-likes-num">48</span> Likes</a>
                  <a href="/alice/status/123/retweets" class="detail-reposts"><span class="detail-reposts-num">12</span> Reposts</a>
                  <div role="group">
                    <button data-testid="reply" class="reply-btn"><svg></svg><span class="reply-num">9</span></button>
                    <button data-testid="retweet" class="repost-btn"><svg></svg><span class="repost-num">15</span></button>
                    <button data-testid="like" class="like-btn"><svg></svg><span class="like-num">321</span></button>
                    <a href="/alice/status/123/analytics" class="analytics-link"><svg></svg><span class="view-num">4.5K</span></a>
                  </div>
                </article>
              </div>

              <div data-testid="cellInnerDiv" class="inline-wtf-heading">
                <h2><span>Who to follow</span></h2>
              </div>
              <div data-testid="cellInnerDiv" class="inline-wtf-row">
                <div data-testid="UserCell"><span>Suggested User</span></div>
              </div>
              <div data-testid="cellInnerDiv" class="after-wtf-cell">
                <article data-testid="tweet"><span>Unrelated tweet</span></article>
              </div>

              <div data-testid="cellInnerDiv" class="inline-premium-card">
                <span>Unlock more with Premium</span>
                <a href="/i/premium_sign_up">Subscribe</a>
              </div>
            </section>

            <div class="profile-stats">
              <a href="/alice/verified_followers" class="profile-followers">
                <span class="followers-num"><span>14.2K</span></span>
                <span>Followers</span>
              </a>
              <a href="/alice/following" class="profile-following">
                <span class="following-num"><span>210</span></span>
                <span>Following</span>
              </a>
            </div>
          </div>

          <div data-testid="sidebarColumn">
            <div class="search-card">
              <div role="search">
                <input data-testid="SearchBox_Search_Input" />
              </div>
            </div>

            <div class="sidebar-premium-card">
              <div class="inner">
                <h2><span>Subscribe to Premium</span></h2>
                <a href="/i/premium_sign_up">Subscribe</a>
              </div>
            </div>

            <div class="sidebar-news-card">
              <div class="inner">
                <h2><span>Today's News</span></h2>
                <div>Headline 1</div>
              </div>
            </div>

            <div class="sidebar-trending-card">
              <div class="inner">
                <h2><span>What's happening</span></h2>
                <div>Trend 1</div>
              </div>
            </div>

            <div class="sidebar-wtf-card">
              <div class="inner">
                <h2><span>Who to follow</span></h2>
                <div data-testid="UserCell"><span>Bob</span></div>
              </div>
            </div>
          </div>
        </main>

        <div id="layers">
          <div data-testid="HoverCard">
            <div class="hover-followers"><span>88 followers</span></div>
          </div>
        </div>
      </div>
    `;

    const followingTab = document.querySelector('.tab-following')!;
    const followingClickSpy = vi.fn();
    followingTab.addEventListener('click', followingClickSpy);

    const video = document.querySelector('.timeline-video') as HTMLVideoElement;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    const keys = [
      'hide_premium_upsell',
      'hide_follower_counts',
      'hide_view_counts',
      'hide_reply_counts',
      'hide_repost_counts',
      'hide_like_counts',
      'hide_today_news',
      'hide_who_to_follow',
      'hide_trending',
      'hide_communities_nav',
      'hide_home_timeline',
      'hide_for_you_tab',
    ];
    for (const key of keys) {
      state.rules.x[key] = true;
    }
    engine.applyState(state);
    await wait(60);

    // 1. For You tab hidden & switched to Following
    expect(document.querySelector('.tab-for-you')?.getAttribute('data-fl-x-for-you-tab')).toBe('true');
    expect(followingClickSpy).toHaveBeenCalledTimes(1);

    // 2. Home timeline hidden & video silenced, while inline composer is preserved
    expect(document.querySelector('.home-timeline-section')?.getAttribute('data-fl-x-home-timeline')).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(document.querySelector('.inline-composer')?.hasAttribute('data-fl-x-home-timeline')).toBe(false);

    // 3. Left nav Communities & Premium hidden (Home preserved)
    expect(document.querySelector('.nav-communities')?.getAttribute('data-fl-x-communities-nav')).toBe('true');
    expect(document.querySelector('.nav-premium')?.getAttribute('data-fl-x-premium-upsell')).toBe('true');
    expect(document.querySelector('.nav-home')?.hasAttribute('data-fl-x-communities-nav')).toBe(false);
    expect(document.querySelector('.nav-home')?.hasAttribute('data-fl-x-premium-upsell')).toBe(false);

    // 4. Right-rail plain <div> cards hidden while Search is preserved
    expect(document.querySelector('.search-card')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.sidebar-premium-card')?.getAttribute('data-fl-x-widget')).toBe('premium');
    expect(document.querySelector('.sidebar-news-card')?.getAttribute('data-fl-x-widget')).toBe('today-news');
    expect(document.querySelector('.sidebar-trending-card')?.getAttribute('data-fl-x-widget')).toBe('trending');
    expect(document.querySelector('.sidebar-wtf-card')?.getAttribute('data-fl-x-widget')).toBe('who-to-follow');

    // 5. Inline primaryColumn Who to follow + row + Premium card hidden (unrelated tweet preserved)
    expect(document.querySelector('.inline-wtf-heading')?.getAttribute('data-fl-x-widget')).toBe('who-to-follow');
    expect(document.querySelector('.inline-wtf-row')?.getAttribute('data-fl-x-widget')).toBe('who-to-follow');
    expect(document.querySelector('.after-wtf-cell')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.inline-premium-card')?.getAttribute('data-fl-x-premium-upsell')).toBe('true');

    // 6. Action-bar & detail metrics hidden without touching <svg> icons or Analytics <a> link
    expect(document.querySelector('.reply-num')?.getAttribute('data-fl-x-reply-count')).toBe('true');
    expect(document.querySelector('.repost-num')?.getAttribute('data-fl-x-repost-count')).toBe('true');
    expect(document.querySelector('.like-num')?.getAttribute('data-fl-x-like-count')).toBe('true');
    expect(document.querySelector('.view-num')?.getAttribute('data-fl-x-view-count')).toBe('true');
    expect(document.querySelector('.detail-likes-num')?.getAttribute('data-fl-x-like-count')).toBe('true');
    expect(document.querySelector('.detail-reposts-num')?.getAttribute('data-fl-x-repost-count')).toBe('true');
    expect(document.querySelector('.detail-views-label')?.getAttribute('data-fl-x-view-count')).toBe('true');
    expect(document.querySelector('.analytics-link')?.hasAttribute('data-fl-x-view-count')).toBe(false);
    for (const attr of [
      'data-fl-x-like-count',
      'data-fl-x-repost-count',
      'data-fl-x-reply-count',
      'data-fl-x-view-count',
      'data-fl-x-follower-count',
    ]) {
      for (const el of document.querySelectorAll(`[${attr}]`)) {
        expect(el.matches('svg')).toBe(false);
        expect(el.querySelector('svg')).toBeNull();
      }
    }

    // 7. Profile & HoverCard follower/following counts hidden
    expect(document.querySelector('.followers-num')?.getAttribute('data-fl-x-follower-count')).toBe('true');
    expect(document.querySelector('.following-num')?.getAttribute('data-fl-x-follower-count')).toBe('true');
    expect(document.querySelector('.hover-followers span')?.getAttribute('data-fl-x-follower-count')).toBe('true');

    // 8. Live toggle OFF clears all data-fl-x-* attributes cleanly (except route)
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    for (const attr of [
      'data-fl-x-for-you-tab',
      'data-fl-x-switched',
      'data-fl-x-home-timeline',
      'data-fl-x-communities-nav',
      'data-fl-x-premium-upsell',
      'data-fl-x-widget',
      'data-fl-x-like-count',
      'data-fl-x-repost-count',
      'data-fl-x-reply-count',
      'data-fl-x-view-count',
      'data-fl-x-follower-count',
    ]) {
      expect(document.querySelectorAll(`[${attr}]`), `Expected ${attr} to be cleared`).toHaveLength(0);
    }
  });

  it('preserves Analytics link labels, avoids hiding unrelated sidebar cards, releases muted timeline video, ignores bio follower text, and avoids nested upsell double-counting', async () => {
    document.body.innerHTML = `
      <div id="react-root">
        <header role="banner">
          <nav role="navigation">
            <a href="/i/account_analytics" class="nav-analytics"><svg></svg><span class="nav-analytics-label">Analytics</span></a>
          </nav>
        </header>
        <main role="main">
          <div data-testid="primaryColumn">
            <div data-testid="UserDescription" class="profile-bio">
              <span>10K followers</span>
            </div>
            <section class="home-timeline-section">
              <div data-testid="cellInnerDiv" class="upsell-cell">
                <div data-testid="super-upsell-UpsellCardRenderProperties" class="upsell-inner">
                  <span>Upgrade to Premium</span>
                  <a href="/i/premium_sign_up">Subscribe</a>
                </div>
              </div>
              <div data-testid="cellInnerDiv" class="tweet-cell">
                <article data-testid="tweet">
                  <video class="timeline-video"></video>
                  <div role="group">
                    <a href="/alice/status/123/analytics" class="detail-analytics">
                      <svg></svg>
                      <span class="analytics-label">View post engagements</span>
                      <span data-testid="app-text-transition-container" class="analytics-count">4.5K</span>
                    </a>
                    <button aria-label="Preview image" class="preview-btn"><span class="preview-num">1</span></button>
                  </div>
                </article>
              </div>
            </section>
          </div>
          <div data-testid="sidebarColumn">
            <section class="news-section">
              <h2>Today's News</h2>
              <span>Trending stocks soar today</span>
            </section>
            <div class="shared-sidebar-wrapper">
              <div class="premium-card">
                <span>Subscribe to Premium</span>
                <a href="/i/premium_sign_up">Subscribe</a>
              </div>
              <div class="unrelated-card">
                <h3>Bookmarks</h3>
                <a href="/i/bookmarks">Open bookmarks</a>
              </div>
            </div>
          </div>
        </main>
      </div>
    `;

    const video = document.querySelector('.timeline-video') as HTMLVideoElement;
    video.muted = false;
    vi.spyOn(video, 'pause').mockImplementation(() => {});

    const itemsHidden: ItemsHiddenEvent[] = [];
    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
      onItemsHidden: (event) => itemsHidden.push(event),
      sendAnalyticsBatch: vi.fn(async () => ({ ok: true, data: undefined })),
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.x['hide_view_counts'] = true;
    state.rules.x['hide_trending'] = true;
    state.rules.x['hide_today_news'] = false;
    state.rules.x['hide_premium_upsell'] = true;
    state.rules.x['hide_home_timeline'] = true;
    state.rules.x['hide_follower_counts'] = true;
    engine.applyState(state);
    await wait(60);

    // 1. Analytics nav & link text labels preserved; count hidden; "Preview" ignored
    expect(xCss).not.toContain('a[href*="/analytics"] span:not(:has(svg))');
    expect(document.querySelector('.nav-analytics-label')?.hasAttribute('data-fl-x-view-count')).toBe(false);
    expect(document.querySelector('.analytics-label')?.hasAttribute('data-fl-x-view-count')).toBe(false);
    expect(document.querySelector('.analytics-count')?.getAttribute('data-fl-x-view-count')).toBe('true');
    expect(document.querySelector('.preview-num')?.hasAttribute('data-fl-x-view-count')).toBe(false);

    // 2. Today's News containing "Trending stocks soar" NOT hidden when hide_today_news is OFF
    expect(document.querySelector('.news-section')?.hasAttribute('data-fl-x-widget')).toBe(false);

    // 3. Shared sidebar wrapper & unrelated sibling card NOT hidden
    expect(document.querySelector('.shared-sidebar-wrapper')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.unrelated-card')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.premium-card')?.getAttribute('data-fl-x-widget')).toBe('premium');

    // 4. Bio text containing "10K followers" NOT hidden
    expect(document.querySelector('.profile-bio span')?.hasAttribute('data-fl-x-follower-count')).toBe(false);

    // 5. Nested upsell stamped only once (not both cellInnerDiv and inner card)
    expect(document.querySelector('.upsell-cell')?.getAttribute('data-fl-x-premium-upsell')).toBe('true');
    expect(document.querySelector('.upsell-inner')?.hasAttribute('data-fl-x-premium-upsell')).toBe(false);

    // 6. Home timeline video silenced, then released when hide_home_timeline toggles OFF
    expect(video.muted).toBe(true);
    expect(video.dataset.flMediaGuarded).toBe('true');

    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(40);
    expect(video.muted).toBe(false);
    expect(video.dataset.flMediaGuarded).toBeUndefined();
    expect(document.querySelectorAll('[data-fl-x-home-timeline]')).toHaveLength(0);

    // 7. Nested primary upsell counted once + sidebar premium card counted once = 2 total ads
    engine.destroy();
    engine = null;
    await wait(10);
    expect(
      itemsHidden
        .filter((e) => e.contentType === 'ads')
        .reduce((s, e) => s + e.count, 0),
    ).toBe(2);
  });

  it('hides For You tab, Home timeline, Trending, Who to follow, Today’s News, and Premium on 2026 testid-free X layout', async () => {
    document.body.innerHTML = `
      <div id="react-root">
        <div class="app-shell">
          <nav class="left-nav">
            <a href="/home">Home</a>
            <a href="/notifications">Notifications</a>
            <a href="/i/connect_people" class="nav-follow">Follow</a>
            <a href="/messages">Chat</a>
            <a href="/calls">Calls</a>
            <a href="/history">History</a>
            <a href="/pop_animee">Profile</a>
            <button>More</button>
            <button>Post</button>
          </nav>

          <main class="main-grid">
            <div class="center-col">
              <div class="top-tabs">
                <button class="tab-fy">For you</button>
                <button class="tab-fl">Following</button>
                <button class="tab-plus">+</button>
              </div>

              <div class="composer-box">
                <div contenteditable="true" role="textbox" class="composer-input">What's happening?</div>
                <button class="composer-post">Post</button>
              </div>

              <div class="feed-wrapper">
                <button class="show-posts-pill">Show 26 posts</button>
                <article class="feed-post">
                  <p>Miku post</p>
                  <video class="feed-video"></video>
                </article>
              </div>
            </div>

            <div class="right-rail">
              <div class="search-wrap">
                <input placeholder="Search" />
              </div>

              <div class="card-premium">
                <div class="card-inner">
                  <div class="title">Subscribe to Premium</div>
                  <p>Get rid of ads, see your analytics, boost your replies and unlock 20+ features.</p>
                  <button>Subscribe</button>
                </div>
              </div>

              <div class="card-news">
                <div class="card-inner">
                  <div class="title">Today’s News</div>
                  <div>Shueisha’s Official Chainsaw Man Arc Tier List</div>
                </div>
              </div>

              <div class="card-trending">
                <div class="card-inner">
                  <div class="title">What’s happening</div>
                  <div>#AdityaDhar</div>
                </div>
              </div>

              <div class="card-wtf">
                <div class="card-inner">
                  <div class="title">Who to follow</div>
                  <div>Freebuff</div>
                </div>
              </div>

              <div class="rail-footer">
                <a href="/tos">Terms</a>
                <a href="/privacy">Privacy</a>
              </div>
            </div>
          </main>
        </div>
      </div>
    `;

    const followingBtn = document.querySelector('.tab-fl')!;
    const followingClickSpy = vi.fn();
    followingBtn.addEventListener('click', followingClickSpy);

    const video = document.querySelector('.feed-video') as HTMLVideoElement;
    const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    // 1. Enable ONLY hide_trending first — verify surgical targeting
    const onlyTrending = await store.getEffectiveState();
    onlyTrending.rules.x['hide_trending'] = true;
    engine.applyState(onlyTrending);
    await wait(60);

    expect(document.querySelector('.card-trending')?.getAttribute('data-fl-x-widget')).toBe('trending');
    expect(document.querySelector('.card-news')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.card-wtf')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.card-premium')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.search-wrap')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.rail-footer')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.composer-box')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.nav-follow')?.hasAttribute('data-fl-x-widget')).toBe(false);

    // 2. Enable all 6 switches
    const allSix = await store.getEffectiveState();
    for (const key of [
      'hide_for_you_tab',
      'hide_home_timeline',
      'hide_trending',
      'hide_who_to_follow',
      'hide_today_news',
      'hide_premium_upsell',
    ]) {
      allSix.rules.x[key] = true;
    }
    engine.applyState(allSix);
    await wait(60);

    // For You tab hidden & Following clicked once
    expect(document.querySelector('.tab-fy')?.getAttribute('data-fl-x-for-you-tab')).toBe('true');
    expect(document.querySelector('.tab-fl')?.hasAttribute('data-fl-x-for-you-tab')).toBe(false);
    expect(followingClickSpy).toHaveBeenCalledTimes(1);

    // Home timeline feed & Show 26 posts hidden, video paused, composer preserved
    expect(document.querySelector('.feed-wrapper')?.getAttribute('data-fl-x-home-timeline')).toBe('true');
    expect(pauseSpy).toHaveBeenCalled();
    expect(document.querySelector('.composer-box')?.hasAttribute('data-fl-x-home-timeline')).toBe(false);
    expect(document.querySelector('.top-tabs')?.hasAttribute('data-fl-x-home-timeline')).toBe(false);

    // All 4 right-rail cards hidden while Search, footer, and left-nav Follow stay intact
    expect(document.querySelector('.card-premium')?.getAttribute('data-fl-x-widget')).toBe('premium');
    expect(document.querySelector('.card-news')?.getAttribute('data-fl-x-widget')).toBe('today-news');
    expect(document.querySelector('.card-trending')?.getAttribute('data-fl-x-widget')).toBe('trending');
    expect(document.querySelector('.card-wtf')?.getAttribute('data-fl-x-widget')).toBe('who-to-follow');
    expect(document.querySelector('.search-wrap')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.rail-footer')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.nav-follow')?.hasAttribute('data-fl-x-widget')).toBe(false);

    // 3. Toggle all OFF — verify clean restoration
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    for (const attr of [
      'data-fl-x-for-you-tab',
      'data-fl-x-switched',
      'data-fl-x-home-timeline',
      'data-fl-x-widget',
      'data-fl-x-premium-upsell',
    ]) {
      expect(document.querySelectorAll(`[${attr}]`), `Expected ${attr} to be cleared`).toHaveLength(0);
    }
  });

  it('hides For You inside <nav> div tabs and right-rail cards in <aside role="complementary"> outside <main> even with an earlier drawer and async insertion', async () => {
    document.body.innerHTML = `
      <div id="react-root">
        <div role="complementary" class="floating-drawer">
          <span>Chat drawer</span>
        </div>

        <main>
          <nav class="home-tab-nav">
            <div class="tab-outer">
              <div class="tab-inner">
                <div class="fy-slot"><span><span>For you</span></span></div>
              </div>
              <div class="tab-inner">
                <div class="fl-slot"><span><span>Following</span></span></div>
              </div>
              <div class="plus-slot"><button>+</button></div>
            </div>
          </nav>
        </main>

        <aside role="complementary" class="real-right-rail">
          <div class="rail-search">
            <input placeholder="Search" />
          </div>

          <aside class="aside-premium">
            <div class="premium-body">
              <span class="premium-title">Subscribe to Premium</span>
              <p>Get rid of ads and unlock 20+ features.</p>
              <button>Subscribe</button>
            </div>
          </aside>

          <div class="card-todays-news">
            <div class="news-header">
              <span>Today’s News</span>
              <button aria-label="Dismiss">×</button>
            </div>
            <article class="news-row"><a href="/i/trending/1">AI Video Packs 50 Anime Legends</a></article>
            <article class="news-row"><a href="/i/trending/2">Vegeta Steals Spotlight</a></article>
          </div>

          <div class="card-whats-happening">
            <div class="trend-header"><span>What’s happening</span></div>
            <div class="trend-row">
              <span>#NariShaktiWithModiJi</span>
              <button aria-label="More">...</button>
            </div>
            <div class="trend-row">
              <span>#AdityaDhar</span>
              <button aria-label="More">...</button>
            </div>
            <a href="/explore/tabs/for-you">Show more</a>
          </div>

          <nav aria-label="Footer" class="rail-footer">
            <a href="/tos">Terms</a>
          </nav>
        </aside>
      </div>
    `;

    const flSlot = document.querySelector('.fl-slot')!;
    const flClickSpy = vi.fn();
    flSlot.addEventListener('click', flClickSpy);

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    for (const key of [
      'hide_for_you_tab',
      'hide_trending',
      'hide_who_to_follow',
      'hide_today_news',
      'hide_premium_upsell',
    ]) {
      state.rules.x[key] = true;
    }
    engine.applyState(state);
    await wait(60);

    // 1. For You slot wrapper hidden inside <nav> div tabs & Following clicked once
    expect(document.querySelector('.fy-slot')?.closest('[data-fl-x-for-you-tab="true"]')).not.toBeNull();
    expect(document.querySelector('.fl-slot')?.closest('[data-fl-x-for-you-tab="true"]')).toBeNull();
    expect(flClickSpy).toHaveBeenCalledTimes(1);

    // 2. Full card containers hidden for Premium, Today's News, and What's happening
    expect(document.querySelector('.aside-premium')?.getAttribute('data-fl-x-widget')).toBe('premium');
    expect(document.querySelector('.card-todays-news')?.getAttribute('data-fl-x-widget')).toBe('today-news');
    expect(document.querySelector('.card-whats-happening')?.getAttribute('data-fl-x-widget')).toBe('trending');

    // 3. Async-inserted Who to follow card detected via MutationObserver (isFullScan = false)
    const wtfCard = document.createElement('div');
    wtfCard.className = 'card-async-wtf';
    wtfCard.innerHTML = `
      <div class="wtf-header"><span>Who to follow</span></div>
      <div class="wtf-row"><span>Freebuff</span><button>Follow</button></div>
      <div class="wtf-row"><span>animejujutsu</span><button>Follow</button></div>
    `;
    document.querySelector('.real-right-rail')!.insertBefore(
      wtfCard,
      document.querySelector('.rail-footer'),
    );
    await wait(60);

    expect(wtfCard.getAttribute('data-fl-x-widget')).toBe('who-to-follow');

    // 4. Drawer, Search, Footer, and right-rail wrapper itself untouched
    expect(document.querySelector('.floating-drawer')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.rail-search')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.rail-footer')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.real-right-rail')?.hasAttribute('data-fl-x-widget')).toBe(false);

    // 5. Toggle OFF clears all markers cleanly
    const offState = await store.getEffectiveState();
    engine.applyState(offState);
    await wait(30);
    for (const attr of [
      'data-fl-x-for-you-tab',
      'data-fl-x-switched',
      'data-fl-x-widget',
      'data-fl-x-premium-upsell',
    ]) {
      expect(document.querySelectorAll(`[${attr}]`), `Expected ${attr} to be cleared`).toHaveLength(0);
    }
  });

  it('protects testid-free left nav from hide_trending and protects right-rail news articles from hide_home_timeline', async () => {
    document.body.innerHTML = `
      <div id="react-root">
        <nav class="left-nav">
          <div class="nav-trending-wrap">
            <a href="/explore"><span>Trending</span></a>
          </div>
          <a href="/home">Home</a>
        </nav>

        <main class="main-grid">
          <div class="center-col">
            <div class="feed-col">
              <article class="real-feed-post"><p>Hello timeline</p></article>
            </div>
          </div>

          <div class="right-rail">
            <div class="card-todays-news">
              <div class="news-header"><span>Today’s News</span></div>
              <article class="news-row"><a href="/i/trending/1">Breaking headline</a></article>
            </div>
          </div>
        </main>
      </div>
    `;

    engine = createContentEngine({
      adapter: xAdapter,
      storageStore: store,
      throttleMs: 10,
    });
    await engine.start();

    const state = await store.getEffectiveState();
    state.rules.x['hide_trending'] = true;
    state.rules.x['hide_home_timeline'] = true;
    state.rules.x['hide_today_news'] = false;
    engine.applyState(state);
    await wait(60);

    // Left nav & its Trending link wrapper must NOT be collapsed by hide_trending
    expect(document.querySelector('.left-nav')?.hasAttribute('data-fl-x-widget')).toBe(false);
    expect(document.querySelector('.nav-trending-wrap')?.hasAttribute('data-fl-x-widget')).toBe(false);

    // Real feed post is hidden by hide_home_timeline
    expect(document.querySelector('.real-feed-post')?.closest('[data-fl-x-home-timeline="true"]')).not.toBeNull();

    // Right-rail Today's News card & its <article> row must NOT be hidden when hide_today_news is OFF
    expect(document.querySelector('.card-todays-news')?.hasAttribute('data-fl-x-home-timeline')).toBe(false);
    expect(document.querySelector('.news-row')?.closest('[data-fl-x-home-timeline="true"]')).toBeNull();
  });
});
