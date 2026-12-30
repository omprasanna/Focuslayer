import { browser } from 'wxt/browser';
import { z } from 'zod';
import {
  BG_POMODORO_STATE_KEY,
  BG_SITE_UNLOCKS_KEY,
} from '../background/constants.ts';
import {
  ANALYTICS_RETENTION_DAYS,
  AdultContentConfigSchema,
  AnalyticsBatchEventSchema,
  AnalyticsMapSchema,
  BlockedPageAppearanceSchema,
  CURRENT_SCHEMA_VERSION,
  ContextProfileSchema,
  CustomBlockEntrySchema,
  DailySiteLimitSchema,
  DailySiteLimitsMapSchema,
  DomainExceptionEntrySchema,
  EmailAlertLogSchema,
  EmailMonitorConfigSchema,
  FocusLayerExportV1Schema,
  FocusScheduleSchema,
  FrictionLockConfigSchema,
  GlobalSettingsSchema,
  IncognitoBlockingConfigSchema,
  IntentionalityConfigSchema,
  KeywordFilterSchema,
  PLATFORM_IDS,
  PiiLeakLogSchema,
  PiiMonitorConfigSchema,
  PlatformIdSchema,
  PomodoroConfigSchema,
  PomodoroRuntimeStateSchema,
  STORAGE_KEYS,
  SiteAccessConfigSchema,
  SyncConfigSchema,
  TamperLogSchema,
  TamperProtectionConfigSchema,
  TempSiteUnlockSchema,
  ThreatLogSchema,
  ThreatProtectionConfigSchema,
  TrackerLogMapSchema,
  TrackingMonitorConfigSchema,
  WebUsageMapSchema,
  WhitelistEntrySchema,
  WhitelistOnlyModeConfigSchema,
  ZappedElementSchema,
  createSafeRecordSchema,
  type AnalyticsBatchEvent,
  type AnalyticsDailyRollup,
  type AnalyticsMap,
  type ApiResponse,
  type AppMode,
  type ContentType,
  type ContextProfile,
  type CustomBlockEntry,
  type DailySiteLimit,
  type DailySiteLimitsMap,
  type DomainExceptionEntry,
  type DomainUsageDailyEntry,
  type EffectiveState,
  type EmailAlertEvent,
  type EmailAlertLog,
  type FocusLayerExportV1,
  type FocusSchedule,
  type GlobalSettings,
  type KeywordFilter,
  type PiiLeakEvent,
  type PiiLeakLog,
  type PlatformId,
  type StorageKey,
  type StorageSchemaMap,
  type TamperAttemptEvent,
  type TamperLog,
  type ThreatEvent,
  type ThreatLog,
  type TrackerCategoryCounts,
  type TrackerLogMap,
  type TrackerSiteDailyEntry,
  type WebUsageMap,
  type WhitelistEntry,
  type ZappedElement,
  type ZappedPlatform,
} from '../types/index.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import { whitelistIdentifiersMatch } from '../utils/whitelistKeys.ts';
import {
  BUILT_IN_PROFILE_IDS,
  createBuiltInProfiles,
  createDefaultAdultContentConfig,
  createDefaultBlockedPageAppearance,
  createDefaultDailyLimits,
  createDefaultEmailAlertLog,
  createDefaultEmailMonitorConfig,
  createDefaultGlobalSettings,
  createDefaultIncognitoBlockingConfig,
  createDefaultPiiLeakLog,
  createDefaultPiiMonitorConfig,
  createDefaultPomodoroConfig,
  createDefaultPomodoroRuntimeState,
  createDefaultSiteAccessConfig,
  createDefaultStorageState,
  createDefaultSyncConfig,
  createDefaultTamperLog,
  createDefaultTamperProtectionConfig,
  createDefaultThreatLog,
  createDefaultThreatProtectionConfig,
  createDefaultTrackingMonitorConfig,
  createDefaultWhitelistOnlyModeConfig,
  getLocalDateKey,
} from './defaults.ts';
import {
  PLATFORM_SWITCHES,
  isValidPlatformRuleKey,
} from './switchRegistry.ts';

// ---------------------------------------------------------------------------
// Storage Area Abstraction (testable with fakeBrowser or custom mocks)
// ---------------------------------------------------------------------------

export interface StorageAreaLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: ValidationIssue[] };

export type ImportConfigResult =
  | { ok: true; data: { importedAt: string } }
  | {
      ok: false;
      error: 'INVALID_PAYLOAD' | 'STORAGE_ERROR';
      message: string;
      issues?: ValidationIssue[];
    };

export interface MigrationResult {
  migrated: StorageSchemaMap;
  fromVersion: number;
  toVersion: number;
  didMigrate: boolean;
}

const ALL_STORAGE_KEYS: readonly StorageKey[] = Object.values(STORAGE_KEYS);
const BUILT_IN_PROFILE_ID_SET = new Set<string>(
  Object.values(BUILT_IN_PROFILE_IDS),
);

function getOwn<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

const ProfilesRecordSchema = createSafeRecordSchema(
  ContextProfileSchema,
).superRefine((profiles, ctx) => {
    for (const [key, profile] of Object.entries(profiles)) {
      if (profile.id !== key) {
        ctx.addIssue({
          code: 'custom',
          path: [key, 'id'],
          message: `Profile id '${profile.id}' must match map key '${key}'`,
        });
      }
    }
  });
const SchedulesArraySchema = z.array(FocusScheduleSchema);
const KeywordsArraySchema = z.array(KeywordFilterSchema);
const WhitelistArraySchema = z.array(WhitelistEntrySchema);
const ZappedArraySchema = z.array(ZappedElementSchema);
const BlocklistArraySchema = z.array(CustomBlockEntrySchema);
const DomainExceptionsArraySchema = z.array(DomainExceptionEntrySchema);

// Standard time-saved heuristic (seconds per blocked item)
export const DEFAULT_TIME_SAVED_WEIGHTS: Readonly<Record<ContentType, number>> = {
  shorts: 45,
  reels: 45,
  stories: 20,
  ads: 10,
  recommendations: 30,
  keywords: 15,
  zapped: 10,
  redirect: 120,
};

// ---------------------------------------------------------------------------
// Pure Helpers: Dates, Schedule Matching, Validation & Migration
// ---------------------------------------------------------------------------

function parseTimeToMinutes(hhmm: string): number {
  const [hoursStr = '0', minsStr = '0'] = hhmm.split(':');
  return Number(hoursStr) * 60 + Number(minsStr);
}

function getCutoffDateKey(now: Date, retentionDays: number): string {
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  cutoff.setDate(cutoff.getDate() - retentionDays);
  return getLocalDateKey(cutoff);
}

function pruneAnalyticsMap(
  analytics: AnalyticsMap,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): AnalyticsMap {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const pruned: AnalyticsMap = {};

  for (const [key, entry] of Object.entries(analytics)) {
    if (entry.dateKey >= cutoffKey) {
      pruned[key] = entry;
    }
  }

  return pruned;
}

function pruneWebUsageMap(
  usage: WebUsageMap,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): WebUsageMap {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const pruned: WebUsageMap = {};

  for (const [key, entry] of Object.entries(usage)) {
    if (entry.dateKey >= cutoffKey) {
      pruned[key] = entry;
    }
  }

  return pruned;
}

function pruneTrackerLogMap(
  log: TrackerLogMap,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): TrackerLogMap {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const pruned: TrackerLogMap = {};

  for (const [key, entry] of Object.entries(log)) {
    if (entry.dateKey >= cutoffKey) {
      pruned[key] = entry;
    }
  }

  return pruned;
}

const MAX_THREAT_EVENTS = 500;

function pruneThreatLog(
  log: ThreatLog,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): ThreatLog {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const events = log.events
    .filter((event) => event.dateKey >= cutoffKey)
    .slice(0, MAX_THREAT_EVENTS);
  return {
    events,
    lastAcknowledgedAt: log.lastAcknowledgedAt,
  };
}

const MAX_EMAIL_ALERTS = 500;

function pruneEmailAlertLog(
  log: EmailAlertLog,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): EmailAlertLog {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const events = log.events
    .filter((event) => event.dateKey >= cutoffKey)
    .slice(0, MAX_EMAIL_ALERTS);
  return {
    events,
    lastAcknowledgedAt: log.lastAcknowledgedAt,
  };
}

const MAX_PII_LEAK_EVENTS = 500;

function prunePiiLeakLog(
  log: PiiLeakLog,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): PiiLeakLog {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  const events = log.events
    .filter((event) => event.dateKey >= cutoffKey)
    .slice(0, MAX_PII_LEAK_EVENTS);
  return {
    events,
    lastAcknowledgedAt: log.lastAcknowledgedAt,
  };
}

const MAX_TAMPER_EVENTS = 100;

function pruneTamperLog(
  log: TamperLog,
  now: Date = new Date(),
  retentionDays: number = ANALYTICS_RETENTION_DAYS,
): TamperLog {
  const cutoffKey = getCutoffDateKey(now, retentionDays);
  return {
    events: log.events
      .filter((event) => event.dateKey >= cutoffKey)
      .slice(0, MAX_TAMPER_EVENTS),
  };
}

function isScheduleActiveAt(schedule: FocusSchedule, now: Date): boolean {
  if (!schedule.enabled) return false;

  const currentDay = now.getDay();
  const prevDay = (currentDay + 6) % 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = parseTimeToMinutes(schedule.startTime);
  const endMinutes = parseTimeToMinutes(schedule.endTime);

  if (startMinutes === endMinutes) {
    // Full 24-hour window on scheduled days
    return schedule.daysOfWeek.includes(currentDay);
  }

  if (startMinutes < endMinutes) {
    // Same-day window: [start, end)
    return (
      schedule.daysOfWeek.includes(currentDay) &&
      nowMinutes >= startMinutes &&
      nowMinutes < endMinutes
    );
  }

  // Overnight window (e.g. 22:00 -> 06:00)
  return (
    (schedule.daysOfWeek.includes(currentDay) && nowMinutes >= startMinutes) ||
    (schedule.daysOfWeek.includes(prevDay) && nowMinutes < endMinutes)
  );
}

function formatZodIssues(issues: readonly z.core.$ZodIssue[]): ValidationIssue[] {
  return issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : '(root)',
    message: issue.message,
  }));
}

function normalizeRecord<T>(
  raw: unknown,
  schema: z.ZodType<T>,
  fallback: T,
): { value: T; usedFallback: boolean } {
  if (raw === undefined) {
    return { value: fallback, usedFallback: true };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) {
    return { value: parsed.data, usedFallback: false };
  }
  return { value: fallback, usedFallback: true };
}

function isFrictionCurrentlyLocked(
  settings: GlobalSettings,
  nowMs: number,
): boolean {
  const { pinHash, cooldownSeconds, phraseLockEnabled, unlockedUntil } =
    settings.frictionLock;
  const hasLockMechanism =
    pinHash !== null || cooldownSeconds > 0 || phraseLockEnabled;

  if (!hasLockMechanism) return false;
  if (unlockedUntil !== null && unlockedUntil > nowMs) return false;
  return true;
}

/**
 * Schema migration registry for future versions (keyed by target version).
 */
const MIGRATIONS: ReadonlyArray<{
  toVersion: number;
  migrate: (state: StorageSchemaMap, now: Date) => StorageSchemaMap;
}> = [];

function backfillProfileRules(
  profiles: Record<string, ContextProfile>,
  builtIns: Record<string, ContextProfile>,
): boolean {
  let didChange = false;
  for (const [profileId, profile] of Object.entries(profiles)) {
    const builtInFallback = getOwn(builtIns, profileId);
    let profileChanged = false;
    const nextRules = { ...profile.rules };

    for (const platform of PLATFORM_IDS) {
      const existingPlatformRules = nextRules[platform] ?? {};
      let platformChanged = false;
      let updatedPlatformRules: Record<string, boolean> | null = null;

      for (const def of PLATFORM_SWITCHES[platform]) {
        if (
          !Object.prototype.hasOwnProperty.call(
            existingPlatformRules,
            def.ruleKey,
          )
        ) {
          if (!updatedPlatformRules) {
            updatedPlatformRules = { ...existingPlatformRules };
          }
          updatedPlatformRules[def.ruleKey] =
            builtInFallback?.rules[platform][def.ruleKey] ?? false;
          platformChanged = true;
        }
      }

      if (platformChanged && updatedPlatformRules) {
        nextRules[platform] = updatedPlatformRules;
        profileChanged = true;
      }
    }

    if (profileChanged) {
      profiles[profileId] = {
        ...profile,
        rules: nextRules,
      };
      didChange = true;
    }
  }
  return didChange;
}

/**
 * Migrates raw `browser.storage.local` data (including missing or legacy v0
 * records) into a strictly validated v1 `StorageSchemaMap`.
 */
export function migrateRawStorage(
  raw: Record<string, unknown>,
  now: Date = new Date(),
): MigrationResult {
  const defaults = createDefaultStorageState(now);
  const timestamp = now.toISOString();
  const dateKey = getLocalDateKey(now);

  const rawSettings = raw[STORAGE_KEYS.SETTINGS];
  const rawVersion =
    typeof rawSettings === 'object' &&
    rawSettings !== null &&
    'schemaVersion' in rawSettings &&
    typeof rawSettings.schemaVersion === 'number'
      ? rawSettings.schemaVersion
      : 0;

  let didMigrate = rawVersion < CURRENT_SCHEMA_VERSION;

  // Settings (also gracefully upgrades partial/v0 settings objects)
  let settings: GlobalSettings;
  const parsedSettings = GlobalSettingsSchema.safeParse(rawSettings);
  if (parsedSettings.success) {
    settings = parsedSettings.data;
    if (settings.schemaVersion < CURRENT_SCHEMA_VERSION) {
      settings = {
        ...settings,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        updatedAt: timestamp,
      };
      didMigrate = true;
    }
  } else {
    didMigrate = true;
    if (typeof rawSettings === 'object' && rawSettings !== null) {
      const legacy = rawSettings as Record<string, unknown>;
      const activeMode =
        legacy['activeMode'] === 'CREATOR' ? 'CREATOR' : 'USER';
      const activeProfileId =
        typeof legacy['activeProfileId'] === 'string' &&
        legacy['activeProfileId'].length > 0
          ? legacy['activeProfileId']
          : legacy['activeProfileId'] === null
            ? null
            : BUILT_IN_PROFILE_IDS.DEFAULT;

      const parsedIntentionality = IntentionalityConfigSchema.safeParse(
        legacy['intentionality'],
      );
      const parsedFrictionLock = FrictionLockConfigSchema.safeParse(
        legacy['frictionLock'],
      );
      const parsedAppearance = BlockedPageAppearanceSchema.safeParse(
        legacy['blockedPageAppearance'],
      );
      const parsedSiteAccess = SiteAccessConfigSchema.safeParse(
        legacy['siteAccess'],
      );
      const parsedWhitelistOnlyMode = WhitelistOnlyModeConfigSchema.safeParse(
        legacy['whitelistOnlyMode'],
      );
      const parsedAdultContent = AdultContentConfigSchema.safeParse(
        legacy['adultContent'],
      );
      const parsedTrackingMonitor = TrackingMonitorConfigSchema.safeParse(
        legacy['trackingMonitor'],
      );
      const parsedThreatProtection = ThreatProtectionConfigSchema.safeParse(
        legacy['threatProtection'],
      );
      const parsedEmailMonitor = EmailMonitorConfigSchema.safeParse(
        legacy['emailMonitor'],
      );
      const parsedPiiMonitor = PiiMonitorConfigSchema.safeParse(
        legacy['piiMonitor'],
      );
      const parsedIncognitoBlocking = IncognitoBlockingConfigSchema.safeParse(
        legacy['incognitoBlocking'],
      );
      const parsedTamperProtection = TamperProtectionConfigSchema.safeParse(
        legacy['tamperProtection'],
      );
      const parsedSyncConfig = SyncConfigSchema.safeParse(legacy['syncConfig']);
      const parsedPomodoro = PomodoroConfigSchema.safeParse(legacy['pomodoro']);

      settings = {
        ...defaults[STORAGE_KEYS.SETTINGS],
        schemaVersion: CURRENT_SCHEMA_VERSION,
        activeMode,
        activeProfileId,
        isPaused: legacy['isPaused'] === true,
        intentionality: parsedIntentionality.success
          ? parsedIntentionality.data
          : defaults[STORAGE_KEYS.SETTINGS].intentionality,
        frictionLock: parsedFrictionLock.success
          ? parsedFrictionLock.data
          : defaults[STORAGE_KEYS.SETTINGS].frictionLock,
        blockedPageAppearance: parsedAppearance.success
          ? parsedAppearance.data
          : createDefaultBlockedPageAppearance(),
        siteAccess: parsedSiteAccess.success
          ? parsedSiteAccess.data
          : createDefaultSiteAccessConfig(),
        whitelistOnlyMode: parsedWhitelistOnlyMode.success
          ? parsedWhitelistOnlyMode.data
          : createDefaultWhitelistOnlyModeConfig(),
        adultContent: parsedAdultContent.success
          ? {
              ...parsedAdultContent.data,
              blockIncognito: parsedAdultContent.data.blockIncognito ?? false,
              scanPageContent: parsedAdultContent.data.scanPageContent ?? true,
            }
          : createDefaultAdultContentConfig(),
        trackingMonitor: parsedTrackingMonitor.success
          ? parsedTrackingMonitor.data
          : createDefaultTrackingMonitorConfig(),
        threatProtection: parsedThreatProtection.success
          ? parsedThreatProtection.data
          : createDefaultThreatProtectionConfig(),
        emailMonitor: parsedEmailMonitor.success
          ? parsedEmailMonitor.data
          : createDefaultEmailMonitorConfig(),
        piiMonitor: parsedPiiMonitor.success
          ? parsedPiiMonitor.data
          : createDefaultPiiMonitorConfig(),
        incognitoBlocking: parsedIncognitoBlocking.success
          ? parsedIncognitoBlocking.data
          : createDefaultIncognitoBlockingConfig(),
        tamperProtection: parsedTamperProtection.success
          ? parsedTamperProtection.data
          : createDefaultTamperProtectionConfig(),
        syncConfig: parsedSyncConfig.success
          ? parsedSyncConfig.data
          : createDefaultSyncConfig(),
        pomodoro: parsedPomodoro.success
          ? parsedPomodoro.data
          : createDefaultPomodoroConfig(),
        trackBrowserWideUsage: legacy['trackBrowserWideUsage'] !== false,
        updatedAt: timestamp,
      };
    } else {
      settings = defaults[STORAGE_KEYS.SETTINGS];
    }
  }

  // Profiles — ensure all built-in profiles are present while preserving valid custom ones
  const builtIns = createBuiltInProfiles(timestamp);
  const rawProfiles = raw[STORAGE_KEYS.PROFILES];
  const validProfiles: Record<string, ContextProfile> = {};

  if (
    typeof rawProfiles === 'object' &&
    rawProfiles !== null &&
    !Array.isArray(rawProfiles)
  ) {
    for (const [key, value] of Object.entries(rawProfiles)) {
      const parsed = ContextProfileSchema.safeParse(value);
      if (!parsed.success || parsed.data.id !== key) {
        didMigrate = true;
        continue;
      }
      if (BUILT_IN_PROFILE_ID_SET.has(key) && !parsed.data.isBuiltIn) {
        validProfiles[key] = { ...parsed.data, isBuiltIn: true };
        didMigrate = true;
      } else {
        validProfiles[key] = parsed.data;
      }
    }
  } else {
    didMigrate = true;
  }

  const profiles: Record<string, ContextProfile> = {
    ...builtIns,
    ...validProfiles,
  };
  if (Object.keys(profiles).length !== Object.keys(validProfiles).length) {
    didMigrate = true;
  }

  // Backfill newly added switch keys (e.g., block_entire_site) into stored profiles
  // without clobbering existing user choices.
  if (backfillProfileRules(profiles, builtIns)) {
    didMigrate = true;
  }

  // Ensure activeProfileId and pomodoro.focusProfileId point to existing profiles
  if (
    settings.activeProfileId !== null &&
    !Object.prototype.hasOwnProperty.call(profiles, settings.activeProfileId)
  ) {
    settings = {
      ...settings,
      activeProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
      updatedAt: timestamp,
    };
    didMigrate = true;
  }
  if (
    settings.pomodoro?.focusProfileId !== null &&
    settings.pomodoro?.focusProfileId !== undefined &&
    !Object.prototype.hasOwnProperty.call(
      profiles,
      settings.pomodoro.focusProfileId,
    )
  ) {
    settings = {
      ...settings,
      pomodoro: {
        ...settings.pomodoro,
        focusProfileId: null,
      },
      updatedAt: timestamp,
    };
    didMigrate = true;
  }

  // Schedules (repair any dangling profileId references)
  const schedulesNorm = normalizeRecord(
    raw[STORAGE_KEYS.SCHEDULES],
    SchedulesArraySchema,
    defaults[STORAGE_KEYS.SCHEDULES],
  );
  if (schedulesNorm.usedFallback) didMigrate = true;

  const schedules = schedulesNorm.value.map((schedule) => {
    if (!Object.prototype.hasOwnProperty.call(profiles, schedule.profileId)) {
      didMigrate = true;
      return {
        ...schedule,
        profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
        enabled: false,
      };
    }
    return schedule;
  });

  // Daily Limits (reset stale dates automatically)
  const limitsNorm = normalizeRecord(
    raw[STORAGE_KEYS.LIMITS],
    DailySiteLimitsMapSchema,
    createDefaultDailyLimits(dateKey),
  );
  if (limitsNorm.usedFallback) didMigrate = true;

  const limits: DailySiteLimitsMap = { ...limitsNorm.value };
  for (const platform of PLATFORM_IDS) {
    const entry = limits[platform];
    if (entry.lastResetDate !== dateKey) {
      limits[platform] = {
        ...entry,
        usedSecondsToday: 0,
        lastResetDate: dateKey,
      };
      didMigrate = true;
    }
  }

  // Keywords, Whitelist, Zapped
  const keywordsNorm = normalizeRecord(
    raw[STORAGE_KEYS.KEYWORDS],
    KeywordsArraySchema,
    defaults[STORAGE_KEYS.KEYWORDS],
  );
  if (keywordsNorm.usedFallback) didMigrate = true;

  const whitelistNorm = normalizeRecord(
    raw[STORAGE_KEYS.WHITELIST],
    WhitelistArraySchema,
    defaults[STORAGE_KEYS.WHITELIST],
  );
  if (whitelistNorm.usedFallback) didMigrate = true;

  const zappedNorm = normalizeRecord(
    raw[STORAGE_KEYS.ZAPPED],
    ZappedArraySchema,
    defaults[STORAGE_KEYS.ZAPPED],
  );
  if (zappedNorm.usedFallback) didMigrate = true;

  const blocklistNorm = normalizeRecord(
    raw[STORAGE_KEYS.BLOCKLIST],
    BlocklistArraySchema,
    defaults[STORAGE_KEYS.BLOCKLIST],
  );
  if (blocklistNorm.usedFallback) didMigrate = true;

  const domainExceptionsNorm = normalizeRecord(
    raw[STORAGE_KEYS.DOMAIN_EXCEPTIONS],
    DomainExceptionsArraySchema,
    defaults[STORAGE_KEYS.DOMAIN_EXCEPTIONS],
  );
  if (domainExceptionsNorm.usedFallback) didMigrate = true;

  // Analytics (prune entries older than 84 days)
  const analyticsNorm = normalizeRecord(
    raw[STORAGE_KEYS.ANALYTICS],
    AnalyticsMapSchema,
    defaults[STORAGE_KEYS.ANALYTICS],
  );
  if (analyticsNorm.usedFallback) didMigrate = true;

  const prunedAnalytics = pruneAnalyticsMap(analyticsNorm.value, now);
  if (
    Object.keys(prunedAnalytics).length !==
    Object.keys(analyticsNorm.value).length
  ) {
    didMigrate = true;
  }

  // General Browser-Wide Website Usage (prune entries older than 84 days)
  const webUsageNorm = normalizeRecord(
    raw[STORAGE_KEYS.WEB_USAGE],
    WebUsageMapSchema,
    defaults[STORAGE_KEYS.WEB_USAGE],
  );
  if (webUsageNorm.usedFallback) didMigrate = true;

  const prunedWebUsage = pruneWebUsageMap(webUsageNorm.value, now);
  if (
    Object.keys(prunedWebUsage).length !==
    Object.keys(webUsageNorm.value).length
  ) {
    didMigrate = true;
  }

  // Online Tracker Log (prune entries older than 84 days)
  const trackerLogNorm = normalizeRecord(
    raw[STORAGE_KEYS.TRACKER_LOG],
    TrackerLogMapSchema,
    defaults[STORAGE_KEYS.TRACKER_LOG],
  );
  if (trackerLogNorm.usedFallback) didMigrate = true;

  const prunedTrackerLog = pruneTrackerLogMap(trackerLogNorm.value, now);
  if (
    Object.keys(prunedTrackerLog).length !==
    Object.keys(trackerLogNorm.value).length
  ) {
    didMigrate = true;
  }

  // Blocked Threat Log (prune entries older than 84 days, cap 500)
  const threatLogNorm = normalizeRecord(
    raw[STORAGE_KEYS.THREAT_LOG],
    ThreatLogSchema,
    defaults[STORAGE_KEYS.THREAT_LOG],
  );
  if (threatLogNorm.usedFallback) didMigrate = true;

  const prunedThreatLog = pruneThreatLog(threatLogNorm.value, now);
  if (
    prunedThreatLog.events.length !== threatLogNorm.value.events.length
  ) {
    didMigrate = true;
  }

  // Suspicious Email Alert Log (prune >84 days, cap 500)
  const emailAlertLogNorm = normalizeRecord(
    raw[STORAGE_KEYS.EMAIL_ALERT_LOG],
    EmailAlertLogSchema,
    defaults[STORAGE_KEYS.EMAIL_ALERT_LOG],
  );
  if (emailAlertLogNorm.usedFallback) didMigrate = true;

  const prunedEmailAlertLog = pruneEmailAlertLog(emailAlertLogNorm.value, now);
  if (
    prunedEmailAlertLog.events.length !== emailAlertLogNorm.value.events.length
  ) {
    didMigrate = true;
  }

  // Personal Information Leak Log (prune >84 days, cap 500)
  const piiLeakLogNorm = normalizeRecord(
    raw[STORAGE_KEYS.PII_LEAK_LOG],
    PiiLeakLogSchema,
    defaults[STORAGE_KEYS.PII_LEAK_LOG],
  );
  if (piiLeakLogNorm.usedFallback) didMigrate = true;

  const prunedPiiLeakLog = prunePiiLeakLog(piiLeakLogNorm.value, now);
  if (prunedPiiLeakLog.events.length !== piiLeakLogNorm.value.events.length) {
    didMigrate = true;
  }

  // Tamper Protection Log (prune >84 days, cap 100)
  const tamperLogNorm = normalizeRecord(
    raw[STORAGE_KEYS.TAMPER_LOG],
    TamperLogSchema,
    defaults[STORAGE_KEYS.TAMPER_LOG],
  );
  if (tamperLogNorm.usedFallback) didMigrate = true;

  const prunedTamperLog = pruneTamperLog(tamperLogNorm.value, now);
  if (prunedTamperLog.events.length !== tamperLogNorm.value.events.length) {
    didMigrate = true;
  }

  let migrated: StorageSchemaMap = {
    [STORAGE_KEYS.SETTINGS]: settings,
    [STORAGE_KEYS.PROFILES]: profiles,
    [STORAGE_KEYS.SCHEDULES]: schedules,
    [STORAGE_KEYS.LIMITS]: limits,
    [STORAGE_KEYS.KEYWORDS]: keywordsNorm.value,
    [STORAGE_KEYS.WHITELIST]: whitelistNorm.value,
    [STORAGE_KEYS.ZAPPED]: zappedNorm.value,
    [STORAGE_KEYS.BLOCKLIST]: blocklistNorm.value,
    [STORAGE_KEYS.DOMAIN_EXCEPTIONS]: domainExceptionsNorm.value,
    [STORAGE_KEYS.ANALYTICS]: prunedAnalytics,
    [STORAGE_KEYS.WEB_USAGE]: prunedWebUsage,
    [STORAGE_KEYS.TRACKER_LOG]: prunedTrackerLog,
    [STORAGE_KEYS.THREAT_LOG]: prunedThreatLog,
    [STORAGE_KEYS.EMAIL_ALERT_LOG]: prunedEmailAlertLog,
    [STORAGE_KEYS.PII_LEAK_LOG]: prunedPiiLeakLog,
    [STORAGE_KEYS.TAMPER_LOG]: prunedTamperLog,
  };

  for (const step of MIGRATIONS) {
    if (rawVersion < step.toVersion) {
      migrated = step.migrate(migrated, now);
      didMigrate = true;
    }
  }

  return {
    migrated,
    fromVersion: rawVersion,
    toVersion: CURRENT_SCHEMA_VERSION,
    didMigrate,
  };
}

/**
 * Validates an untrusted JSON import payload strictly through Zod before
 * mutating `browser.storage.local`.
 */
export function validateImportPayload(
  payload: unknown,
): ValidationResult<FocusLayerExportV1> {
  const parsed = FocusLayerExportV1Schema.safeParse(payload);
  if (parsed.success) {
    return { ok: true, data: parsed.data };
  }
  return {
    ok: false,
    issues: formatZodIssues(parsed.error.issues),
  };
}

// ---------------------------------------------------------------------------
// Repository Factory
// ---------------------------------------------------------------------------

export function createStorageStore(
  storageArea: StorageAreaLike = browser.storage.local,
) {
  const exclusive = createSerialQueue();
  async function readValidatedKey<K extends StorageKey>(
    key: K,
    schema: z.ZodType<StorageSchemaMap[K]>,
    fallback: StorageSchemaMap[K],
  ): Promise<StorageSchemaMap[K]> {
    const raw = await storageArea.get(key);
    const parsed = schema.safeParse(raw[key]);
    if (parsed.success) {
      return parsed.data;
    }
    return fallback;
  }

  async function writeKey<K extends StorageKey>(
    key: K,
    value: StorageSchemaMap[K],
  ): Promise<void> {
    await storageArea.set({ [key]: value });
  }

  async function initializeStorage(
    now: Date = new Date(),
  ): Promise<StorageSchemaMap> {
    const raw = await storageArea.get([...ALL_STORAGE_KEYS]);
    const { migrated, didMigrate } = migrateRawStorage(raw, now);

    const hasMissingKey = ALL_STORAGE_KEYS.some(
      (key) => raw[key] === undefined,
    );
    if (didMigrate || hasMissingKey) {
      await storageArea.set({ ...migrated });
    }

    return migrated;
  }

  // --- Settings ---

  async function getSettings(): Promise<GlobalSettings> {
    return readValidatedKey(
      STORAGE_KEYS.SETTINGS,
      GlobalSettingsSchema,
      createDefaultGlobalSettings(),
    );
  }

  async function saveSettings(settings: GlobalSettings): Promise<GlobalSettings> {
    const parsed = GlobalSettingsSchema.parse(settings);
    await writeKey(STORAGE_KEYS.SETTINGS, parsed);
    return parsed;
  }

  async function setMode(mode: AppMode): Promise<GlobalSettings> {
    const settings = await getSettings();
    const updated: GlobalSettings = {
      ...settings,
      activeMode: mode,
      updatedAt: new Date().toISOString(),
    };
    return saveSettings(updated);
  }

  async function setPaused(paused: boolean): Promise<GlobalSettings> {
    const settings = await getSettings();
    const updated: GlobalSettings = {
      ...settings,
      isPaused: paused,
      updatedAt: new Date().toISOString(),
    };
    return saveSettings(updated);
  }

  // --- Profiles ---

  async function getProfiles(): Promise<Record<string, ContextProfile>> {
    return readValidatedKey(
      STORAGE_KEYS.PROFILES,
      ProfilesRecordSchema,
      createBuiltInProfiles(),
    );
  }

  async function getProfile(
    profileId: string,
  ): Promise<ContextProfile | undefined> {
    const profiles = await getProfiles();
    return getOwn(profiles, profileId);
  }

  async function upsertProfile(
    profile: ContextProfile,
  ): Promise<ContextProfile> {
    const parsed = ContextProfileSchema.parse({
      ...profile,
      isBuiltIn: BUILT_IN_PROFILE_ID_SET.has(profile.id)
        ? true
        : profile.isBuiltIn,
      updatedAt: new Date().toISOString(),
    });
    const profiles = await getProfiles();
    profiles[parsed.id] = parsed;
    await writeKey(STORAGE_KEYS.PROFILES, profiles);
    return parsed;
  }

  async function deleteProfile(profileId: string): Promise<ApiResponse<void>> {
    const profiles = await getProfiles();
    const target = getOwn(profiles, profileId);
    if (!target) {
      return {
        ok: false,
        error: 'PROFILE_NOT_FOUND',
        message: `Profile '${profileId}' does not exist.`,
      };
    }
    if (target.isBuiltIn || BUILT_IN_PROFILE_ID_SET.has(profileId)) {
      return {
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: `Built-in profile '${profileId}' cannot be deleted.`,
      };
    }

    delete profiles[profileId];
    await writeKey(STORAGE_KEYS.PROFILES, profiles);

    // Cascade: reassign and disable any schedules referencing the deleted profile
    const schedules = await getSchedules();
    let schedulesChanged = false;
    const updatedSchedules = schedules.map((schedule) => {
      if (schedule.profileId === profileId) {
        schedulesChanged = true;
        return {
          ...schedule,
          profileId: BUILT_IN_PROFILE_IDS.DEFAULT,
          enabled: false,
        };
      }
      return schedule;
    });
    if (schedulesChanged) {
      await writeKey(STORAGE_KEYS.SCHEDULES, updatedSchedules);
    }

    // Cascade: fallback activeProfileId to 'default' and clear pomodoro.focusProfileId
    const settings = await getSettings();
    const needsActiveFallback = settings.activeProfileId === profileId;
    const needsPomodoroClear = settings.pomodoro?.focusProfileId === profileId;
    if (needsActiveFallback || needsPomodoroClear) {
      await saveSettings({
        ...settings,
        ...(needsActiveFallback
          ? {
              activeProfileId: BUILT_IN_PROFILE_IDS.DEFAULT,
              activeMode: 'USER' as const,
            }
          : {}),
        ...(needsPomodoroClear && settings.pomodoro
          ? {
              pomodoro: {
                ...settings.pomodoro,
                focusProfileId: null,
              },
            }
          : {}),
        updatedAt: new Date().toISOString(),
      });
    }

    return { ok: true, data: undefined };
  }

  async function activateProfile(
    profileId: string,
  ): Promise<ApiResponse<GlobalSettings>> {
    const profiles = await getProfiles();
    const target = getOwn(profiles, profileId);
    if (!target) {
      return {
        ok: false,
        error: 'PROFILE_NOT_FOUND',
        message: `Profile '${profileId}' was not found.`,
      };
    }

    const settings = await getSettings();
    const updated = await saveSettings({
      ...settings,
      activeProfileId: target.id,
      activeMode: target.baseMode,
      ...(target.id === BUILT_IN_PROFILE_IDS.USER_MODE
        ? {
            intentionality: {
              ...settings.intentionality,
              enabled: true,
            },
          }
        : {}),
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, data: updated };
  }

  async function updateRule(
    profileId: string,
    platform: PlatformId,
    ruleKey: string,
    enabled: boolean,
  ): Promise<ApiResponse<ContextProfile>> {
    if (!isValidPlatformRuleKey(platform, ruleKey)) {
      return {
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: `Unknown rule key '${ruleKey}' for platform '${platform}'.`,
      };
    }

    const profiles = await getProfiles();
    const profile = getOwn(profiles, profileId);
    if (!profile) {
      return {
        ok: false,
        error: 'PROFILE_NOT_FOUND',
        message: `Profile '${profileId}' was not found.`,
      };
    }

    const updated: ContextProfile = {
      ...profile,
      rules: {
        ...profile.rules,
        [platform]: {
          ...profile.rules[platform],
          [ruleKey]: enabled,
        },
      },
      updatedAt: new Date().toISOString(),
    };

    profiles[profileId] = updated;
    await writeKey(STORAGE_KEYS.PROFILES, profiles);
    return { ok: true, data: updated };
  }

  // --- Schedules ---

  async function getSchedules(): Promise<FocusSchedule[]> {
    return readValidatedKey(STORAGE_KEYS.SCHEDULES, SchedulesArraySchema, []);
  }

  async function upsertSchedule(
    schedule: FocusSchedule,
  ): Promise<FocusSchedule[]> {
    const parsed = FocusScheduleSchema.parse(schedule);
    const [profiles, schedules] = await Promise.all([
      getProfiles(),
      getSchedules(),
    ]);
    if (!getOwn(profiles, parsed.profileId)) {
      throw new Error(`Referenced profile '${parsed.profileId}' does not exist.`);
    }
    const index = schedules.findIndex((item) => item.id === parsed.id);
    if (index >= 0) {
      schedules[index] = parsed;
    } else {
      schedules.push(parsed);
    }
    await writeKey(STORAGE_KEYS.SCHEDULES, schedules);
    return schedules;
  }

  async function deleteSchedule(scheduleId: string): Promise<FocusSchedule[]> {
    const schedules = await getSchedules();
    const next = schedules.filter((item) => item.id !== scheduleId);
    await writeKey(STORAGE_KEYS.SCHEDULES, next);
    return next;
  }

  // --- Daily Site Limits ---

  async function getLimits(now: Date = new Date()): Promise<DailySiteLimitsMap> {
    return readValidatedKey(
      STORAGE_KEYS.LIMITS,
      DailySiteLimitsMapSchema,
      createDefaultDailyLimits(getLocalDateKey(now)),
    );
  }

  async function resetStaleDailyLimits(
    now: Date = new Date(),
  ): Promise<DailySiteLimitsMap> {
    const dateKey = getLocalDateKey(now);
    const limits = await getLimits(now);
    let changed = false;

    const next: DailySiteLimitsMap = { ...limits };
    for (const platform of PLATFORM_IDS) {
      const entry = next[platform];
      if (entry.lastResetDate !== dateKey) {
        next[platform] = {
          ...entry,
          usedSecondsToday: 0,
          lastResetDate: dateKey,
        };
        changed = true;
      }
    }

    if (changed) {
      await writeKey(STORAGE_KEYS.LIMITS, next);
    }
    return next;
  }

  async function updateSiteLimit(
    platform: PlatformId,
    dailyLimitMinutes: number,
    enabled: boolean,
    now: Date = new Date(),
  ): Promise<DailySiteLimit> {
    const validPlatform = PlatformIdSchema.parse(platform);
    const limits = await resetStaleDailyLimits(now);
    const updated: DailySiteLimit = DailySiteLimitSchema.parse({
      ...limits[validPlatform],
      platform: validPlatform,
      dailyLimitMinutes,
      enabled,
    });
    const next: DailySiteLimitsMap = {
      ...limits,
      [validPlatform]: updated,
    };
    await writeKey(STORAGE_KEYS.LIMITS, next);
    return updated;
  }

  async function incrementSiteUsage(
    platform: PlatformId,
    deltaSeconds: number,
    now: Date = new Date(),
  ): Promise<DailySiteLimit> {
    const validPlatform = PlatformIdSchema.parse(platform);
    const safeDelta = Number.isFinite(deltaSeconds)
      ? Math.max(0, Math.floor(deltaSeconds))
      : 0;
    const limits = await resetStaleDailyLimits(now);
    const current = limits[validPlatform];
    const updated: DailySiteLimit = {
      ...current,
      usedSecondsToday: current.usedSecondsToday + safeDelta,
    };
    const next: DailySiteLimitsMap = {
      ...limits,
      [validPlatform]: updated,
    };
    await writeKey(STORAGE_KEYS.LIMITS, next);
    return updated;
  }

  // --- Keywords, Whitelist, Zapped Elements ---

  async function getKeywords(): Promise<KeywordFilter[]> {
    return readValidatedKey(STORAGE_KEYS.KEYWORDS, KeywordsArraySchema, []);
  }

  async function saveKeywords(
    keywords: KeywordFilter[],
  ): Promise<KeywordFilter[]> {
    const parsed = KeywordsArraySchema.parse(keywords);
    await writeKey(STORAGE_KEYS.KEYWORDS, parsed);
    return parsed;
  }

  async function getWhitelist(): Promise<WhitelistEntry[]> {
    return readValidatedKey(STORAGE_KEYS.WHITELIST, WhitelistArraySchema, []);
  }

  async function saveWhitelist(
    entries: WhitelistEntry[],
  ): Promise<WhitelistEntry[]> {
    const parsed = WhitelistArraySchema.parse(entries);
    await writeKey(STORAGE_KEYS.WHITELIST, parsed);
    return parsed;
  }

  async function toggleWhitelistEntry(input: {
    platform: PlatformId;
    identifier: string;
    label: string;
    exemptRules?: string[];
  }): Promise<{ whitelisted: boolean; entries: WhitelistEntry[] }> {
    const current = await getWhitelist();
    const filtered = current.filter(
      (entry) =>
        !(
          entry.platform === input.platform &&
          whitelistIdentifiersMatch(entry.identifier, input.identifier)
        ),
    );

    if (filtered.length !== current.length) {
      const saved = await saveWhitelist(filtered);
      return { whitelisted: false, entries: saved };
    }

    const added: WhitelistEntry = WhitelistEntrySchema.parse({
      id: crypto.randomUUID(),
      platform: input.platform,
      identifier: input.identifier.trim(),
      label: input.label.trim() || input.identifier.trim(),
      exemptRules:
        input.exemptRules && input.exemptRules.length > 0
          ? input.exemptRules
          : ['*'],
      createdAt: new Date().toISOString(),
    });
    const saved = await saveWhitelist([...current, added]);
    return { whitelisted: true, entries: saved };
  }

  async function getZappedElements(): Promise<ZappedElement[]> {
    return readValidatedKey(STORAGE_KEYS.ZAPPED, ZappedArraySchema, []);
  }

  async function getBlocklist(): Promise<CustomBlockEntry[]> {
    return readValidatedKey(STORAGE_KEYS.BLOCKLIST, BlocklistArraySchema, []);
  }

  async function saveBlocklist(
    entries: CustomBlockEntry[],
  ): Promise<CustomBlockEntry[]> {
    const parsed = BlocklistArraySchema.parse(entries);
    await writeKey(STORAGE_KEYS.BLOCKLIST, parsed);
    return parsed;
  }

  async function getDomainExceptions(): Promise<DomainExceptionEntry[]> {
    return readValidatedKey(
      STORAGE_KEYS.DOMAIN_EXCEPTIONS,
      DomainExceptionsArraySchema,
      [],
    );
  }

  async function saveDomainExceptions(
    entries: DomainExceptionEntry[],
  ): Promise<DomainExceptionEntry[]> {
    const parsed = DomainExceptionsArraySchema.parse(entries);
    await writeKey(STORAGE_KEYS.DOMAIN_EXCEPTIONS, parsed);
    return parsed;
  }

  async function saveZappedElements(
    entries: ZappedElement[],
  ): Promise<ZappedElement[]> {
    const parsed = ZappedArraySchema.parse(entries);
    await writeKey(STORAGE_KEYS.ZAPPED, parsed);
    return parsed;
  }

  async function addZappedElement(input: {
    platform: ZappedPlatform;
    hostname: string;
    cssSelector: string;
    label: string;
  }): Promise<ZappedElement> {
    const entry: ZappedElement = ZappedElementSchema.parse({
      id: crypto.randomUUID(),
      platform: input.platform,
      hostname: input.hostname,
      cssSelector: input.cssSelector,
      label: input.label,
      enabled: true,
      createdAt: new Date().toISOString(),
    });
    const list = await getZappedElements();
    list.push(entry);
    await writeKey(STORAGE_KEYS.ZAPPED, list);
    return entry;
  }

  // --- Analytics (12-week / 84-day rolling window) ---

  async function getAnalytics(): Promise<AnalyticsMap> {
    return readValidatedKey(STORAGE_KEYS.ANALYTICS, AnalyticsMapSchema, {});
  }

  async function recordAnalyticsBatch(
    events: readonly AnalyticsBatchEvent[],
    now: Date = new Date(),
    weights?: Partial<Record<ContentType, number>>,
  ): Promise<AnalyticsMap> {
    const parsedEvents = z.array(AnalyticsBatchEventSchema).parse(events);
    const dateKey = getLocalDateKey(now);
    const rawCurrent = await getAnalytics();
    const current = pruneAnalyticsMap(rawCurrent, now);
    let changed =
      Object.keys(current).length !== Object.keys(rawCurrent).length;

    for (const event of parsedEvents) {
      if (event.count <= 0) continue;
      changed = true;

      const id = `${dateKey}:${event.platform}:${event.contentType}`;
      const existing: AnalyticsDailyRollup = current[id] ?? {
        id,
        dateKey,
        platform: event.platform,
        contentType: event.contentType,
        hiddenCount: 0,
        redirectsBlocked: 0,
        estimatedSecondsSaved: 0,
      };

      const isRedirect = event.isRedirect === true || event.contentType === 'redirect';
      const configuredWeight = weights?.[event.contentType];
      const secondsPerItem =
        typeof configuredWeight === 'number' && Number.isFinite(configuredWeight)
          ? Math.max(0, configuredWeight)
          : DEFAULT_TIME_SAVED_WEIGHTS[event.contentType];

      current[id] = {
        ...existing,
        hiddenCount: existing.hiddenCount + (isRedirect ? 0 : event.count),
        redirectsBlocked:
          existing.redirectsBlocked + (isRedirect ? event.count : 0),
        estimatedSecondsSaved:
          existing.estimatedSecondsSaved +
          Math.round(event.count * secondsPerItem),
      };
    }

    if (changed) {
      await writeKey(STORAGE_KEYS.ANALYTICS, current);
    }
    return current;
  }

  async function pruneExpiredAnalytics(
    now: Date = new Date(),
  ): Promise<AnalyticsMap> {
    const current = await getAnalytics();
    const pruned = pruneAnalyticsMap(current, now);
    if (Object.keys(pruned).length !== Object.keys(current).length) {
      await writeKey(STORAGE_KEYS.ANALYTICS, pruned);
    }
    return pruned;
  }

  // --- General Browser-Wide Website Usage (12-week / 84-day rolling window) ---

  async function getWebUsage(): Promise<WebUsageMap> {
    return readValidatedKey(STORAGE_KEYS.WEB_USAGE, WebUsageMapSchema, {});
  }

  async function recordDomainUsage(
    domain: string,
    deltaSeconds: number,
    incrementVisit: boolean = false,
    now: Date = new Date(),
  ): Promise<DomainUsageDailyEntry | null> {
    const cleanDomain = domain.trim().toLowerCase().replace(/\.+$/, '');
    if (
      !cleanDomain ||
      cleanDomain === '__proto__' ||
      cleanDomain === 'constructor' ||
      cleanDomain === 'prototype'
    ) {
      return null;
    }

    const safeDelta = Number.isFinite(deltaSeconds)
      ? Math.max(0, Math.floor(deltaSeconds))
      : 0;
    const visitDelta = incrementVisit ? 1 : 0;
    if (safeDelta === 0 && visitDelta === 0) return null;

    const dateKey = getLocalDateKey(now);
    const id = `${dateKey}:${cleanDomain}`;
    const rawCurrent = await getWebUsage();
    const current = pruneWebUsageMap(rawCurrent, now);
    const existing = getOwn(current, id);

    const updated: DomainUsageDailyEntry = {
      id,
      dateKey,
      domain: cleanDomain,
      seconds: (existing?.seconds ?? 0) + safeDelta,
      visits: (existing?.visits ?? 0) + visitDelta,
    };
    current[id] = updated;
    await writeKey(STORAGE_KEYS.WEB_USAGE, current);
    return updated;
  }

  async function pruneExpiredWebUsage(
    now: Date = new Date(),
  ): Promise<WebUsageMap> {
    const current = await getWebUsage();
    const pruned = pruneWebUsageMap(current, now);
    if (Object.keys(pruned).length !== Object.keys(current).length) {
      await writeKey(STORAGE_KEYS.WEB_USAGE, pruned);
    }
    return pruned;
  }

  // --- Online Tracker Log (12-week / 84-day rolling window) ---

  async function getTrackerLog(): Promise<TrackerLogMap> {
    return readValidatedKey(STORAGE_KEYS.TRACKER_LOG, TrackerLogMapSchema, {});
  }

  async function recordTrackerEventsBatch(
    events: ReadonlyArray<{
      siteDomain: string;
      totalDetections: number;
      blockedDetections: number;
      trackingParamsDetected: number;
      byCategory: TrackerCategoryCounts;
      trackerDomains: readonly string[];
    }>,
    now: Date = new Date(),
  ): Promise<TrackerLogMap> {
    if (events.length === 0) return getTrackerLog();
    const dateKey = getLocalDateKey(now);
    const rawCurrent = await getTrackerLog();
    const current = pruneTrackerLogMap(rawCurrent, now);
    let changed =
      Object.keys(current).length !== Object.keys(rawCurrent).length;

    for (const evt of events) {
      const cleanSite = evt.siteDomain.trim().toLowerCase().replace(/\.+$/, '');
      if (
        !cleanSite ||
        cleanSite === '__proto__' ||
        cleanSite === 'constructor' ||
        cleanSite === 'prototype'
      ) {
        continue;
      }
      if (evt.totalDetections <= 0 && evt.trackingParamsDetected <= 0) {
        continue;
      }
      changed = true;
      const id = `${dateKey}:${cleanSite}`;
      const existing: TrackerSiteDailyEntry = getOwn(current, id) ?? {
        id,
        dateKey,
        siteDomain: cleanSite,
        totalDetections: 0,
        blockedDetections: 0,
        trackingParamsDetected: 0,
        byCategory: {
          advertising: 0,
          analytics: 0,
          social: 0,
          session_replay: 0,
          fingerprinting: 0,
        },
        trackerDomains: [],
      };
      const mergedDomains = new Set(existing.trackerDomains);
      for (const td of evt.trackerDomains) {
        if (mergedDomains.size >= 50) break;
        if (td) mergedDomains.add(td);
      }

      current[id] = {
        ...existing,
        totalDetections: existing.totalDetections + Math.max(0, evt.totalDetections),
        blockedDetections:
          existing.blockedDetections + Math.max(0, evt.blockedDetections),
        trackingParamsDetected:
          existing.trackingParamsDetected +
          Math.max(0, evt.trackingParamsDetected),
        byCategory: {
          advertising:
            existing.byCategory.advertising +
            Math.max(0, evt.byCategory.advertising),
          analytics:
            existing.byCategory.analytics +
            Math.max(0, evt.byCategory.analytics),
          social:
            existing.byCategory.social + Math.max(0, evt.byCategory.social),
          session_replay:
            existing.byCategory.session_replay +
            Math.max(0, evt.byCategory.session_replay),
          fingerprinting:
            existing.byCategory.fingerprinting +
            Math.max(0, evt.byCategory.fingerprinting),
        },
        trackerDomains: [...mergedDomains],
      };
    }

    if (changed) {
      await writeKey(STORAGE_KEYS.TRACKER_LOG, current);
    }
    return current;
  }

  async function pruneExpiredTrackerLog(
    now: Date = new Date(),
  ): Promise<TrackerLogMap> {
    const current = await getTrackerLog();
    const pruned = pruneTrackerLogMap(current, now);
    if (Object.keys(pruned).length !== Object.keys(current).length) {
      await writeKey(STORAGE_KEYS.TRACKER_LOG, pruned);
    }
    return pruned;
  }

  // --- Blocked Threat Log (12-week / 84-day rolling window, newest-first, max 500) ---

  async function getThreatLog(): Promise<ThreatLog> {
    return readValidatedKey(
      STORAGE_KEYS.THREAT_LOG,
      ThreatLogSchema,
      createDefaultThreatLog(),
    );
  }

  async function recordThreatEventsBatch(
    events: readonly ThreatEvent[],
    now: Date = new Date(),
  ): Promise<ThreatLog> {
    if (events.length === 0) return getThreatLog();
    const current = await getThreatLog();
    const combined = [...events].reverse().concat(current.events);
    const seen = new Set<string>();
    const deduped: ThreatEvent[] = [];
    for (const evt of combined) {
      if (seen.has(evt.id)) continue;
      seen.add(evt.id);
      deduped.push(evt);
    }
    const next = pruneThreatLog(
      {
        events: deduped,
        lastAcknowledgedAt: current.lastAcknowledgedAt,
      },
      now,
    );
    await writeKey(STORAGE_KEYS.THREAT_LOG, next);
    return next;
  }

  async function acknowledgeThreatAlerts(
    now: Date = new Date(),
  ): Promise<ThreatLog> {
    const current = await getThreatLog();
    const next: ThreatLog = {
      ...current,
      lastAcknowledgedAt: now.toISOString(),
    };
    await writeKey(STORAGE_KEYS.THREAT_LOG, next);
    return next;
  }

  async function pruneExpiredThreatLog(
    now: Date = new Date(),
  ): Promise<ThreatLog> {
    const current = await getThreatLog();
    const pruned = pruneThreatLog(current, now);
    if (pruned.events.length !== current.events.length) {
      await writeKey(STORAGE_KEYS.THREAT_LOG, pruned);
    }
    return pruned;
  }

  // --- Suspicious Email Alert Log (84-day rolling window, newest-first, max 500) ---

  async function getEmailAlertLog(): Promise<EmailAlertLog> {
    return readValidatedKey(
      STORAGE_KEYS.EMAIL_ALERT_LOG,
      EmailAlertLogSchema,
      createDefaultEmailAlertLog(),
    );
  }

  async function recordEmailAlert(
    event: EmailAlertEvent,
    now: Date = new Date(),
  ): Promise<{ log: EmailAlertLog; recorded: boolean }> {
    const current = await getEmailAlertLog();
    const alreadyExists = current.events.some(
      (existing) =>
        existing.fingerprint === event.fingerprint &&
        existing.dateKey === event.dateKey,
    );
    if (alreadyExists) {
      return { log: current, recorded: false };
    }
    const next = pruneEmailAlertLog(
      {
        events: [event, ...current.events],
        lastAcknowledgedAt: current.lastAcknowledgedAt,
      },
      now,
    );
    await writeKey(STORAGE_KEYS.EMAIL_ALERT_LOG, next);
    return { log: next, recorded: true };
  }

  async function acknowledgeEmailAlerts(
    now: Date = new Date(),
  ): Promise<EmailAlertLog> {
    const current = await getEmailAlertLog();
    const next: EmailAlertLog = {
      ...current,
      lastAcknowledgedAt: now.toISOString(),
    };
    await writeKey(STORAGE_KEYS.EMAIL_ALERT_LOG, next);
    return next;
  }

  async function pruneExpiredEmailAlertLog(
    now: Date = new Date(),
  ): Promise<EmailAlertLog> {
    const current = await getEmailAlertLog();
    const pruned = pruneEmailAlertLog(current, now);
    if (pruned.events.length !== current.events.length) {
      await writeKey(STORAGE_KEYS.EMAIL_ALERT_LOG, pruned);
    }
    return pruned;
  }

  // --- Personal Information Leak Log (84-day rolling window, newest-first, max 500) ---

  async function getPiiLeakLog(): Promise<PiiLeakLog> {
    return readValidatedKey(
      STORAGE_KEYS.PII_LEAK_LOG,
      PiiLeakLogSchema,
      createDefaultPiiLeakLog(),
    );
  }

  async function recordPiiLeak(
    event: PiiLeakEvent,
    now: Date = new Date(),
  ): Promise<{ log: PiiLeakLog; recorded: boolean }> {
    const current = await getPiiLeakLog();
    const alreadyExists = current.events.some(
      (existing) =>
        existing.fingerprint === event.fingerprint &&
        existing.dateKey === event.dateKey,
    );
    if (alreadyExists) {
      return { log: current, recorded: false };
    }
    const next = prunePiiLeakLog(
      {
        events: [event, ...current.events],
        lastAcknowledgedAt: current.lastAcknowledgedAt,
      },
      now,
    );
    await writeKey(STORAGE_KEYS.PII_LEAK_LOG, next);
    return { log: next, recorded: true };
  }

  async function acknowledgePiiAlerts(
    now: Date = new Date(),
  ): Promise<PiiLeakLog> {
    const current = await getPiiLeakLog();
    const next: PiiLeakLog = {
      ...current,
      lastAcknowledgedAt: now.toISOString(),
    };
    await writeKey(STORAGE_KEYS.PII_LEAK_LOG, next);
    return next;
  }

  async function pruneExpiredPiiLeakLog(
    now: Date = new Date(),
  ): Promise<PiiLeakLog> {
    const current = await getPiiLeakLog();
    const pruned = prunePiiLeakLog(current, now);
    if (pruned.events.length !== current.events.length) {
      await writeKey(STORAGE_KEYS.PII_LEAK_LOG, pruned);
    }
    return pruned;
  }

  // --- Tamper Protection Log (84-day rolling window, newest-first, max 100) ---

  async function getTamperLog(): Promise<TamperLog> {
    return readValidatedKey(
      STORAGE_KEYS.TAMPER_LOG,
      TamperLogSchema,
      createDefaultTamperLog(),
    );
  }

  async function recordTamperAttempt(
    event: TamperAttemptEvent,
    now: Date = new Date(),
  ): Promise<TamperLog> {
    const current = await getTamperLog();
    const next = pruneTamperLog({ events: [event, ...current.events] }, now);
    await writeKey(STORAGE_KEYS.TAMPER_LOG, next);
    return next;
  }

  async function pruneExpiredTamperLog(
    now: Date = new Date(),
  ): Promise<TamperLog> {
    const current = await getTamperLog();
    const pruned = pruneTamperLog(current, now);
    if (pruned.events.length !== current.events.length) {
      await writeKey(STORAGE_KEYS.TAMPER_LOG, pruned);
    }
    return pruned;
  }

  // --- Effective State Resolver ---

  async function getEffectiveState(options?: {
    now?: Date;
  }): Promise<EffectiveState> {
    const now = options?.now ?? new Date();
    const [
      settings,
      profiles,
      schedules,
      keywords,
      whitelist,
      zapped,
      blocklist,
      domainExceptions,
      limits,
    ] = await Promise.all([
      getSettings(),
      getProfiles(),
      getSchedules(),
      getKeywords(),
      getWhitelist(),
      getZappedElements(),
      getBlocklist(),
      getDomainExceptions(),
      resetStaleDailyLimits(now),
    ]);

    const matchingSchedule = schedules.find(
      (schedule) =>
        isScheduleActiveAt(schedule, now) &&
        Object.prototype.hasOwnProperty.call(profiles, schedule.profileId),
    );

    const fallbackProfile =
      getOwn(profiles, BUILT_IN_PROFILE_IDS.DEFAULT) ??
      createBuiltInProfiles(now.toISOString())[BUILT_IN_PROFILE_IDS.DEFAULT]!;

    const baseProfileId =
      matchingSchedule?.profileId ??
      settings.activeProfileId ??
      BUILT_IN_PROFILE_IDS.DEFAULT;

    const effectiveProfile = getOwn(profiles, baseProfileId) ?? fallbackProfile;

    const siteAccessConfig =
      settings.siteAccess ?? createDefaultSiteAccessConfig();
    const pomodoroConfig = settings.pomodoro ?? createDefaultPomodoroConfig();
    const nowMs = now.getTime();
    const todayKey = getLocalDateKey(now);

    const rawBg = await storageArea.get([
      BG_SITE_UNLOCKS_KEY,
      BG_POMODORO_STATE_KEY,
    ]);
    const parsedTempUnlocks = z
      .array(TempSiteUnlockSchema)
      .safeParse(rawBg[BG_SITE_UNLOCKS_KEY]);
    const tempSiteUnlocks = parsedTempUnlocks.success
      ? parsedTempUnlocks.data.filter((u) => u.expiresAt > nowMs)
      : [];

    const parsedPomodoro = PomodoroRuntimeStateSchema.safeParse(
      rawBg[BG_POMODORO_STATE_KEY],
    );
    const rawPomodoro = parsedPomodoro.success
      ? parsedPomodoro.data
      : createDefaultPomodoroRuntimeState(pomodoroConfig.workMinutes, todayKey);
    const rolledPomodoro =
      rawPomodoro.lastResetDate !== todayKey
        ? {
            ...rawPomodoro,
            totalFocusSecondsToday: 0,
            lastResetDate: todayKey,
          }
        : rawPomodoro;
    const pomodoro =
      rolledPomodoro.status === 'RUNNING' && rolledPomodoro.endsAt !== null
        ? {
            ...rolledPomodoro,
            remainingSeconds: Math.max(
              0,
              Math.ceil((rolledPomodoro.endsAt - nowMs) / 1000),
            ),
          }
        : rolledPomodoro;

    const pomodoroWorkRunning =
      pomodoro.status === 'RUNNING' &&
      pomodoro.phase === 'WORK' &&
      (pomodoro.endsAt === null || pomodoro.endsAt > nowMs);
    const pomodoroBreakRunning =
      pomodoro.status === 'RUNNING' &&
      (pomodoro.phase === 'SHORT_BREAK' || pomodoro.phase === 'LONG_BREAK') &&
      (pomodoro.endsAt === null || pomodoro.endsAt > nowMs);

    const pomodoroProfileId =
      !matchingSchedule &&
      pomodoroWorkRunning &&
      pomodoroConfig.focusProfileId &&
      Object.prototype.hasOwnProperty.call(
        profiles,
        pomodoroConfig.focusProfileId,
      )
        ? pomodoroConfig.focusProfileId
        : null;

    const effectiveBaseProfileId = pomodoroProfileId ?? baseProfileId;
    const resolvedEffectiveProfile =
      getOwn(profiles, effectiveBaseProfileId) ?? effectiveProfile;
    const effectivePaused =
      settings.isPaused === true ||
      (pomodoroBreakRunning && pomodoroConfig.pauseBlockingOnBreak);

    return {
      activeMode: matchingSchedule || pomodoroProfileId
        ? resolvedEffectiveProfile.baseMode
        : settings.activeMode,
      activeProfileId: settings.activeProfileId,
      effectiveProfileId: resolvedEffectiveProfile.id,
      activeScheduleName: matchingSchedule?.name ?? null,
      activeScheduleBlockedDomains: matchingSchedule?.blockedDomains ?? [],
      activeScheduleWhitelistOnly:
        matchingSchedule?.enableWhitelistOnly === true ||
        (pomodoroWorkRunning && pomodoroConfig.strictBlockDuringFocus),
      isPaused: effectivePaused,
      visualModifiers: resolvedEffectiveProfile.visualModifiers,
      defaultRedirects: resolvedEffectiveProfile.defaultRedirects,
      rules: resolvedEffectiveProfile.rules,
      keywords,
      whitelist,
      zapped,
      blocklist,
      domainExceptions,
      limits,
      intentionality:
        (matchingSchedule || pomodoroProfileId) &&
        resolvedEffectiveProfile.id === BUILT_IN_PROFILE_IDS.USER_MODE
          ? { ...settings.intentionality, enabled: true }
          : settings.intentionality,
      blockedPageAppearance:
        settings.blockedPageAppearance ?? createDefaultBlockedPageAppearance(),
      siteAccess: {
        enabled: siteAccessConfig.enabled,
        hasPassword: Boolean(
          siteAccessConfig.passwordHash ||
            (siteAccessConfig.useFrictionPinFallback &&
              settings.frictionLock.pinHash),
        ),
        defaultUnlockMinutes: siteAccessConfig.defaultUnlockMinutes,
        allowedDurations: siteAccessConfig.allowedDurations,
      },
      whitelistOnlyMode:
        settings.whitelistOnlyMode ?? createDefaultWhitelistOnlyModeConfig(),
      adultContent: settings.adultContent
        ? {
            ...settings.adultContent,
            blockIncognito: settings.adultContent.blockIncognito ?? false,
            scanPageContent: settings.adultContent.scanPageContent ?? true,
          }
        : createDefaultAdultContentConfig(),
      trackingMonitor:
        settings.trackingMonitor ?? createDefaultTrackingMonitorConfig(),
      threatProtection:
        settings.threatProtection ?? createDefaultThreatProtectionConfig(),
      emailMonitor: settings.emailMonitor ?? createDefaultEmailMonitorConfig(),
      piiMonitor: settings.piiMonitor ?? createDefaultPiiMonitorConfig(),
      incognitoBlocking:
        settings.incognitoBlocking ?? createDefaultIncognitoBlockingConfig(),
      tamperProtection:
        settings.tamperProtection ?? createDefaultTamperProtectionConfig(),
      syncConfig: settings.syncConfig ?? createDefaultSyncConfig(),
      pomodoroConfig,
      pomodoro,
      trackBrowserWideUsage: settings.trackBrowserWideUsage !== false,
      tempSiteUnlocks,
      isFrictionLocked: isFrictionCurrentlyLocked(settings, nowMs),
      unlockedUntil: settings.frictionLock.unlockedUntil,
    };
  }

  // --- JSON Export / Import ---

  async function exportConfig(options?: {
    includeAnalytics?: boolean;
    now?: Date;
  }): Promise<FocusLayerExportV1> {
    const now = options?.now ?? new Date();
    const [
      settings,
      profiles,
      schedules,
      limits,
      keywords,
      whitelist,
      zapped,
      blocklist,
      domainExceptions,
    ] = await Promise.all([
      getSettings(),
      getProfiles(),
      getSchedules(),
      getLimits(now),
      getKeywords(),
      getWhitelist(),
      getZappedElements(),
      getBlocklist(),
      getDomainExceptions(),
    ]);

    const { frictionLock, ...settingsWithoutLock } = settings;

    const exportedLimits: FocusLayerExportV1['data']['limits'] = {
      youtube: {
        platform: 'youtube',
        dailyLimitMinutes: limits.youtube.dailyLimitMinutes,
        enabled: limits.youtube.enabled,
      },
      facebook: {
        platform: 'facebook',
        dailyLimitMinutes: limits.facebook.dailyLimitMinutes,
        enabled: limits.facebook.enabled,
      },
      instagram: {
        platform: 'instagram',
        dailyLimitMinutes: limits.instagram.dailyLimitMinutes,
        enabled: limits.instagram.enabled,
      },
      x: {
        platform: 'x',
        dailyLimitMinutes: limits.x.dailyLimitMinutes,
        enabled: limits.x.enabled,
      },
      reddit: {
        platform: 'reddit',
        dailyLimitMinutes: limits.reddit.dailyLimitMinutes,
        enabled: limits.reddit.enabled,
      },
      linkedin: {
        platform: 'linkedin',
        dailyLimitMinutes: limits.linkedin.dailyLimitMinutes,
        enabled: limits.linkedin.enabled,
      },
      tiktok: {
        platform: 'tiktok',
        dailyLimitMinutes: limits.tiktok.dailyLimitMinutes,
        enabled: limits.tiktok.enabled,
      },
    };

    const envelope: FocusLayerExportV1 = {
      app: 'FocusLayer',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportedAt: now.toISOString(),
      data: {
        settings: {
          ...settingsWithoutLock,
          schemaVersion: CURRENT_SCHEMA_VERSION,
          isPaused: settingsWithoutLock.isPaused === true,
          frictionLock: {
            cooldownSeconds: frictionLock.cooldownSeconds,
            phraseLockEnabled: frictionLock.phraseLockEnabled,
          },
          blockedPageAppearance:
            settingsWithoutLock.blockedPageAppearance ??
            createDefaultBlockedPageAppearance(),
          siteAccess: {
            enabled: (settingsWithoutLock.siteAccess ?? createDefaultSiteAccessConfig()).enabled,
            useFrictionPinFallback: (settingsWithoutLock.siteAccess ?? createDefaultSiteAccessConfig()).useFrictionPinFallback,
            defaultUnlockMinutes: (settingsWithoutLock.siteAccess ?? createDefaultSiteAccessConfig()).defaultUnlockMinutes,
            allowedDurations: (settingsWithoutLock.siteAccess ?? createDefaultSiteAccessConfig()).allowedDurations,
          },
          whitelistOnlyMode:
            settingsWithoutLock.whitelistOnlyMode ??
            createDefaultWhitelistOnlyModeConfig(),
          adultContent: settingsWithoutLock.adultContent
            ? {
                ...settingsWithoutLock.adultContent,
                blockIncognito:
                  settingsWithoutLock.adultContent.blockIncognito ?? false,
                scanPageContent:
                  settingsWithoutLock.adultContent.scanPageContent ?? true,
              }
            : createDefaultAdultContentConfig(),
          trackingMonitor:
            settingsWithoutLock.trackingMonitor ??
            createDefaultTrackingMonitorConfig(),
          threatProtection:
            settingsWithoutLock.threatProtection ??
            createDefaultThreatProtectionConfig(),
          emailMonitor:
            settingsWithoutLock.emailMonitor ??
            createDefaultEmailMonitorConfig(),
          piiMonitor: {
            ...(settingsWithoutLock.piiMonitor ?? createDefaultPiiMonitorConfig()),
            monitoredIdentities: [],
          },
          incognitoBlocking:
            settingsWithoutLock.incognitoBlocking ??
            createDefaultIncognitoBlockingConfig(),
          tamperProtection:
            settingsWithoutLock.tamperProtection ??
            createDefaultTamperProtectionConfig(),
          syncConfig: settingsWithoutLock.syncConfig ?? createDefaultSyncConfig(),
          pomodoro:
            settingsWithoutLock.pomodoro ?? createDefaultPomodoroConfig(),
          trackBrowserWideUsage:
            settingsWithoutLock.trackBrowserWideUsage !== false,
        },
        profiles,
        schedules,
        limits: exportedLimits,
        keywords,
        whitelist,
        zapped,
        blocklist,
        domainExceptions,
        ...(options?.includeAnalytics
          ? {
              analytics: await getAnalytics(),
              webUsage: await getWebUsage(),
              trackerLog: await getTrackerLog(),
              threatLog: await getThreatLog(),
              emailAlertLog: await getEmailAlertLog(),
              piiLeakLog: await getPiiLeakLog(),
              tamperLog: await getTamperLog(),
            }
          : {}),
      },
    };

    return FocusLayerExportV1Schema.parse(envelope);
  }

  async function importConfig(
    payload: unknown,
    now: Date = new Date(),
  ): Promise<ImportConfigResult> {
    const validation = validateImportPayload(payload);
    if (!validation.ok) {
      return {
        ok: false,
        error: 'INVALID_PAYLOAD',
        message: 'Import payload failed schema validation.',
        issues: validation.issues,
      };
    }

    const importedAt = now.toISOString();
    const dateKey = getLocalDateKey(now);
    const { data } = validation.data;

    try {
      const builtIns = createBuiltInProfiles(importedAt);
      const nextProfiles: Record<string, ContextProfile> = {
        ...builtIns,
        ...data.profiles,
      };
      for (const builtInId of BUILT_IN_PROFILE_ID_SET) {
        const profile = getOwn(nextProfiles, builtInId);
        if (profile && !profile.isBuiltIn) {
          nextProfiles[builtInId] = { ...profile, isBuiltIn: true };
        }
      }
      backfillProfileRules(nextProfiles, builtIns);

      const rawImportedPomodoro =
        data.settings.pomodoro ?? createDefaultPomodoroConfig();
      const sanitizedPomodoro =
        rawImportedPomodoro.focusProfileId !== null &&
        !Object.prototype.hasOwnProperty.call(
          nextProfiles,
          rawImportedPomodoro.focusProfileId,
        )
          ? { ...rawImportedPomodoro, focusProfileId: null }
          : rawImportedPomodoro;

      // Preserve existing local PIN hash; never carry over temporary unlock timestamps
      const existingSettings = await getSettings();
      const nextSettings: GlobalSettings = {
        ...data.settings,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        isPaused: data.settings.isPaused === true,
        frictionLock: {
          pinHash: existingSettings.frictionLock.pinHash,
          cooldownSeconds: data.settings.frictionLock.cooldownSeconds,
          phraseLockEnabled: data.settings.frictionLock.phraseLockEnabled,
          unlockedUntil: null,
        },
        blockedPageAppearance:
          data.settings.blockedPageAppearance ??
          createDefaultBlockedPageAppearance(),
        siteAccess: data.settings.siteAccess
          ? {
              ...data.settings.siteAccess,
              passwordHash: existingSettings.siteAccess?.passwordHash ?? null,
            }
          : (existingSettings.siteAccess ?? createDefaultSiteAccessConfig()),
        whitelistOnlyMode:
          data.settings.whitelistOnlyMode ??
          createDefaultWhitelistOnlyModeConfig(),
        adultContent: data.settings.adultContent
          ? {
              ...data.settings.adultContent,
              blockIncognito: data.settings.adultContent.blockIncognito ?? false,
              scanPageContent: data.settings.adultContent.scanPageContent ?? true,
            }
          : createDefaultAdultContentConfig(),
        trackingMonitor:
          data.settings.trackingMonitor ?? createDefaultTrackingMonitorConfig(),
        threatProtection:
          data.settings.threatProtection ??
          createDefaultThreatProtectionConfig(),
        emailMonitor:
          data.settings.emailMonitor ?? createDefaultEmailMonitorConfig(),
        piiMonitor: data.settings.piiMonitor
          ? {
              ...data.settings.piiMonitor,
              monitoredIdentities:
                data.settings.piiMonitor.monitoredIdentities.length > 0
                  ? data.settings.piiMonitor.monitoredIdentities
                  : (existingSettings.piiMonitor?.monitoredIdentities ?? []),
            }
          : (existingSettings.piiMonitor ?? createDefaultPiiMonitorConfig()),
        incognitoBlocking:
          data.settings.incognitoBlocking ??
          createDefaultIncognitoBlockingConfig(),
        tamperProtection:
          data.settings.tamperProtection ??
          createDefaultTamperProtectionConfig(),
        syncConfig: existingSettings.syncConfig ?? createDefaultSyncConfig(),
        pomodoro: sanitizedPomodoro,
        trackBrowserWideUsage: data.settings.trackBrowserWideUsage !== false,
        updatedAt: importedAt,
      };

      const nextLimits = createDefaultDailyLimits(dateKey);
      for (const platform of PLATFORM_IDS) {
        const entry = data.limits[platform];
        nextLimits[platform] = {
          platform,
          dailyLimitMinutes: entry.dailyLimitMinutes,
          enabled: entry.enabled,
          usedSecondsToday: 0,
          lastResetDate: dateKey,
        };
      }

      const updates: Record<string, unknown> = {
        [STORAGE_KEYS.SETTINGS]: nextSettings,
        [STORAGE_KEYS.PROFILES]: nextProfiles,
        [STORAGE_KEYS.SCHEDULES]: data.schedules,
        [STORAGE_KEYS.LIMITS]: nextLimits,
        [STORAGE_KEYS.KEYWORDS]: data.keywords,
        [STORAGE_KEYS.WHITELIST]: data.whitelist,
        [STORAGE_KEYS.ZAPPED]: data.zapped,
        [STORAGE_KEYS.BLOCKLIST]: data.blocklist ?? [],
        [STORAGE_KEYS.DOMAIN_EXCEPTIONS]: data.domainExceptions ?? [],
      };

      if (data.analytics !== undefined) {
        updates[STORAGE_KEYS.ANALYTICS] = pruneAnalyticsMap(
          data.analytics,
          now,
        );
      }

      if (data.webUsage !== undefined) {
        updates[STORAGE_KEYS.WEB_USAGE] = pruneWebUsageMap(
          data.webUsage,
          now,
        );
      }

      if (data.trackerLog !== undefined) {
        updates[STORAGE_KEYS.TRACKER_LOG] = pruneTrackerLogMap(
          data.trackerLog,
          now,
        );
      }

      if (data.threatLog !== undefined) {
        updates[STORAGE_KEYS.THREAT_LOG] = pruneThreatLog(data.threatLog, now);
      }

      if (data.emailAlertLog !== undefined) {
        updates[STORAGE_KEYS.EMAIL_ALERT_LOG] = pruneEmailAlertLog(
          data.emailAlertLog,
          now,
        );
      }

      if (data.piiLeakLog !== undefined) {
        updates[STORAGE_KEYS.PII_LEAK_LOG] = prunePiiLeakLog(
          data.piiLeakLog,
          now,
        );
      }

      if (data.tamperLog !== undefined) {
        updates[STORAGE_KEYS.TAMPER_LOG] = pruneTamperLog(
          data.tamperLog,
          now,
        );
      }

      await storageArea.set(updates);
      return { ok: true, data: { importedAt } };
    } catch (err) {
      return {
        ok: false,
        error: 'STORAGE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    initializeStorage,
    getSettings,
    saveSettings,
    setMode,
    setPaused: exclusive(setPaused),
    getProfiles,
    getProfile,
    upsertProfile,
    deleteProfile,
    activateProfile,
    updateRule,
    getSchedules,
    upsertSchedule,
    deleteSchedule,
    getLimits,
    resetStaleDailyLimits: exclusive(resetStaleDailyLimits),
    updateSiteLimit: exclusive(updateSiteLimit),
    incrementSiteUsage: exclusive(incrementSiteUsage),
    getKeywords,
    saveKeywords,
    getWhitelist,
    saveWhitelist,
    toggleWhitelistEntry: exclusive(toggleWhitelistEntry),
    getZappedElements,
    saveZappedElements,
    addZappedElement: exclusive(addZappedElement),
    getBlocklist,
    saveBlocklist: exclusive(saveBlocklist),
    getDomainExceptions,
    saveDomainExceptions: exclusive(saveDomainExceptions),
    getAnalytics,
    recordAnalyticsBatch: exclusive(recordAnalyticsBatch),
    pruneExpiredAnalytics: exclusive(pruneExpiredAnalytics),
    getWebUsage,
    recordDomainUsage: exclusive(recordDomainUsage),
    pruneExpiredWebUsage: exclusive(pruneExpiredWebUsage),
    clearWebUsage: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.WEB_USAGE, {});
    }),
    getTrackerLog,
    recordTrackerEventsBatch: exclusive(recordTrackerEventsBatch),
    pruneExpiredTrackerLog: exclusive(pruneExpiredTrackerLog),
    clearTrackerLog: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.TRACKER_LOG, {});
    }),
    getThreatLog,
    recordThreatEventsBatch: exclusive(recordThreatEventsBatch),
    acknowledgeThreatAlerts: exclusive(acknowledgeThreatAlerts),
    pruneExpiredThreatLog: exclusive(pruneExpiredThreatLog),
    clearThreatLog: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.THREAT_LOG, createDefaultThreatLog());
    }),
    getEmailAlertLog,
    recordEmailAlert: exclusive(recordEmailAlert),
    acknowledgeEmailAlerts: exclusive(acknowledgeEmailAlerts),
    pruneExpiredEmailAlertLog: exclusive(pruneExpiredEmailAlertLog),
    clearEmailAlertLog: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.EMAIL_ALERT_LOG, createDefaultEmailAlertLog());
    }),
    getPiiLeakLog,
    recordPiiLeak: exclusive(recordPiiLeak),
    acknowledgePiiAlerts: exclusive(acknowledgePiiAlerts),
    pruneExpiredPiiLeakLog: exclusive(pruneExpiredPiiLeakLog),
    clearPiiLeakLog: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.PII_LEAK_LOG, createDefaultPiiLeakLog());
    }),
    getTamperLog,
    recordTamperAttempt: exclusive(recordTamperAttempt),
    pruneExpiredTamperLog: exclusive(pruneExpiredTamperLog),
    clearTamperLog: exclusive(async (): Promise<void> => {
      await writeKey(STORAGE_KEYS.TAMPER_LOG, createDefaultTamperLog());
    }),
    clearAnalytics: exclusive(
      async (options?: { includeTamperLog?: boolean }): Promise<void> => {
        const updates: Record<string, unknown> = {
          [STORAGE_KEYS.ANALYTICS]: {},
          [STORAGE_KEYS.WEB_USAGE]: {},
          [STORAGE_KEYS.TRACKER_LOG]: {},
          [STORAGE_KEYS.THREAT_LOG]: createDefaultThreatLog(),
          [STORAGE_KEYS.EMAIL_ALERT_LOG]: createDefaultEmailAlertLog(),
          [STORAGE_KEYS.PII_LEAK_LOG]: createDefaultPiiLeakLog(),
        };
        if (options?.includeTamperLog !== false) {
          updates[STORAGE_KEYS.TAMPER_LOG] = createDefaultTamperLog();
        }
        await storageArea.set(updates);
      },
    ),
    getEffectiveState,
    exportConfig,
    importConfig,
    resetAllSettings: exclusive(async (now: Date = new Date()): Promise<GlobalSettings> => {
      const defaults = createDefaultStorageState(now);
      await storageArea.set({ ...defaults });
      return defaults[STORAGE_KEYS.SETTINGS];
    }),
  };
}

export type StorageStore = ReturnType<typeof createStorageStore>;

export const storageStore: StorageStore = createStorageStore();
