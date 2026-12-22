import {
  PLATFORM_IDS,
  type PlatformId,
  type PlatformRulesMap,
  type SwitchCategory,
  type SwitchDefinition,
  type SwitchScope,
  type VisualModifierKey,
} from '../types/index.ts';

function createSwitch(
  platform: SwitchScope,
  ruleKey: string,
  category: SwitchCategory,
  label: string,
  description: string,
  visualModifierKey?: VisualModifierKey,
): SwitchDefinition {
  const cssKey = `fl-${platform}-${ruleKey.replaceAll('_', '-')}`;
  return {
    id: `${platform}.${ruleKey}`,
    ruleKey,
    platform,
    category,
    label,
    description,
    cssKey,
    defaultEnabled: false,
    ...(visualModifierKey !== undefined ? { visualModifierKey } : {}),
  };
}

// ---------------------------------------------------------------------------
// Cross-Platform Visual & Playback Modifiers (3 switches)
// ---------------------------------------------------------------------------

export const GLOBAL_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch(
    'global',
    'stop_autoplay',
    'visual_playback',
    'Stop video autoplay',
    'Prevents videos from auto-starting on hover, scroll-into-view, or page load.',
    'stopAutoplay',
  ),
  createSwitch(
    'global',
    'blur_thumbnails',
    'visual_playback',
    'Blur thumbnails',
    'Applies a CSS blur filter to video and post thumbnails to reduce clickbait pull.',
    'blurThumbnails',
  ),
  createSwitch(
    'global',
    'grayscale_mode',
    'visual_playback',
    'Grayscale mode',
    'Applies a full-site grayscale filter to lower visual stimulation.',
    'grayscaleMode',
  ),
];

// ---------------------------------------------------------------------------
// YouTube (21 switches)
// ---------------------------------------------------------------------------

const YOUTUBE_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('youtube', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks YouTube with a blank white screen and silences all media.'),
  createSwitch('youtube', 'hide_shorts_home', 'short_form', 'Hide Shorts on Home', 'Hides Shorts shelves and cards from the YouTube home feed.'),
  createSwitch('youtube', 'hide_shorts_subscriptions', 'short_form', 'Hide Shorts in Subscriptions', 'Hides Shorts shelves and items from the Subscriptions feed.'),
  createSwitch('youtube', 'hide_shorts_search', 'short_form', 'Hide Shorts in Search', 'Removes Shorts shelves and vertical video blocks from search results.'),
  createSwitch('youtube', 'hide_shorts_channel', 'short_form', 'Hide Shorts tab on Channels', 'Removes the Shorts tab and shelf on channel pages.'),
  createSwitch('youtube', 'hide_shorts_sidebar', 'short_form', 'Hide Shorts in Sidebar', 'Removes the Shorts navigation link from the left sidebar.'),
  createSwitch('youtube', 'redirect_shorts_to_watch', 'short_form', 'Redirect Shorts URLs', 'Redirects /shorts/* routes to the standard watch player or default landing page.'),
  createSwitch('youtube', 'hide_home_feed', 'feeds', 'Hide Home feed', 'Removes algorithmic video recommendations on the YouTube homepage.'),
  createSwitch('youtube', 'hide_mixes', 'recommendations', 'Hide Mixes & Playlists', 'Removes auto-generated YouTube Mix and Radio cards from feeds and sidebars.'),
  createSwitch('youtube', 'hide_explore_sidebar', 'navigation', 'Hide Explore sidebar', 'Removes Trending, Music, Movies, Gaming, and other discovery links in the sidebar.'),
  createSwitch('youtube', 'hide_playables', 'recommendations', 'Hide Playables', 'Removes YouTube Playables mini-game shelves from the homepage.'),
  createSwitch('youtube', 'hide_breaking_news', 'recommendations', 'Hide Breaking News', 'Removes Breaking News and Top News shelves from feeds.'),
  createSwitch('youtube', 'hide_merch_shelf', 'sponsored', 'Hide Merch shelf', 'Removes creator merchandise shelves displayed below videos.'),
  createSwitch('youtube', 'hide_watch_sidebar', 'recommendations', 'Hide Up Next sidebar', 'Hides related and recommended video suggestions beside the player.'),
  createSwitch('youtube', 'hide_end_screens', 'recommendations', 'Hide End Screens', 'Hides overlay video recommendation cards at the end of playback.'),
  createSwitch('youtube', 'hide_info_cards', 'recommendations', 'Hide Info Cards', 'Hides interactive popup info card teasers inside the video player.'),
  createSwitch('youtube', 'hide_live_chat', 'comments', 'Hide Live Chat', 'Hides live stream chat panels beside the video player.'),
  createSwitch('youtube', 'hide_comments', 'comments', 'Hide Comments', 'Hides the comment section underneath videos.'),
  createSwitch('youtube', 'hide_like_counts', 'metrics', 'Hide Like counts', 'Hides video and comment like counters.'),
  createSwitch('youtube', 'hide_view_counts', 'metrics', 'Hide View counts', 'Hides view counts on video cards and watch pages.'),
  createSwitch('youtube', 'hide_subscriber_counts', 'metrics', 'Hide Subscriber counts', 'Hides channel subscriber counters on watch pages and channels.'),
];

// ---------------------------------------------------------------------------
// Facebook (17 switches)
// ---------------------------------------------------------------------------

const FACEBOOK_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('facebook', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks Facebook with a blank white screen and silences all media.'),
  createSwitch('facebook', 'hide_reels_feed', 'short_form', 'Hide Reels in feed', 'Hides Reels carousels and short-form video cards from the feed.'),
  createSwitch('facebook', 'hide_reels_nav', 'short_form', 'Hide Reels navigation', 'Removes Reels shortcuts from top and side navigation menus.'),
  createSwitch('facebook', 'hide_stories_tray', 'short_form', 'Hide Stories tray', 'Hides the horizontal Stories tray above the feed.'),
  createSwitch('facebook', 'redirect_reels', 'short_form', 'Redirect Reels URLs', 'Redirects /reel/* routes back to the configured chronological feed.'),
  createSwitch('facebook', 'hide_news_feed', 'feeds', 'Hide News Feed', 'Hides the algorithmic main News Feed while keeping utility pages accessible.'),
  createSwitch('facebook', 'hide_watch_videos', 'feeds', 'Hide Watch / Video tab', 'Hides the distracting Videos/Watch tab and feed.'),
  createSwitch('facebook', 'hide_suggested_for_you', 'recommendations', 'Hide Suggested for you', 'Hides algorithmic "Suggested for you" and recommended posts.'),
  createSwitch('facebook', 'hide_people_you_may_know', 'recommendations', 'Hide People You May Know', 'Hides friend suggestion carousels and widgets.'),
  createSwitch('facebook', 'hide_right_rail_contacts', 'navigation', 'Hide right-rail Contacts', 'Hides the right-hand Contacts and Birthdays sidebar.'),
  createSwitch('facebook', 'hide_marketplace_tab', 'navigation', 'Hide Marketplace tab', 'Removes Marketplace links from navigation bars.'),
  createSwitch('facebook', 'hide_gaming_tab', 'navigation', 'Hide Gaming tab', 'Removes Gaming links and shelves from navigation bars.'),
  createSwitch('facebook', 'hide_groups_discover', 'recommendations', 'Hide Groups suggestions', 'Hides recommended groups discovery cards and feed inserts.'),
  createSwitch('facebook', 'hide_sponsored_posts', 'sponsored', 'Hide Sponsored posts', 'Opt-in filter to hide sponsored posts and feed ads.'),
  createSwitch('facebook', 'hide_reaction_counts', 'metrics', 'Hide Reaction counts', 'Hides like and reaction counters on posts.'),
  createSwitch('facebook', 'hide_comment_counts', 'metrics', 'Hide Comment & share counts', 'Hides comment and share count totals on posts.'),
  createSwitch('facebook', 'hide_comments', 'comments', 'Hide Comments', 'Collapses or hides comment threads below posts.'),
];

// ---------------------------------------------------------------------------
// Instagram (16 switches)
// ---------------------------------------------------------------------------

const INSTAGRAM_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('instagram', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks Instagram with a blank white screen and silences all media.'),
  createSwitch('instagram', 'hide_reels_nav', 'short_form', 'Hide Reels nav link', 'Removes the Reels link from the primary navigation bar.'),
  createSwitch('instagram', 'hide_reels_feed', 'short_form', 'Hide Reels in feed', 'Hides Reels cards inserted into the home feed.'),
  createSwitch('instagram', 'hide_reels_profile_tab', 'short_form', 'Hide Reels profile tab', 'Hides the Reels tab when viewing profiles.'),
  createSwitch('instagram', 'redirect_reels', 'short_form', 'Redirect Reels URLs', 'Redirects /reels/* routes to the Following feed.'),
  createSwitch('instagram', 'hide_stories_tray', 'short_form', 'Hide Stories tray', 'Hides the Stories bar at the top of the home feed.'),
  createSwitch('instagram', 'hide_home_feed', 'feeds', 'Hide Home feed', 'Hides the main home feed posts while keeping DMs and Search usable.'),
  createSwitch('instagram', 'hide_explore_nav', 'navigation', 'Hide Explore nav link', 'Removes the Explore link from the primary navigation bar.'),
  createSwitch('instagram', 'hide_explore_grid', 'recommendations', 'Hide Explore grid', 'Hides the discovery grid on the Explore page.'),
  createSwitch('instagram', 'redirect_explore', 'navigation', 'Redirect Explore URLs', 'Redirects /explore/* routes to the Following feed.'),
  createSwitch('instagram', 'hide_suggested_posts', 'recommendations', 'Hide Suggested posts', 'Hides algorithmic "Suggested for you" feed posts.'),
  createSwitch('instagram', 'hide_suggested_accounts', 'recommendations', 'Hide Suggested accounts', 'Hides "Suggested for you" follow recommendations.'),
  createSwitch('instagram', 'hide_like_counts', 'metrics', 'Hide Like & view counts', 'Hides likes and play counts on posts and videos.'),
  createSwitch('instagram', 'hide_follower_counts', 'metrics', 'Hide Follower counts', 'Hides follower and following counts on profiles.'),
  createSwitch('instagram', 'hide_comments', 'comments', 'Hide Comments', 'Hides comment sections beneath posts.'),
  createSwitch('instagram', 'hide_threads_upsell', 'upsells', 'Hide Threads upsells', 'Hides Threads badges and cross-promotion prompts.'),
];

// ---------------------------------------------------------------------------
// X / Twitter (17 switches)
// ---------------------------------------------------------------------------

const X_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('x', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks X with a blank white screen and silences all media.'),
  createSwitch('x', 'hide_for_you_tab', 'feeds', 'Hide For You tab', 'Hides the algorithmic "For you" home timeline tab.'),
  createSwitch('x', 'hide_home_timeline', 'feeds', 'Hide Home timeline', 'Hides the entire home feed timeline while preserving Search, Compose, and DMs.'),
  createSwitch('x', 'hide_trending', 'recommendations', 'Hide Trending / What\'s happening', 'Hides the Trending and "What\'s happening" sidebar widget.'),
  createSwitch('x', 'hide_who_to_follow', 'recommendations', 'Hide Who to follow', 'Hides account follow suggestion modules.'),
  createSwitch('x', 'hide_explore_nav', 'navigation', 'Hide Explore nav link', 'Removes the Explore link from the left navigation rail.'),
  createSwitch('x', 'redirect_explore', 'navigation', 'Redirect Explore URLs', 'Redirects /explore routes back to the Following tab.'),
  createSwitch('x', 'hide_grok', 'upsells', 'Hide Grok', 'Hides Grok AI buttons, nav items, and summary prompts.'),
  createSwitch('x', 'hide_premium_upsell', 'upsells', 'Hide Premium upsells', 'Hides Subscribe to Premium cards, nav links, and banners.'),
  createSwitch('x', 'hide_communities_nav', 'navigation', 'Hide Communities nav', 'Removes the Communities link from the left navigation rail.'),
  createSwitch('x', 'hide_promoted_posts', 'sponsored', 'Hide Promoted posts', 'Hides promoted ads inside timelines and search results.'),
  createSwitch('x', 'hide_today_news', 'recommendations', 'Hide Today\'s News', 'Hides editorial news summary modules in the sidebar.'),
  createSwitch('x', 'hide_like_counts', 'metrics', 'Hide Like counts', 'Hides like counters on posts.'),
  createSwitch('x', 'hide_repost_counts', 'metrics', 'Hide Repost counts', 'Hides repost and quote counters on posts.'),
  createSwitch('x', 'hide_reply_counts', 'metrics', 'Hide Reply counts', 'Hides reply counters on posts.'),
  createSwitch('x', 'hide_view_counts', 'metrics', 'Hide View counts', 'Hides impression and view counters on posts.'),
  createSwitch('x', 'hide_follower_counts', 'metrics', 'Hide Follower counts', 'Hides follower and following counters on profiles.'),
];

// ---------------------------------------------------------------------------
// Reddit (17 switches)
// ---------------------------------------------------------------------------

const REDDIT_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('reddit', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks Reddit with a blank white screen and silences all media.'),
  createSwitch('reddit', 'hide_home_feed', 'feeds', 'Hide Home feed', 'Hides the algorithmic Home feed while keeping direct subreddits and search usable.'),
  createSwitch('reddit', 'hide_popular_feed', 'feeds', 'Hide Popular feed', 'Hides /r/popular links and feed content.'),
  createSwitch('reddit', 'hide_all_feed', 'feeds', 'Hide All feed', 'Hides /r/all links and feed content.'),
  createSwitch('reddit', 'hide_recent_posts', 'recommendations', 'Hide Recent posts widget', 'Hides the right-rail Recent Posts module.'),
  createSwitch('reddit', 'hide_trending_today', 'recommendations', 'Hide Trending Today', 'Hides trending carousel cards in feeds and search.'),
  createSwitch('reddit', 'hide_recommended_communities', 'recommendations', 'Hide Recommended communities', 'Hides suggested subreddit discovery widgets and feed inserts.'),
  createSwitch('reddit', 'hide_right_sidebar', 'recommendations', 'Hide right-rail sidebar', 'Hides the entire right discovery sidebar on feed pages.'),
  createSwitch('reddit', 'hide_promoted_posts', 'sponsored', 'Hide Promoted posts', 'Hides sponsored posts and inline feed ads.'),
  createSwitch('reddit', 'hide_games_on_reddit', 'upsells', 'Hide Games on Reddit', 'Hides Reddit Games shelves and navigation entries.'),
  createSwitch('reddit', 'hide_premium_upsell', 'upsells', 'Hide Premium & app upsells', 'Hides Reddit Premium banners and "Get App" prompts.'),
  createSwitch('reddit', 'hide_comments', 'comments', 'Hide Comments', 'Hides comment threads beneath Reddit posts.'),
  createSwitch('reddit', 'hide_upvotes', 'metrics', 'Hide Upvote counts', 'Hides upvote and score totals on posts and comments.'),
  createSwitch('reddit', 'hide_karma', 'metrics', 'Hide Karma counts', 'Hides post and comment karma totals on user profiles.'),
  createSwitch('reddit', 'hide_comment_counts', 'metrics', 'Hide Comment counts', 'Hides comment total counters on post cards.'),
  createSwitch('reddit', 'hide_awards', 'metrics', 'Hide Awards', 'Hides award badges and counters on posts and comments.'),
  createSwitch('reddit', 'hide_related_answers', 'recommendations', 'Hide Related Answers', 'Hides related-post and AI answers discovery modules below threads.'),
];

// ---------------------------------------------------------------------------
// LinkedIn (15 switches)
// ---------------------------------------------------------------------------

const LINKEDIN_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('linkedin', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks LinkedIn with a blank white screen and silences all media.'),
  createSwitch('linkedin', 'hide_news_feed', 'feeds', 'Hide News Feed', 'Hides the main LinkedIn feed while preserving Jobs, Messaging, Notifications, and Search.'),
  createSwitch('linkedin', 'hide_feed_sort_algorithmic', 'feeds', 'Hide Top sort prompt', 'Hides the algorithmic "Top" feed sort toggle banner.'),
  createSwitch('linkedin', 'hide_suggested_posts', 'recommendations', 'Hide Suggested posts', 'Hides "Suggested" and recommended network posts in the feed.'),
  createSwitch('linkedin', 'hide_promoted_posts', 'sponsored', 'Hide Promoted posts', 'Hides sponsored and promoted feed posts.'),
  createSwitch('linkedin', 'hide_linkedin_news', 'recommendations', 'Hide LinkedIn News', 'Hides the LinkedIn News editorial widget in the right rail.'),
  createSwitch('linkedin', 'hide_puzzles', 'recommendations', 'Hide LinkedIn Puzzles', 'Hides daily game and puzzle modules in the right rail.'),
  createSwitch('linkedin', 'hide_people_also_viewed', 'recommendations', 'Hide People also viewed', 'Hides profile recommendation sidebars.'),
  createSwitch('linkedin', 'hide_right_rail_ads', 'sponsored', 'Hide Right-rail ads', 'Hides promotional cards and ad banners in the right rail.'),
  createSwitch('linkedin', 'hide_premium_upsells', 'upsells', 'Hide Premium upsells', 'Hides "Try Premium" banners, navigation links, and modal nags.'),
  createSwitch('linkedin', 'hide_my_network_suggestions', 'recommendations', 'Hide Network suggestions', 'Hides "People you may know" carousels on My Network.'),
  createSwitch('linkedin', 'hide_messaging_overlay', 'navigation', 'Hide floating Messaging dock', 'Hides the docked bottom-right messaging pop-up bar.'),
  createSwitch('linkedin', 'hide_reaction_counts', 'metrics', 'Hide Reaction counts', 'Hides like and reaction counters on posts.'),
  createSwitch('linkedin', 'hide_comment_counts', 'metrics', 'Hide Comment & repost counts', 'Hides comment and repost totals on posts.'),
  createSwitch('linkedin', 'hide_follower_counts', 'metrics', 'Hide Follower counts', 'Hides follower and connection counts on profiles and sidebars.'),
];

// ---------------------------------------------------------------------------
// TikTok Web (14 switches)
// ---------------------------------------------------------------------------

const TIKTOK_SWITCHES: readonly SwitchDefinition[] = [
  createSwitch('tiktok', 'block_entire_site', 'feeds', 'Block entire website', 'Totally blocks TikTok Web with a blank white screen and silences all media.'),
  createSwitch('tiktok', 'hide_for_you_feed', 'short_form', 'Hide For You feed', 'Hides the algorithmic For You infinite-scroll feed.'),
  createSwitch('tiktok', 'hide_explore_feed', 'recommendations', 'Hide Explore feed', 'Hides the Explore discovery grid and navigation link.'),
  createSwitch('tiktok', 'hide_following_feed', 'feeds', 'Hide Following feed', 'Hides the Following scrolling feed while preserving direct links and search.'),
  createSwitch('tiktok', 'hide_live_streams', 'short_form', 'Hide LIVE streams', 'Hides LIVE stream shelves, cards, and navigation links.'),
  createSwitch('tiktok', 'redirect_for_you', 'short_form', 'Redirect For You URLs', 'Redirects the root For You page to Search or Creator Upload.'),
  createSwitch('tiktok', 'stop_feed_autoplay_loop', 'visual_playback', 'Stop autoplay feed loops', 'Stops TikTok feed videos from looping and auto-playing continuously.'),
  createSwitch('tiktok', 'hide_discover_sidebar', 'navigation', 'Hide Discover sidebar', 'Hides suggested accounts and discovery links in the left sidebar.'),
  createSwitch('tiktok', 'hide_friends_nav', 'navigation', 'Hide Friends nav link', 'Removes the Friends feed shortcut from the sidebar.'),
  createSwitch('tiktok', 'hide_get_app_banner', 'upsells', 'Hide Get App banners', 'Hides desktop app and mobile app download prompts.'),
  createSwitch('tiktok', 'hide_comments', 'comments', 'Hide Comments', 'Hides comment panels beside videos.'),
  createSwitch('tiktok', 'hide_like_counts', 'metrics', 'Hide Like counts', 'Hides heart and like counters on videos and comments.'),
  createSwitch('tiktok', 'hide_share_view_counts', 'metrics', 'Hide Share & view counts', 'Hides play, bookmark, and share counters on videos.'),
  createSwitch('tiktok', 'hide_follower_counts', 'metrics', 'Hide Follower counts', 'Hides follower, following, and total likes counts on profiles.'),
];

// ---------------------------------------------------------------------------
// Exports & Lookup Helpers
// ---------------------------------------------------------------------------

export const PLATFORM_SWITCHES: Record<PlatformId, readonly SwitchDefinition[]> = {
  youtube: YOUTUBE_SWITCHES,
  facebook: FACEBOOK_SWITCHES,
  instagram: INSTAGRAM_SWITCHES,
  x: X_SWITCHES,
  reddit: REDDIT_SWITCHES,
  linkedin: LINKEDIN_SWITCHES,
  tiktok: TIKTOK_SWITCHES,
};

export const SWITCH_REGISTRY: readonly SwitchDefinition[] = [
  ...GLOBAL_SWITCHES,
  ...YOUTUBE_SWITCHES,
  ...FACEBOOK_SWITCHES,
  ...INSTAGRAM_SWITCHES,
  ...X_SWITCHES,
  ...REDDIT_SWITCHES,
  ...LINKEDIN_SWITCHES,
  ...TIKTOK_SWITCHES,
];

export const SWITCH_BY_ID: ReadonlyMap<string, SwitchDefinition> = new Map(
  SWITCH_REGISTRY.map((entry) => [entry.id, entry]),
);

export function getSwitchByPlatformAndKey(
  platform: PlatformId,
  ruleKey: string,
): SwitchDefinition | undefined {
  return SWITCH_BY_ID.get(`${platform}.${ruleKey}`);
}

export function isValidPlatformRuleKey(
  platform: PlatformId,
  ruleKey: string,
): boolean {
  return SWITCH_BY_ID.has(`${platform}.${ruleKey}`);
}

export function createAllOffPlatformRules(): PlatformRulesMap {
  const rules: Record<PlatformId, Record<string, boolean>> = {
    youtube: {},
    facebook: {},
    instagram: {},
    x: {},
    reddit: {},
    linkedin: {},
    tiktok: {},
  };

  for (const platform of PLATFORM_IDS) {
    for (const definition of PLATFORM_SWITCHES[platform]) {
      rules[platform][definition.ruleKey] = false;
    }
  }

  return rules;
}

export function resolveRuleValue(
  rules: PlatformRulesMap,
  platform: PlatformId,
  ruleKey: string,
): boolean {
  return (
    Object.prototype.hasOwnProperty.call(rules[platform], ruleKey) &&
    rules[platform][ruleKey] === true
  );
}
