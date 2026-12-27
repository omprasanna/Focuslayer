import type { PlatformId, SwitchCategory } from '../../src/types/index.ts';

export type OptionsTabId =
  | 'controls'
  | 'profiles'
  | 'blocklist'
  | 'keywords'
  | 'schedules'
  | 'friction'
  | 'security'
  | 'reports'
  | 'settings';

export type RulesSubSection = 'all' | 'keywords' | 'whitelist' | 'zapper';

export interface OptionsTabDefinition {
  id: OptionsTabId;
  label: string;
  hash: string;
  isPlaceholder?: boolean;
}

export const OPTIONS_TABS: readonly OptionsTabDefinition[] = [
  { id: 'controls', label: 'Controls (100+)', hash: 'controls' },
  { id: 'profiles', label: 'Profiles & Presets', hash: 'profiles' },
  { id: 'blocklist', label: 'Blocklist & Redirects', hash: 'blocklist' },
  { id: 'keywords', label: 'Keywords, Whitelist & Zapper', hash: 'keywords' },
  { id: 'schedules', label: 'Schedules & Limits', hash: 'schedules' },
  { id: 'friction', label: 'Friction Locks', hash: 'friction' },
  { id: 'security', label: 'Security Dashboard', hash: 'security' },
  { id: 'reports', label: '12-Week Reports', hash: 'reports' },
  { id: 'settings', label: 'Backup & Settings', hash: 'settings' },
];

export function resolveTabFromHash(rawHash: string): {
  tab: OptionsTabId;
  subSection?: RulesSubSection;
} {
  const cleaned = rawHash.replace(/^#/, '').trim().toLowerCase();
  switch (cleaned) {
    case 'controls':
      return { tab: 'controls' };
    case 'profiles':
    case 'presets':
      return { tab: 'profiles' };
    case 'blocklist':
    case 'websites':
    case 'redirects':
    case 'exceptions':
      return { tab: 'blocklist' };
    case 'keywords':
      return { tab: 'keywords', subSection: 'all' };
    case 'whitelist':
      return { tab: 'keywords', subSection: 'whitelist' };
    case 'zapper':
      return { tab: 'keywords', subSection: 'zapper' };
    case 'schedules':
    case 'limits':
    case 'pomodoro':
      return { tab: 'schedules' };
    case 'friction':
    case 'locks':
    case 'incognito':
    case 'private':
    case 'tamper':
    case 'uninstall':
      return { tab: 'friction' };
    case 'security':
    case 'safety':
      return { tab: 'security' };
    case 'reports':
    case 'analytics':
    case 'tracking':
    case 'threats':
    case 'email':
    case 'emails':
    case 'pii':
    case 'leaks':
    case 'breaches':
      return { tab: 'reports' };
    case 'settings':
    case 'backup':
    case 'sync':
    case 'cloud':
      return { tab: 'settings' };
    default:
      return { tab: 'controls' };
  }
}

export const PLATFORM_DISPLAY_NAMES: Readonly<Record<PlatformId, string>> = {
  youtube: 'YouTube',
  facebook: 'Facebook',
  instagram: 'Instagram',
  x: 'X (Twitter)',
  reddit: 'Reddit',
  linkedin: 'LinkedIn',
  tiktok: 'TikTok Web',
};

export const CATEGORY_LABELS: Readonly<Record<SwitchCategory, string>> = {
  short_form: 'Short-Form Video',
  feeds: 'Feeds & Timelines',
  recommendations: 'Recommendations & Discovery',
  navigation: 'Navigation & Sidebars',
  comments: 'Comments & Chat',
  metrics: 'Engagement Metrics',
  sponsored: 'Sponsored & Ads',
  upsells: 'Upsells & Prompts',
  visual_playback: 'Visual & Playback',
};

export const DEFAULT_LANDING_OPTIONS: Readonly<
  Record<PlatformId, ReadonlyArray<{ value: string; label: string }>>
> = {
  youtube: [
    { value: '', label: 'Default (Home)' },
    { value: '/feed/subscriptions', label: 'Subscriptions (/feed/subscriptions)' },
    { value: '/playlist?list=WL', label: 'Watch Later (/playlist?list=WL)' },
    { value: '/feed/history', label: 'History (/feed/history)' },
  ],
  facebook: [
    { value: '', label: 'Default (News Feed)' },
    { value: '/?sk=h_chr', label: 'Chronological Feed (/?sk=h_chr)' },
    { value: '/messages/', label: 'Messages (/messages/)' },
  ],
  instagram: [
    { value: '', label: 'Default (Home)' },
    { value: '/?variant=following', label: 'Following (/?variant=following)' },
    { value: '/direct/inbox/', label: 'Direct Inbox (/direct/inbox/)' },
  ],
  x: [
    { value: '', label: 'Default (For You / Last Tab)' },
    { value: '/home', label: 'Following / Home (/home)' },
    { value: '/messages', label: 'Messages (/messages)' },
    { value: '/compose/post', label: 'Compose (/compose/post)' },
  ],
  reddit: [
    { value: '', label: 'Default (Home)' },
    { value: '/?feed=home', label: 'Clean Home (/?feed=home)' },
    { value: '/search/', label: 'Search (/search/)' },
  ],
  linkedin: [
    { value: '', label: 'Default (Feed)' },
    { value: '/jobs/', label: 'Jobs (/jobs/)' },
    { value: '/messaging/', label: 'Messaging (/messaging/)' },
  ],
  tiktok: [
    { value: '', label: 'Default (For You)' },
    { value: '/search', label: 'Search (/search)' },
    { value: '/tiktokstudio/upload', label: 'Creator Upload (/tiktokstudio/upload)' },
  ],
};

export interface WhitelistExemptionOption {
  ruleKey: string;
  label: string;
}

export const WHITELIST_EXEMPTION_OPTIONS: readonly WhitelistExemptionOption[] = [
  { ruleKey: '*', label: 'All Filters' },
  { ruleKey: 'blur_thumbnails', label: 'Unblur Thumbnails' },
  { ruleKey: 'hide_comments', label: 'Show Comments' },
  { ruleKey: 'hide_like_counts', label: 'Show Metrics' },
  { ruleKey: 'stop_autoplay', label: 'Allow Autoplay' },
];
