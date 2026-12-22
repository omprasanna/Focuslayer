import type { WeeklyAnalyticsSummary } from '../../src/background/analytics.ts';
import { PLATFORM_SWITCHES } from '../../src/storage/switchRegistry.ts';
import type {
  EffectiveState,
  FocusSchedule,
  GlobalSettings,
  PlatformId,
  PlatformRulesMap,
} from '../../src/types/index.ts';

export interface PlatformMeta {
  id: PlatformId;
  name: string;
  domain: string;
  shortLabel: string;
}

export const PLATFORM_META: Readonly<Record<PlatformId, PlatformMeta>> = {
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    domain: 'youtube.com',
    shortLabel: 'YT',
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook',
    domain: 'facebook.com',
    shortLabel: 'FB',
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    domain: 'instagram.com',
    shortLabel: 'IG',
  },
  x: {
    id: 'x',
    name: 'X',
    domain: 'x.com',
    shortLabel: 'X',
  },
  reddit: {
    id: 'reddit',
    name: 'Reddit',
    domain: 'reddit.com',
    shortLabel: 'Reddit',
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    domain: 'linkedin.com',
    shortLabel: 'in',
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    domain: 'tiktok.com',
    shortLabel: 'TT',
  },
};

export interface PlatformQuickToggle {
  id: string;
  label: string;
  ruleKeys: readonly string[];
}

export const PLATFORM_QUICK_TOGGLES: Readonly<
  Record<PlatformId, readonly PlatformQuickToggle[]>
> = {
  youtube: [
    {
      id: 'yt-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'yt-shorts',
      label: 'Hide Shorts',
      ruleKeys: [
        'hide_shorts_home',
        'hide_shorts_subscriptions',
        'hide_shorts_search',
        'hide_shorts_channel',
        'hide_shorts_sidebar',
        'redirect_shorts_to_watch',
      ],
    },
    { id: 'yt-mixes', label: 'Hide Mixes', ruleKeys: ['hide_mixes'] },
    {
      id: 'yt-likes',
      label: 'Hide Like Counts',
      ruleKeys: ['hide_like_counts'],
    },
    {
      id: 'yt-comments',
      label: 'Hide Comments',
      ruleKeys: ['hide_comments'],
    },
    {
      id: 'yt-sidebar',
      label: 'Hide Up Next Sidebar',
      ruleKeys: ['hide_watch_sidebar'],
    },
  ],
  facebook: [
    {
      id: 'fb-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'fb-reels',
      label: 'Hide Reels',
      ruleKeys: ['hide_reels_feed', 'hide_reels_nav', 'redirect_reels'],
    },
    {
      id: 'fb-stories',
      label: 'Hide Stories',
      ruleKeys: ['hide_stories_tray'],
    },
    {
      id: 'fb-videos',
      label: 'Hide Videos / Watch',
      ruleKeys: ['hide_watch_videos'],
    },
    {
      id: 'fb-ads',
      label: 'Hide Sponsored & Ads',
      ruleKeys: ['hide_sponsored_posts'],
    },
    {
      id: 'fb-feed',
      label: 'Hide News Feed',
      ruleKeys: ['hide_news_feed'],
    },
    {
      id: 'fb-marketplace',
      label: 'Hide Marketplace',
      ruleKeys: ['hide_marketplace_tab'],
    },
    {
      id: 'fb-gaming',
      label: 'Hide Gaming',
      ruleKeys: ['hide_gaming_tab'],
    },
  ],
  instagram: [
    {
      id: 'ig-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'ig-reels',
      label: 'Hide Reels',
      ruleKeys: [
        'hide_reels_nav',
        'hide_reels_feed',
        'hide_reels_profile_tab',
        'redirect_reels',
      ],
    },
    {
      id: 'ig-stories',
      label: 'Hide Stories',
      ruleKeys: ['hide_stories_tray'],
    },
    {
      id: 'ig-explore',
      label: 'Hide Explore',
      ruleKeys: ['hide_explore_nav', 'hide_explore_grid', 'redirect_explore'],
    },
    {
      id: 'ig-suggested',
      label: 'Hide Suggested Posts',
      ruleKeys: ['hide_suggested_posts'],
    },
    {
      id: 'ig-likes',
      label: 'Hide Like & View Counts',
      ruleKeys: ['hide_like_counts'],
    },
  ],
  x: [
    {
      id: 'x-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'x-for-you',
      label: 'Hide For You Tab',
      ruleKeys: ['hide_for_you_tab'],
    },
    {
      id: 'x-trending',
      label: 'Hide Trending & News',
      ruleKeys: ['hide_trending', 'hide_today_news'],
    },
    {
      id: 'x-who-to-follow',
      label: 'Hide Who to Follow',
      ruleKeys: ['hide_who_to_follow'],
    },
    {
      id: 'x-upsells',
      label: 'Hide Grok & Premium',
      ruleKeys: ['hide_grok', 'hide_premium_upsell'],
    },
    {
      id: 'x-metrics',
      label: 'Hide Engagement Counts',
      ruleKeys: [
        'hide_like_counts',
        'hide_repost_counts',
        'hide_reply_counts',
        'hide_view_counts',
      ],
    },
  ],
  reddit: [
    {
      id: 'rd-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'rd-home',
      label: 'Hide Home Recommendations',
      ruleKeys: ['hide_home_feed', 'hide_recommended_communities'],
    },
    {
      id: 'rd-sidebar',
      label: 'Hide Right Sidebar',
      ruleKeys: ['hide_right_sidebar', 'hide_trending_today'],
    },
    {
      id: 'rd-comments',
      label: 'Hide Comments',
      ruleKeys: ['hide_comments'],
    },
    {
      id: 'rd-karma',
      label: 'Hide Upvotes & Karma',
      ruleKeys: ['hide_upvotes', 'hide_karma'],
    },
    {
      id: 'rd-promoted',
      label: 'Hide Promoted Posts',
      ruleKeys: ['hide_promoted_posts'],
    },
  ],
  linkedin: [
    {
      id: 'li-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'li-feed',
      label: 'Hide News Feed',
      ruleKeys: ['hide_news_feed'],
    },
    {
      id: 'li-news',
      label: 'Hide News & Puzzles',
      ruleKeys: ['hide_linkedin_news', 'hide_puzzles'],
    },
    {
      id: 'li-suggested',
      label: 'Hide Suggested Posts',
      ruleKeys: ['hide_suggested_posts'],
    },
    {
      id: 'li-ads',
      label: 'Hide Promoted & Ads',
      ruleKeys: ['hide_promoted_posts', 'hide_right_rail_ads'],
    },
    {
      id: 'li-metrics',
      label: 'Hide Engagement Counts',
      ruleKeys: [
        'hide_reaction_counts',
        'hide_comment_counts',
        'hide_follower_counts',
      ],
    },
  ],
  tiktok: [
    {
      id: 'tt-block-site',
      label: 'Block Entire Website',
      ruleKeys: ['block_entire_site'],
    },
    {
      id: 'tt-for-you',
      label: 'Hide For You Feed',
      ruleKeys: ['hide_for_you_feed', 'redirect_for_you'],
    },
    {
      id: 'tt-explore',
      label: 'Hide Explore Feed',
      ruleKeys: ['hide_explore_feed'],
    },
    {
      id: 'tt-live',
      label: 'Hide LIVE Streams',
      ruleKeys: ['hide_live_streams'],
    },
    {
      id: 'tt-autoplay',
      label: 'Stop Autoplay Loops',
      ruleKeys: ['stop_feed_autoplay_loop'],
    },
    {
      id: 'tt-comments',
      label: 'Hide Comments',
      ruleKeys: ['hide_comments'],
    },
  ],
};

export type QuickToggleState = 'on' | 'partial' | 'off';

export function getQuickToggleState(
  platformRules: Record<string, boolean>,
  ruleKeys: readonly string[],
): { enabledCount: number; totalCount: number; state: QuickToggleState } {
  const totalCount = ruleKeys.length;
  if (totalCount === 0) {
    return { enabledCount: 0, totalCount: 0, state: 'off' };
  }
  let enabledCount = 0;
  for (const key of ruleKeys) {
    if (platformRules[key] === true) {
      enabledCount += 1;
    }
  }
  const state: QuickToggleState =
    enabledCount === 0 ? 'off' : enabledCount === totalCount ? 'on' : 'partial';
  return { enabledCount, totalCount, state };
}

export function isQuickToggleEnabled(
  platformRules: Record<string, boolean>,
  ruleKeys: readonly string[],
): boolean {
  return getQuickToggleState(platformRules, ruleKeys).state === 'on';
}

export function countActivePlatformSwitches(
  platform: PlatformId,
  rules: PlatformRulesMap | Record<string, boolean>,
): { active: number; total: number } {
  const platformRules =
    platform in rules && typeof (rules as PlatformRulesMap)[platform] === 'object'
      ? (rules as PlatformRulesMap)[platform]
      : (rules as Record<string, boolean>);
  const defs = PLATFORM_SWITCHES[platform];
  let active = 0;
  for (const def of defs) {
    if (platformRules[def.ruleKey] === true) {
      active += 1;
    }
  }
  return { active, total: defs.length };
}

export function findActiveSchedule(
  schedules: readonly FocusSchedule[],
  activeScheduleName: string | null,
): FocusSchedule | null {
  if (!activeScheduleName) return null;
  return (
    schedules.find((s) => s.enabled && s.name === activeScheduleName) ?? null
  );
}

export interface FrictionStatusSummary {
  active: boolean;
  locked: boolean;
  text: string;
}

export function formatFrictionStatus(
  settings: GlobalSettings,
  effectiveState: EffectiveState,
  nowMs: number = Date.now(),
): FrictionStatusSummary {
  const { pinHash, cooldownSeconds, phraseLockEnabled, unlockedUntil } =
    settings.frictionLock;
  const methods: string[] = [];
  if (pinHash !== null) methods.push('PIN');
  if (cooldownSeconds > 0) methods.push(`${cooldownSeconds}s Cool-down`);
  if (phraseLockEnabled) methods.push('Phrase');

  if (methods.length === 0) {
    return { active: false, locked: false, text: 'Off' };
  }

  if (!effectiveState.isFrictionLocked && unlockedUntil !== null && unlockedUntil > nowMs) {
    const minsLeft = Math.max(1, Math.ceil((unlockedUntil - nowMs) / 60_000));
    return {
      active: true,
      locked: false,
      text: `Unlocked · ${minsLeft}m left`,
    };
  }

  return {
    active: true,
    locked: effectiveState.isFrictionLocked,
    text: `${methods.join(' + ')} active`,
  };
}

export function formatWeeklyFooterText(
  summary: Pick<
    WeeklyAnalyticsSummary,
    'totalHidden' | 'estimatedMinutesReclaimed'
  >,
): string {
  return `This week: ${summary.totalHidden} hidden · ~${summary.estimatedMinutesReclaimed} min reclaimed`;
}
