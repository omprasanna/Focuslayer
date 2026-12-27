import {
  CURRENT_SCHEMA_VERSION,
  PLATFORM_IDS,
  STORAGE_KEYS,
  type AdultContentConfig,
  type AppMode,
  type BlockedPageAppearance,
  type ContextProfile,
  type DailySiteLimitsMap,
  type DefaultRedirects,
  type EmailAlertLog,
  type EmailMonitorConfig,
  type GlobalSettings,
  type IncognitoBlockingConfig,
  type PiiLeakLog,
  type PiiMonitorConfig,
  type PlatformId,
  type SyncConfig,
  type TamperLog,
  type TamperProtectionConfig,
  type PlatformRulesMap,
  type PomodoroConfig,
  type PomodoroRuntimeState,
  type SiteAccessConfig,
  type StorageSchemaMap,
  type ThreatLog,
  type ThreatProtectionConfig,
  type TrackingMonitorConfig,
  type VisualModifiers,
  type WhitelistOnlyModeConfig,
} from '../types/index.ts';
import {
  PLATFORM_SWITCHES,
  createAllOffPlatformRules,
} from './switchRegistry.ts';

export const BUILT_IN_PROFILE_IDS = {
  DEFAULT: 'default',
  USER_MODE: 'user-mode',
  CREATOR_MODE: 'creator-mode',
  JUST_THE_VIDEO: 'just-the-video',
  NO_NUMBERS: 'no-numbers',
} as const;

export const DEFAULT_REDIRECT_TARGETS_USER: DefaultRedirects = {
  youtube: '/feed/subscriptions',
  facebook: '/?sk=h_chr',
  instagram: '/?variant=following',
  x: '/home',
  reddit: '/?feed=home',
  linkedin: '/jobs/',
  tiktok: '/search',
};

export const DEFAULT_REDIRECT_TARGETS_CREATOR: DefaultRedirects = {
  youtube: '/feed/subscriptions',
  facebook: '/?sk=h_chr',
  instagram: '/?variant=following',
  x: '/home',
  reddit: '/?feed=home',
  linkedin: '/messaging/',
  tiktok: '/tiktokstudio/upload',
};

export const DEFAULT_FRICTION_COOLDOWN_SECONDS = 60 as const;

export const DEFAULT_VISUAL_MODIFIERS: VisualModifiers = {
  stopAutoplay: false,
  blurThumbnails: false,
  grayscaleMode: false,
};

export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function buildRulesFromPredicate(
  predicate: (platform: PlatformId, ruleKey: string, category: string) => boolean,
): PlatformRulesMap {
  const rules = createAllOffPlatformRules();
  for (const platform of PLATFORM_IDS) {
    for (const def of PLATFORM_SWITCHES[platform]) {
      rules[platform][def.ruleKey] = predicate(
        platform,
        def.ruleKey,
        def.category,
      );
    }
  }
  return rules;
}

function buildRulesFromAllowList(
  enabledMap: Partial<Record<PlatformId, readonly string[]>>,
): PlatformRulesMap {
  const rules = createAllOffPlatformRules();
  for (const platform of PLATFORM_IDS) {
    const keys = enabledMap[platform];
    if (!keys) continue;
    for (const key of keys) {
      rules[platform][key] = true;
    }
  }
  return rules;
}

function buildProfile(options: {
  id: string;
  name: string;
  baseMode: AppMode;
  visualModifiers?: Partial<VisualModifiers>;
  defaultRedirects?: DefaultRedirects;
  rules: PlatformRulesMap;
  timestamp: string;
}): ContextProfile {
  return {
    id: options.id,
    name: options.name,
    baseMode: options.baseMode,
    isBuiltIn: true,
    visualModifiers: {
      ...DEFAULT_VISUAL_MODIFIERS,
      ...options.visualModifiers,
    },
    defaultRedirects: { ...options.defaultRedirects },
    rules: options.rules,
    createdAt: options.timestamp,
    updatedAt: options.timestamp,
  };
}

/**
 * Creator Mode keeps comments, messaging, and creator analytics/metrics
 * visible while stripping algorithmic feeds, Explore grids, Shorts/Reels,
 * discovery rails, and upsells.
 */
const CREATOR_PRESERVED_RULES = new Set<string>([
  'block_entire_site',
  'hide_comments',
  'hide_live_chat',
  'hide_messaging_overlay',
]);

const JUST_THE_VIDEO_ENABLED: Partial<Record<PlatformId, readonly string[]>> = {
  youtube: [
    'hide_shorts_home',
    'hide_shorts_subscriptions',
    'hide_shorts_search',
    'hide_shorts_channel',
    'hide_shorts_sidebar',
    'redirect_shorts_to_watch',
    'hide_mixes',
    'hide_playables',
    'hide_merch_shelf',
    'hide_watch_sidebar',
    'hide_end_screens',
    'hide_info_cards',
    'hide_live_chat',
    'hide_comments',
  ],
  facebook: [
    'hide_reels_feed',
    'hide_reels_nav',
    'hide_stories_tray',
    'redirect_reels',
    'hide_watch_videos',
  ],
  instagram: [
    'hide_reels_nav',
    'hide_reels_feed',
    'hide_reels_profile_tab',
    'redirect_reels',
    'hide_stories_tray',
  ],
  tiktok: [
    'hide_for_you_feed',
    'hide_explore_feed',
    'hide_live_streams',
    'redirect_for_you',
    'stop_feed_autoplay_loop',
    'hide_discover_sidebar',
    'hide_comments',
  ],
};

export function createBuiltInProfiles(
  timestamp: string = new Date().toISOString(),
): Record<string, ContextProfile> {
  // 1. Safe Defaults — all 117 platform switches and modifiers OFF on fresh install
  const defaultProfile = buildProfile({
    id: BUILT_IN_PROFILE_IDS.DEFAULT,
    name: 'Safe Defaults',
    baseMode: 'USER',
    rules: createAllOffPlatformRules(),
    timestamp,
  });

  // 2. User Mode — strict focus defaults across all 7 platforms
  const userModeProfile = buildProfile({
    id: BUILT_IN_PROFILE_IDS.USER_MODE,
    name: 'User Mode',
    baseMode: 'USER',
    visualModifiers: { stopAutoplay: true },
    defaultRedirects: DEFAULT_REDIRECT_TARGETS_USER,
    rules: buildRulesFromPredicate((_platform, ruleKey) => ruleKey !== 'block_entire_site'),
    timestamp,
  });

  // 3. Creator Mode — strips consumption feeds while preserving upload/compose,
  // DMs, comment moderation, search, and engagement/analytics numbers.
  const creatorModeProfile = buildProfile({
    id: BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    name: 'Creator Mode',
    baseMode: 'CREATOR',
    visualModifiers: { stopAutoplay: true },
    defaultRedirects: DEFAULT_REDIRECT_TARGETS_CREATOR,
    rules: buildRulesFromPredicate((_platform, ruleKey, category) => {
      if (category === 'metrics') return false;
      if (CREATOR_PRESERVED_RULES.has(ruleKey)) return false;
      return true;
    }),
    timestamp,
  });

  // 4. Quick Preset: "Just the video"
  const justTheVideoProfile = buildProfile({
    id: BUILT_IN_PROFILE_IDS.JUST_THE_VIDEO,
    name: 'Just the video',
    baseMode: 'USER',
    visualModifiers: { stopAutoplay: true },
    defaultRedirects: {
      youtube: '/feed/subscriptions',
      instagram: '/?variant=following',
      tiktok: '/search',
    },
    rules: buildRulesFromAllowList(JUST_THE_VIDEO_ENABLED),
    timestamp,
  });

  // 5. Quick Preset: "No numbers"
  const noNumbersProfile = buildProfile({
    id: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
    name: 'No numbers',
    baseMode: 'USER',
    rules: buildRulesFromPredicate((_platform, _ruleKey, category) => {
      return category === 'metrics';
    }),
    timestamp,
  });

  return {
    [defaultProfile.id]: defaultProfile,
    [userModeProfile.id]: userModeProfile,
    [creatorModeProfile.id]: creatorModeProfile,
    [justTheVideoProfile.id]: justTheVideoProfile,
    [noNumbersProfile.id]: noNumbersProfile,
  };
}

/**
 * Non-mutating merge applying a quick preset overlay on top of a base profile.
 * Rules and visual modifiers are OR-merged; default redirects prefer the overlay.
 */
export function applyPresetOverlay(
  base: ContextProfile,
  overlay: ContextProfile,
  timestamp: string = new Date().toISOString(),
): ContextProfile {
  const mergedRules = createAllOffPlatformRules();

  for (const platform of PLATFORM_IDS) {
    const basePlatform = base.rules[platform];
    const overlayPlatform = overlay.rules[platform];
    for (const [ruleKey, enabled] of Object.entries(basePlatform)) {
      if (enabled) mergedRules[platform][ruleKey] = true;
    }
    for (const [ruleKey, enabled] of Object.entries(overlayPlatform)) {
      if (enabled) mergedRules[platform][ruleKey] = true;
    }
  }

  return {
    ...base,
    visualModifiers: {
      stopAutoplay:
        base.visualModifiers.stopAutoplay ||
        overlay.visualModifiers.stopAutoplay,
      blurThumbnails:
        base.visualModifiers.blurThumbnails ||
        overlay.visualModifiers.blurThumbnails,
      grayscaleMode:
        base.visualModifiers.grayscaleMode ||
        overlay.visualModifiers.grayscaleMode,
    },
    defaultRedirects: {
      ...base.defaultRedirects,
      ...overlay.defaultRedirects,
    },
    rules: mergedRules,
    updatedAt: timestamp,
  };
}

export function createDefaultBlockedPageAppearance(): BlockedPageAppearance {
  return {
    mode: 'preset',
    presetId: 'cat-guard',
    customImageDataUrl: null,
    customImageUrl: null,
    customHeadline: '',
    customMessage: '',
    showOnDailyLimit: true,
    showOnFullSiteBlock: false,
  };
}

export function createDefaultSiteAccessConfig(): SiteAccessConfig {
  return {
    enabled: false,
    passwordHash: null,
    useFrictionPinFallback: true,
    defaultUnlockMinutes: 15,
    allowedDurations: [5, 15, 30, 60],
  };
}

export function createDefaultWhitelistOnlyModeConfig(): WhitelistOnlyModeConfig {
  return {
    enabled: false,
    allowLocalhost: true,
    redirectUrl: null,
  };
}

export function createDefaultAdultContentConfig(): AdultContentConfig {
  return {
    enabled: false,
    blockAdultDomains: true,
    blockAdultTlds: true,
    blockExplicitKeywords: true,
    enforceSafeSearch: true,
    allowExceptions: true,
    blockIncognito: false,
    scanPageContent: true,
    redirectUrl: null,
  };
}

export function createDefaultIncognitoBlockingConfig(): IncognitoBlockingConfig {
  return {
    enabled: false,
    mode: 'enforce_rules',
    blockDuringSchedulesOnly: false,
    warnWhenPermissionMissing: true,
  };
}

export function createDefaultTamperProtectionConfig(): TamperProtectionConfig {
  return {
    enabled: false,
    blockExtensionsPage: true,
    blockDeveloperToolsPages: false,
    onlyWhileLockedOrScheduled: true,
    logTamperAttempts: true,
  };
}

export function createDefaultTamperLog(): TamperLog {
  return {
    events: [],
  };
}

export function createDefaultSyncConfig(): SyncConfig {
  return {
    enabled: false,
    autoSync: false,
    deviceLabel: 'This Browser',
    lastSyncedAt: null,
    lastSyncDirection: null,
    lastSyncedChecksum: null,
    lastContentHash: null,
  };
}

export function createDefaultTrackingMonitorConfig(): TrackingMonitorConfig {
  return {
    enabled: true,
    blockDetectedTrackers: false,
    stripTrackingParams: false,
  };
}

export function createDefaultThreatProtectionConfig(): ThreatProtectionConfig {
  return {
    enabled: true,
    blockPhishing: true,
    blockMalware: true,
    blockCryptominers: true,
    blockScams: true,
    enableHeuristics: true,
    allowExceptions: true,
    showAlerts: true,
  };
}

export function createDefaultThreatLog(): ThreatLog {
  return {
    events: [],
    lastAcknowledgedAt: null,
  };
}

export function createDefaultEmailMonitorConfig(): EmailMonitorConfig {
  return {
    enabled: true,
    showInlineBanner: true,
    scanLinks: true,
    scanAttachments: true,
    detectSpoofing: true,
    trustedSenderDomains: [],
  };
}

export function createDefaultEmailAlertLog(): EmailAlertLog {
  return {
    events: [],
    lastAcknowledgedAt: null,
  };
}

export function createDefaultPiiMonitorConfig(): PiiMonitorConfig {
  return {
    enabled: true,
    showInlineBanner: true,
    scanUrls: true,
    scanForms: true,
    warnInsecureHttp: true,
    monitoredIdentities: [],
    trustedDomains: [],
  };
}

export function createDefaultPiiLeakLog(): PiiLeakLog {
  return {
    events: [],
    lastAcknowledgedAt: null,
  };
}

export function createDefaultPomodoroConfig(): PomodoroConfig {
  return {
    workMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    cyclesBeforeLongBreak: 4,
    autoStartBreaks: true,
    autoStartWork: false,
    focusProfileId: null,
    strictBlockDuringFocus: false,
    pauseBlockingOnBreak: false,
  };
}

export function createDefaultPomodoroRuntimeState(
  workMinutes: number = 25,
  dateKey: string = getLocalDateKey(),
): PomodoroRuntimeState {
  return {
    phase: 'IDLE',
    status: 'IDLE',
    startedAt: null,
    endsAt: null,
    remainingSeconds: workMinutes * 60,
    completedCycles: 0,
    totalFocusSecondsToday: 0,
    lastResetDate: dateKey,
  };
}

export function createDefaultGlobalSettings(
  timestamp: string = new Date().toISOString(),
): GlobalSettings {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    activeMode: 'USER',
    activeProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
    isPaused: false,
    intentionality: {
      enabled: false,
      delaySeconds: 3,
      platforms: [...PLATFORM_IDS],
      quickIntents: [
        { id: 'search', label: 'Search', targetAction: 'SEARCH' },
        { id: 'dms', label: 'Check DMs', targetAction: 'DMS' },
        { id: 'create', label: 'Creator Post', targetAction: 'CREATE' },
        {
          id: 'break-10',
          label: '10-min break',
          targetAction: 'TIMED_BREAK',
          durationMinutes: 10,
        },
      ],
    },
    frictionLock: {
      pinHash: null,
      cooldownSeconds: 0,
      phraseLockEnabled: false,
      unlockedUntil: null,
    },
    blockedPageAppearance: createDefaultBlockedPageAppearance(),
    siteAccess: createDefaultSiteAccessConfig(),
    whitelistOnlyMode: createDefaultWhitelistOnlyModeConfig(),
    adultContent: createDefaultAdultContentConfig(),
    trackingMonitor: createDefaultTrackingMonitorConfig(),
    threatProtection: createDefaultThreatProtectionConfig(),
    emailMonitor: createDefaultEmailMonitorConfig(),
    piiMonitor: createDefaultPiiMonitorConfig(),
    incognitoBlocking: createDefaultIncognitoBlockingConfig(),
    tamperProtection: createDefaultTamperProtectionConfig(),
    syncConfig: createDefaultSyncConfig(),
    pomodoro: createDefaultPomodoroConfig(),
    trackBrowserWideUsage: true,
    updatedAt: timestamp,
  };
}

export function createDefaultDailyLimits(
  dateKey: string = getLocalDateKey(),
): DailySiteLimitsMap {
  return {
    youtube: {
      platform: 'youtube',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    facebook: {
      platform: 'facebook',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    instagram: {
      platform: 'instagram',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    x: {
      platform: 'x',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    reddit: {
      platform: 'reddit',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    linkedin: {
      platform: 'linkedin',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
    tiktok: {
      platform: 'tiktok',
      dailyLimitMinutes: 30,
      enabled: false,
      usedSecondsToday: 0,
      lastResetDate: dateKey,
    },
  };
}

export function createDefaultStorageState(
  now: Date = new Date(),
): StorageSchemaMap {
  const timestamp = now.toISOString();
  const dateKey = getLocalDateKey(now);

  return {
    [STORAGE_KEYS.SETTINGS]: createDefaultGlobalSettings(timestamp),
    [STORAGE_KEYS.PROFILES]: createBuiltInProfiles(timestamp),
    [STORAGE_KEYS.SCHEDULES]: [],
    [STORAGE_KEYS.LIMITS]: createDefaultDailyLimits(dateKey),
    [STORAGE_KEYS.KEYWORDS]: [],
    [STORAGE_KEYS.WHITELIST]: [],
    [STORAGE_KEYS.ZAPPED]: [],
    [STORAGE_KEYS.BLOCKLIST]: [],
    [STORAGE_KEYS.DOMAIN_EXCEPTIONS]: [],
    [STORAGE_KEYS.ANALYTICS]: {},
    [STORAGE_KEYS.WEB_USAGE]: {},
    [STORAGE_KEYS.TRACKER_LOG]: {},
    [STORAGE_KEYS.THREAT_LOG]: createDefaultThreatLog(),
    [STORAGE_KEYS.EMAIL_ALERT_LOG]: createDefaultEmailAlertLog(),
    [STORAGE_KEYS.PII_LEAK_LOG]: createDefaultPiiLeakLog(),
    [STORAGE_KEYS.TAMPER_LOG]: createDefaultTamperLog(),
  };
}
