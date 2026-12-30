import { z } from 'zod';

// ---------------------------------------------------------------------------
// Shared Enums & Primitives
// ---------------------------------------------------------------------------

export const PLATFORM_IDS = [
  'youtube',
  'facebook',
  'instagram',
  'x',
  'reddit',
  'linkedin',
  'tiktok',
] as const;

export const PlatformIdSchema = z.enum(PLATFORM_IDS);
export type PlatformId = z.infer<typeof PlatformIdSchema>;

export const APP_MODES = ['USER', 'CREATOR'] as const;
export const AppModeSchema = z.enum(APP_MODES);
export type AppMode = z.infer<typeof AppModeSchema>;

export const CONTENT_TYPES = [
  'shorts',
  'reels',
  'stories',
  'ads',
  'recommendations',
  'keywords',
  'zapped',
  'redirect',
] as const;
export const ContentTypeSchema = z.enum(CONTENT_TYPES);
export type ContentType = z.infer<typeof ContentTypeSchema>;

export const QUICK_INTENT_ACTIONS = [
  'SEARCH',
  'DMS',
  'CREATE',
  'TIMED_BREAK',
] as const;
export const QuickIntentActionSchema = z.enum(QUICK_INTENT_ACTIONS);
export type QuickIntentAction = z.infer<typeof QuickIntentActionSchema>;

export const SWITCH_CATEGORIES = [
  'short_form',
  'feeds',
  'navigation',
  'recommendations',
  'metrics',
  'comments',
  'sponsored',
  'upsells',
  'visual_playback',
] as const;
export const SwitchCategorySchema = z.enum(SWITCH_CATEGORIES);
export type SwitchCategory = z.infer<typeof SwitchCategorySchema>;

export const SwitchScopeSchema = z.union([
  PlatformIdSchema,
  z.literal('global'),
]);
export type SwitchScope = z.infer<typeof SwitchScopeSchema>;

export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
export const IsoDateSchema = z.iso.date();
export const Time24hSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected 24-hour HH:mm format');

const FORBIDDEN_OBJECT_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const SafeKeySchema = z
  .string()
  .min(1)
  .refine(
    (key) => !FORBIDDEN_OBJECT_KEYS.has(key),
    'Reserved prototype property key is not allowed',
  );

function rejectForbiddenOwnKeys(value: unknown, ctx: z.RefinementCtx): void {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_OBJECT_KEYS.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Reserved prototype property key is not allowed',
        });
      }
    }
  }
}

export function createSafeRecordSchema<T extends z.ZodTypeAny>(
  valueSchema: T,
) {
  return z
    .unknown()
    .superRefine(rejectForbiddenOwnKeys)
    .pipe(z.record(SafeKeySchema, valueSchema));
}

// ---------------------------------------------------------------------------
// Visual Modifiers & Switch Catalog Definition
// ---------------------------------------------------------------------------

export const VisualModifiersSchema = z.object({
  stopAutoplay: z.boolean(),
  blurThumbnails: z.boolean(),
  grayscaleMode: z.boolean(),
});
export type VisualModifiers = z.infer<typeof VisualModifiersSchema>;

export const VisualModifierKeySchema = z.enum([
  'stopAutoplay',
  'blurThumbnails',
  'grayscaleMode',
]);
export type VisualModifierKey = z.infer<typeof VisualModifierKeySchema>;

export const SwitchDefinitionSchema = z.object({
  id: z.string().min(1),
  ruleKey: z.string().min(1),
  platform: SwitchScopeSchema,
  category: SwitchCategorySchema,
  label: z.string().min(1),
  description: z.string().min(1),
  cssKey: z.string().regex(/^fl-[a-z0-9-]+$/),
  defaultEnabled: z.literal(false),
  visualModifierKey: VisualModifierKeySchema.optional(),
});
export type SwitchDefinition = z.infer<typeof SwitchDefinitionSchema>;

// ---------------------------------------------------------------------------
// 1. GlobalSettings (fl:settings)
// ---------------------------------------------------------------------------

export const QuickIntentSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  targetAction: QuickIntentActionSchema,
  durationMinutes: z.number().int().min(1).max(240).optional(),
});
export type QuickIntent = z.infer<typeof QuickIntentSchema>;

export const IntentionalityConfigSchema = z.object({
  enabled: z.boolean(),
  delaySeconds: z.number().int().min(0).max(60),
  platforms: z.array(PlatformIdSchema),
  quickIntents: z.array(QuickIntentSchema),
});
export type IntentionalityConfig = z.infer<typeof IntentionalityConfigSchema>;

export const FrictionLockConfigSchema = z.object({
  pinHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest')
    .nullable(),
  cooldownSeconds: z.number().int().min(0).max(600),
  phraseLockEnabled: z.boolean(),
  unlockedUntil: z.number().int().nonnegative().nullable(),
});
export type FrictionLockConfig = z.infer<typeof FrictionLockConfigSchema>;

export const BLOCKED_PAGE_IMAGE_MODES = [
  'preset',
  'random',
  'custom_upload',
  'custom_url',
  'none',
] as const;
export const BlockedPageImageModeSchema = z.enum(BLOCKED_PAGE_IMAGE_MODES);
export type BlockedPageImageMode = z.infer<typeof BlockedPageImageModeSchema>;

export const BLOCKED_PAGE_PRESET_IDS = [
  'cat-guard',
  'rabbit-hole',
  'touch-grass',
  'dog-bonk',
  'zen-mountain',
  'coffee-break',
] as const;
export const BlockedPagePresetIdSchema = z.enum(BLOCKED_PAGE_PRESET_IDS);
export type BlockedPagePresetId = z.infer<typeof BlockedPagePresetIdSchema>;

export const SafeImageDataUrlSchema = z
  .string()
  .max(700_000, 'Image data URL must be under 512 KB')
  .refine(
    (v) => /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i.test(v),
    'Expected a base64 PNG, JPEG, WebP, or GIF image under 512 KB',
  );

export const SafeHttpsImageUrlSchema = z
  .string()
  .url()
  .max(2048)
  .refine(
    (v) => /^https:\/\//i.test(v),
    'Expected an https:// image URL',
  );

export const BlockedPageAppearanceSchema = z.object({
  mode: BlockedPageImageModeSchema,
  presetId: BlockedPagePresetIdSchema,
  customImageDataUrl: SafeImageDataUrlSchema.nullable(),
  customImageUrl: SafeHttpsImageUrlSchema.nullable(),
  customHeadline: z.string().max(120),
  customMessage: z.string().max(240),
  showOnDailyLimit: z.boolean(),
  showOnFullSiteBlock: z.boolean(),
});
export type BlockedPageAppearance = z.infer<typeof BlockedPageAppearanceSchema>;

export const SiteAccessConfigSchema = z.object({
  enabled: z.boolean(),
  passwordHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest')
    .nullable(),
  useFrictionPinFallback: z.boolean(),
  defaultUnlockMinutes: z.number().int().min(1).max(240),
  allowedDurations: z
    .array(z.number().int().min(1).max(240))
    .min(1)
    .max(6),
});
export type SiteAccessConfig = z.infer<typeof SiteAccessConfigSchema>;

export const ExportedSiteAccessConfigSchema = z.strictObject({
  enabled: z.boolean(),
  useFrictionPinFallback: z.boolean(),
  defaultUnlockMinutes: z.number().int().min(1).max(240),
  allowedDurations: z
    .array(z.number().int().min(1).max(240))
    .min(1)
    .max(6),
});

export const EffectiveSiteAccessSummarySchema = z.object({
  enabled: z.boolean(),
  hasPassword: z.boolean(),
  defaultUnlockMinutes: z.number().int().min(1).max(240),
  allowedDurations: z
    .array(z.number().int().min(1).max(240))
    .min(1)
    .max(6),
});
export type EffectiveSiteAccessSummary = z.infer<
  typeof EffectiveSiteAccessSummarySchema
>;

export const TempSiteUnlockSchema = z.object({
  domain: z.string().min(1).max(253),
  pathPrefix: z
    .string()
    .regex(/^\/(?!\/)/, 'Expected a path prefix starting with /')
    .optional(),
  unlockedAt: IsoDateTimeSchema,
  expiresAt: z.number().int().nonnegative(),
});
export type TempSiteUnlock = z.infer<typeof TempSiteUnlockSchema>;

export const ExternalHttpUrlSchema = z
  .string()
  .url()
  .refine(
    (value) => /^https?:\/\//i.test(value),
    'Expected an http:// or https:// URL',
  );

export const ScheduledDomainRuleSchema = z.object({
  domain: z.string().min(1).max(253),
  pathPrefix: z
    .string()
    .regex(/^\/(?!\/)/, 'Expected a path prefix starting with /')
    .optional(),
  matchSubdomains: z.boolean(),
  redirectUrl: ExternalHttpUrlSchema.nullable().optional(),
});
export type ScheduledDomainRule = z.infer<typeof ScheduledDomainRuleSchema>;

export const WhitelistOnlyModeConfigSchema = z.object({
  enabled: z.boolean(),
  allowLocalhost: z.boolean(),
  redirectUrl: ExternalHttpUrlSchema.nullable(),
});
export type WhitelistOnlyModeConfig = z.infer<
  typeof WhitelistOnlyModeConfigSchema
>;

export const AdultContentConfigSchema = z.object({
  enabled: z.boolean(),
  blockAdultDomains: z.boolean(),
  blockAdultTlds: z.boolean(),
  blockExplicitKeywords: z.boolean(),
  enforceSafeSearch: z.boolean(),
  allowExceptions: z.boolean(),
  blockIncognito: z.boolean().optional(),
  scanPageContent: z.boolean().optional(),
  redirectUrl: ExternalHttpUrlSchema.nullable(),
});
export type AdultContentConfig = z.infer<typeof AdultContentConfigSchema>;

export const INCOGNITO_BLOCKING_MODES = [
  'enforce_rules',
  'close_windows',
  'block_page',
] as const;
export const IncognitoBlockingModeSchema = z.enum(INCOGNITO_BLOCKING_MODES);
export type IncognitoBlockingMode = z.infer<typeof IncognitoBlockingModeSchema>;

export const IncognitoBlockingConfigSchema = z.object({
  enabled: z.boolean(),
  mode: IncognitoBlockingModeSchema,
  blockDuringSchedulesOnly: z.boolean(),
  warnWhenPermissionMissing: z.boolean(),
});
export type IncognitoBlockingConfig = z.infer<
  typeof IncognitoBlockingConfigSchema
>;

export const TamperProtectionConfigSchema = z.object({
  enabled: z.boolean(),
  blockExtensionsPage: z.boolean(),
  blockDeveloperToolsPages: z.boolean(),
  onlyWhileLockedOrScheduled: z.boolean(),
  logTamperAttempts: z.boolean(),
});
export type TamperProtectionConfig = z.infer<
  typeof TamperProtectionConfigSchema
>;

export const TamperAttemptEventSchema = z.object({
  id: z.string().min(1),
  timestamp: IsoDateTimeSchema,
  dateKey: IsoDateSchema,
  category: z.enum(['extensions_page', 'browser_settings']),
  targetLabel: z.string().min(1).max(120),
  sanitizedUrl: z.string().min(1).max(200),
});
export type TamperAttemptEvent = z.infer<typeof TamperAttemptEventSchema>;

export const TamperLogSchema = z.object({
  events: z.array(TamperAttemptEventSchema).max(100),
});
export type TamperLog = z.infer<typeof TamperLogSchema>;

export const SyncConfigSchema = z.object({
  enabled: z.boolean(),
  autoSync: z.boolean(),
  deviceLabel: z.string().min(1).max(60),
  lastSyncedAt: IsoDateTimeSchema.nullable(),
  lastSyncDirection: z.enum(['push', 'pull']).nullable(),
  lastSyncedChecksum: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest')
    .nullable()
    .optional(),
  lastContentHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest')
    .nullable()
    .optional(),
});
export type SyncConfig = z.infer<typeof SyncConfigSchema>;

export const SyncRemoteMetaSchema = z.object({
  schemaVersion: z.literal(1),
  chunkCount: z.number().int().min(1).max(32),
  byteLength: z.number().int().positive(),
  checksum: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest'),
  updatedAt: IsoDateTimeSchema,
  deviceLabel: z.string().min(1).max(60),
  profileCount: z.number().int().nonnegative(),
  blocklistCount: z.number().int().nonnegative(),
  scheduleCount: z.number().int().nonnegative(),
});
export type SyncRemoteMeta = z.infer<typeof SyncRemoteMetaSchema>;

export interface SyncStatusSnapshot {
  available: boolean;
  enabled: boolean;
  autoSync: boolean;
  deviceLabel: string;
  lastSyncedAt: string | null;
  lastSyncDirection: 'push' | 'pull' | null;
  localBytesEstimate: number;
  quotaBytes: number;
  remoteMeta: SyncRemoteMeta | null;
  hasRemoteNewer: boolean;
}

export const TRACKER_CATEGORIES = [
  'advertising',
  'analytics',
  'social',
  'session_replay',
  'fingerprinting',
] as const;
export const TrackerCategorySchema = z.enum(TRACKER_CATEGORIES);
export type TrackerCategory = z.infer<typeof TrackerCategorySchema>;

export const TrackingMonitorConfigSchema = z.object({
  enabled: z.boolean(),
  blockDetectedTrackers: z.boolean(),
  stripTrackingParams: z.boolean(),
});
export type TrackingMonitorConfig = z.infer<typeof TrackingMonitorConfigSchema>;

export const TrackerCategoryCountsSchema = z.object({
  advertising: z.number().int().nonnegative(),
  analytics: z.number().int().nonnegative(),
  social: z.number().int().nonnegative(),
  session_replay: z.number().int().nonnegative(),
  fingerprinting: z.number().int().nonnegative(),
});
export type TrackerCategoryCounts = z.infer<typeof TrackerCategoryCountsSchema>;

export const TrackerSiteDailyEntrySchema = z.object({
  id: SafeKeySchema,
  dateKey: IsoDateSchema,
  siteDomain: SafeKeySchema,
  totalDetections: z.number().int().nonnegative(),
  blockedDetections: z.number().int().nonnegative(),
  trackingParamsDetected: z.number().int().nonnegative(),
  byCategory: TrackerCategoryCountsSchema,
  trackerDomains: z.array(z.string().min(1)).max(50),
});
export type TrackerSiteDailyEntry = z.infer<typeof TrackerSiteDailyEntrySchema>;

export const TrackerLogMapSchema = createSafeRecordSchema(
  TrackerSiteDailyEntrySchema,
).superRefine((log, ctx) => {
  for (const [key, entry] of Object.entries(log)) {
    if (entry.id !== key) {
      ctx.addIssue({
        code: 'custom',
        path: [key, 'id'],
        message: `Tracker log id '${entry.id}' must match map key '${key}'`,
      });
    }
  }
});
export type TrackerLogMap = z.infer<typeof TrackerLogMapSchema>;

export const TabTrackerSnapshotSchema = z.object({
  tabId: z.number().int(),
  siteDomain: z.string(),
  totalRequests: z.number().int().nonnegative(),
  blockedRequests: z.number().int().nonnegative(),
  trackingParamsFound: z.array(z.string()),
  trackers: z.array(
    z.object({
      domain: z.string(),
      owner: z.string(),
      category: TrackerCategorySchema,
      count: z.number().int().nonnegative(),
      blocked: z.boolean(),
    }),
  ),
});
export type TabTrackerSnapshot = z.infer<typeof TabTrackerSnapshotSchema>;

export const THREAT_CATEGORIES = [
  'phishing',
  'malware',
  'cryptominer',
  'scam',
] as const;
export const ThreatCategorySchema = z.enum(THREAT_CATEGORIES);
export type ThreatCategory = z.infer<typeof ThreatCategorySchema>;

export const THREAT_SEVERITIES = ['high', 'medium'] as const;
export const ThreatSeveritySchema = z.enum(THREAT_SEVERITIES);
export type ThreatSeverity = z.infer<typeof ThreatSeveritySchema>;

export const ThreatProtectionConfigSchema = z.object({
  enabled: z.boolean(),
  blockPhishing: z.boolean(),
  blockMalware: z.boolean(),
  blockCryptominers: z.boolean(),
  blockScams: z.boolean(),
  enableHeuristics: z.boolean(),
  allowExceptions: z.boolean(),
  showAlerts: z.boolean(),
});
export type ThreatProtectionConfig = z.infer<typeof ThreatProtectionConfigSchema>;

export const ThreatEventSchema = z.object({
  id: z.string().min(1),
  timestamp: IsoDateTimeSchema,
  dateKey: IsoDateSchema,
  domain: z.string().min(1),
  sanitizedUrl: z.string().min(1).max(300),
  siteDomain: z.string().optional(),
  category: ThreatCategorySchema,
  severity: ThreatSeveritySchema,
  rule: z.string().min(1),
  label: z.string().min(1),
  source: z.enum(['navigation', 'subresource']),
  action: z.enum(['blocked', 'detected']),
});
export type ThreatEvent = z.infer<typeof ThreatEventSchema>;

export const ThreatLogSchema = z.object({
  events: z.array(ThreatEventSchema).max(500),
  lastAcknowledgedAt: IsoDateTimeSchema.nullable(),
});
export type ThreatLog = z.infer<typeof ThreatLogSchema>;

export const TabThreatSnapshotSchema = z.object({
  tabId: z.number().int(),
  siteDomain: z.string(),
  blockedCount: z.number().int().nonnegative(),
  detectedCount: z.number().int().nonnegative(),
  recentThreats: z.array(ThreatEventSchema),
});
export type TabThreatSnapshot = z.infer<typeof TabThreatSnapshotSchema>;

export const WEBMAIL_PROVIDERS = [
  'gmail',
  'outlook',
  'yahoo',
  'proton',
  'zoho',
] as const;
export const WebmailProviderSchema = z.enum(WEBMAIL_PROVIDERS);
export type WebmailProvider = z.infer<typeof WebmailProviderSchema>;

export const EmailRiskLevelSchema = z.enum(['high', 'medium']);
export type EmailRiskLevel = z.infer<typeof EmailRiskLevelSchema>;

export const EmailMonitorConfigSchema = z.object({
  enabled: z.boolean(),
  showInlineBanner: z.boolean(),
  scanLinks: z.boolean(),
  scanAttachments: z.boolean(),
  detectSpoofing: z.boolean(),
  trustedSenderDomains: z.array(z.string().min(1).max(253)).max(200),
});
export type EmailMonitorConfig = z.infer<typeof EmailMonitorConfigSchema>;

export const EmailAlertEventSchema = z.object({
  id: z.string().min(1),
  fingerprint: z.string().min(1),
  timestamp: IsoDateTimeSchema,
  dateKey: IsoDateSchema,
  provider: WebmailProviderSchema,
  senderDomain: z.string().max(253),
  senderMasked: z.string().min(1).max(256),
  subjectPreview: z.string().min(1).max(120),
  riskLevel: EmailRiskLevelSchema,
  score: z.number().int().nonnegative(),
  reasons: z.array(z.string().min(1).max(200)).max(10),
  suspiciousLinkCount: z.number().int().nonnegative(),
  dangerousAttachmentCount: z.number().int().nonnegative(),
});
export type EmailAlertEvent = z.infer<typeof EmailAlertEventSchema>;

export const EmailAlertLogSchema = z.object({
  events: z.array(EmailAlertEventSchema).max(500),
  lastAcknowledgedAt: IsoDateTimeSchema.nullable(),
});
export type EmailAlertLog = z.infer<typeof EmailAlertLogSchema>;

export const PII_LEAK_TYPES = [
  'credit_card',
  'ssn',
  'api_key',
  'private_key',
  'insecure_password',
  'url_pii',
  'monitored_identity',
] as const;
export const PiiLeakTypeSchema = z.enum(PII_LEAK_TYPES);
export type PiiLeakType = z.infer<typeof PiiLeakTypeSchema>;

export const PII_LEAK_SOURCES = [
  'url',
  'form_input',
  'clipboard_paste',
] as const;
export const PiiLeakSourceSchema = z.enum(PII_LEAK_SOURCES);
export type PiiLeakSource = z.infer<typeof PiiLeakSourceSchema>;

export const PiiSeveritySchema = z.enum(['high', 'medium']);
export type PiiSeverity = z.infer<typeof PiiSeveritySchema>;

export const MonitoredIdentitySchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['email', 'phone']),
  maskedLabel: z.string().min(1).max(160),
  valueHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/i, 'Expected 64-character SHA-256 hex digest'),
  createdAt: IsoDateTimeSchema,
});
export type MonitoredIdentity = z.infer<typeof MonitoredIdentitySchema>;

export const PiiMonitorConfigSchema = z.object({
  enabled: z.boolean(),
  showInlineBanner: z.boolean(),
  scanUrls: z.boolean(),
  scanForms: z.boolean(),
  warnInsecureHttp: z.boolean(),
  monitoredIdentities: z.array(MonitoredIdentitySchema).max(50),
  trustedDomains: z.array(z.string().min(1).max(253)).max(200),
});
export type PiiMonitorConfig = z.infer<typeof PiiMonitorConfigSchema>;

export const PiiLeakEventSchema = z.object({
  id: z.string().min(1),
  fingerprint: z.string().min(1).max(64),
  timestamp: IsoDateTimeSchema,
  dateKey: IsoDateSchema,
  domain: z.string().min(1).max(253),
  leakType: PiiLeakTypeSchema,
  severity: PiiSeveritySchema,
  source: PiiLeakSourceSchema,
  label: z.string().min(1).max(200),
  redactedPreview: z.string().min(1).max(160),
});
export type PiiLeakEvent = z.infer<typeof PiiLeakEventSchema>;

export const PiiLeakLogSchema = z.object({
  events: z.array(PiiLeakEventSchema).max(500),
  lastAcknowledgedAt: IsoDateTimeSchema.nullable(),
});
export type PiiLeakLog = z.infer<typeof PiiLeakLogSchema>;

export const POMODORO_PHASES = [
  'IDLE',
  'WORK',
  'SHORT_BREAK',
  'LONG_BREAK',
] as const;
export const PomodoroPhaseSchema = z.enum(POMODORO_PHASES);
export type PomodoroPhase = z.infer<typeof PomodoroPhaseSchema>;

export const PomodoroStatusSchema = z.enum(['IDLE', 'RUNNING', 'PAUSED']);
export type PomodoroStatus = z.infer<typeof PomodoroStatusSchema>;

export const PomodoroConfigSchema = z.object({
  workMinutes: z.number().int().min(1).max(180),
  shortBreakMinutes: z.number().int().min(1).max(60),
  longBreakMinutes: z.number().int().min(1).max(90),
  cyclesBeforeLongBreak: z.number().int().min(1).max(12),
  autoStartBreaks: z.boolean(),
  autoStartWork: z.boolean(),
  focusProfileId: SafeKeySchema.nullable(),
  strictBlockDuringFocus: z.boolean(),
  pauseBlockingOnBreak: z.boolean(),
});
export type PomodoroConfig = z.infer<typeof PomodoroConfigSchema>;

export const PomodoroRuntimeStateSchema = z.object({
  phase: PomodoroPhaseSchema,
  status: PomodoroStatusSchema,
  startedAt: z.number().int().nonnegative().nullable(),
  endsAt: z.number().int().nonnegative().nullable(),
  remainingSeconds: z.number().int().nonnegative(),
  completedCycles: z.number().int().nonnegative(),
  totalFocusSecondsToday: z.number().int().nonnegative(),
  lastResetDate: IsoDateSchema,
});
export type PomodoroRuntimeState = z.infer<typeof PomodoroRuntimeStateSchema>;

export const GlobalSettingsSchema = z.object({
  schemaVersion: z.number().int().min(1),
  activeMode: AppModeSchema,
  activeProfileId: SafeKeySchema.nullable(),
  isPaused: z.boolean().optional(),
  intentionality: IntentionalityConfigSchema,
  frictionLock: FrictionLockConfigSchema,
  blockedPageAppearance: BlockedPageAppearanceSchema.optional(),
  siteAccess: SiteAccessConfigSchema.optional(),
  whitelistOnlyMode: WhitelistOnlyModeConfigSchema.optional(),
  adultContent: AdultContentConfigSchema.optional(),
  trackingMonitor: TrackingMonitorConfigSchema.optional(),
  threatProtection: ThreatProtectionConfigSchema.optional(),
  emailMonitor: EmailMonitorConfigSchema.optional(),
  piiMonitor: PiiMonitorConfigSchema.optional(),
  incognitoBlocking: IncognitoBlockingConfigSchema.optional(),
  tamperProtection: TamperProtectionConfigSchema.optional(),
  syncConfig: SyncConfigSchema.optional(),
  pomodoro: PomodoroConfigSchema.optional(),
  trackBrowserWideUsage: z.boolean().optional(),
  updatedAt: IsoDateTimeSchema,
});
export type GlobalSettings = z.infer<typeof GlobalSettingsSchema>;

// ---------------------------------------------------------------------------
// 2. ContextProfile & PlatformRuleState (fl:profiles)
// ---------------------------------------------------------------------------

export const PlatformRuleStateSchema = z.object({
  id: z.string().min(1),
  profileId: z.string().min(1),
  platform: PlatformIdSchema,
  ruleKey: z.string().min(1),
  enabled: z.boolean(),
});
export type PlatformRuleState = z.infer<typeof PlatformRuleStateSchema>;

export const PlatformRulesMapSchema = z.record(
  PlatformIdSchema,
  z.record(z.string(), z.boolean()),
);
export type PlatformRulesMap = z.infer<typeof PlatformRulesMapSchema>;

export const DefaultRedirectsSchema = z.partialRecord(
  PlatformIdSchema,
  z
    .string()
    .regex(/^\/(?!\/)/, 'Expected a same-origin relative path starting with /'),
);
export type DefaultRedirects = z.infer<typeof DefaultRedirectsSchema>;

export const ContextProfileSchema = z.object({
  id: SafeKeySchema,
  name: z.string().min(1).max(100),
  baseMode: AppModeSchema,
  isBuiltIn: z.boolean(),
  visualModifiers: VisualModifiersSchema,
  defaultRedirects: DefaultRedirectsSchema,
  rules: PlatformRulesMapSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type ContextProfile = z.infer<typeof ContextProfileSchema>;

// ---------------------------------------------------------------------------
// 3. FocusSchedule (fl:schedules)
// ---------------------------------------------------------------------------

export const FocusScheduleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).max(100),
    profileId: z.string().min(1),
    daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1),
    startTime: Time24hSchema,
    endTime: Time24hSchema,
    enabled: z.boolean(),
    blockedDomains: z.array(ScheduledDomainRuleSchema).max(200).optional(),
    enableWhitelistOnly: z.boolean().optional(),
  })
  .superRefine((schedule, ctx) => {
    const uniqueDays = new Set(schedule.daysOfWeek);
    if (uniqueDays.size !== schedule.daysOfWeek.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['daysOfWeek'],
        message: 'daysOfWeek must not contain duplicate day values',
      });
    }
  });
export type FocusSchedule = z.infer<typeof FocusScheduleSchema>;

// ---------------------------------------------------------------------------
// 4. DailySiteLimit (fl:limits)
// ---------------------------------------------------------------------------

export const DailySiteLimitSchema = z.object({
  platform: PlatformIdSchema,
  dailyLimitMinutes: z.number().int().min(1).max(1440),
  enabled: z.boolean(),
  usedSecondsToday: z.number().int().nonnegative(),
  lastResetDate: IsoDateSchema,
});
export type DailySiteLimit = z.infer<typeof DailySiteLimitSchema>;

export const DailySiteLimitsMapSchema = z
  .record(PlatformIdSchema, DailySiteLimitSchema)
  .superRefine((limits, ctx) => {
    for (const platform of PLATFORM_IDS) {
      const entry = limits[platform];
      if (entry.platform !== platform) {
        ctx.addIssue({
          code: 'custom',
          path: [platform, 'platform'],
          message: `Expected platform '${platform}' to match key '${platform}'`,
        });
      }
    }
  });
export type DailySiteLimitsMap = z.infer<typeof DailySiteLimitsMapSchema>;

// ---------------------------------------------------------------------------
// 5. KeywordFilter, WhitelistEntry & ZappedElement
// ---------------------------------------------------------------------------

export const KeywordFilterPlatformsSchema = z.union([
  z.tuple([z.literal('ALL')]),
  z.array(PlatformIdSchema).min(1),
]);

export const KeywordFilterSchema = z
  .object({
    id: z.string().min(1),
    pattern: z.string().min(1),
    isRegex: z.boolean(),
    platforms: KeywordFilterPlatformsSchema,
    enabled: z.boolean(),
    createdAt: IsoDateTimeSchema,
  })
  .superRefine((rule, ctx) => {
    if (rule.isRegex) {
      try {
        new RegExp(rule.pattern);
      } catch (err) {
        ctx.addIssue({
          code: 'custom',
          path: ['pattern'],
          message: `Invalid regular expression: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  });
export type KeywordFilter = z.infer<typeof KeywordFilterSchema>;

export const WhitelistEntrySchema = z.object({
  id: z.string().min(1),
  platform: PlatformIdSchema,
  identifier: z.string().min(1),
  label: z.string().min(1),
  exemptRules: z.array(z.string().min(1)),
  createdAt: IsoDateTimeSchema,
});
export type WhitelistEntry = z.infer<typeof WhitelistEntrySchema>;

export const ZappedPlatformSchema = z.union([
  PlatformIdSchema,
  z.literal('web'),
]);
export type ZappedPlatform = z.infer<typeof ZappedPlatformSchema>;

export const ZappedElementSchema = z.object({
  id: z.string().min(1),
  platform: ZappedPlatformSchema,
  hostname: z.string().min(1),
  cssSelector: z.string().min(1),
  label: z.string().min(1),
  enabled: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type ZappedElement = z.infer<typeof ZappedElementSchema>;

// ---------------------------------------------------------------------------
// 5b. Custom Website Blocklist & Arbitrary Domain Exceptions
// ---------------------------------------------------------------------------

export const CustomBlockEntrySchema = z.object({
  id: z.string().min(1),
  domain: z.string().min(1).max(253),
  pathPrefix: z
    .string()
    .regex(/^\/(?!\/)/, 'Expected a path prefix starting with /')
    .optional(),
  matchSubdomains: z.boolean(),
  redirectUrl: ExternalHttpUrlSchema.nullable(),
  label: z.string().max(100).optional(),
  enabled: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type CustomBlockEntry = z.infer<typeof CustomBlockEntrySchema>;

export const DomainExceptionEntrySchema = z.object({
  id: z.string().min(1),
  domain: z.string().min(1).max(253),
  pathPrefix: z
    .string()
    .regex(/^\/(?!\/)/, 'Expected a path prefix starting with /')
    .optional(),
  matchSubdomains: z.boolean(),
  label: z.string().max(100).optional(),
  enabled: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type DomainExceptionEntry = z.infer<typeof DomainExceptionEntrySchema>;

// ---------------------------------------------------------------------------
// 6. AnalyticsDailyRollup (fl:analytics)
// ---------------------------------------------------------------------------

export const AnalyticsDailyRollupSchema = z.object({
  id: SafeKeySchema,
  dateKey: IsoDateSchema,
  platform: PlatformIdSchema,
  contentType: ContentTypeSchema,
  hiddenCount: z.number().int().nonnegative(),
  redirectsBlocked: z.number().int().nonnegative(),
  estimatedSecondsSaved: z.number().int().nonnegative(),
});
export type AnalyticsDailyRollup = z.infer<typeof AnalyticsDailyRollupSchema>;

export const AnalyticsMapSchema = createSafeRecordSchema(
  AnalyticsDailyRollupSchema,
).superRefine((analytics, ctx) => {
    for (const [key, entry] of Object.entries(analytics)) {
      if (entry.id !== key) {
        ctx.addIssue({
          code: 'custom',
          path: [key, 'id'],
          message: `Analytics id '${entry.id}' must match map key '${key}'`,
        });
      }
    }
  });
export type AnalyticsMap = z.infer<typeof AnalyticsMapSchema>;

// ---------------------------------------------------------------------------
// 6b. General Browser-Wide Website Usage (fl:web_usage)
// ---------------------------------------------------------------------------

export const DomainUsageDailyEntrySchema = z.object({
  id: SafeKeySchema,
  dateKey: IsoDateSchema,
  domain: SafeKeySchema,
  seconds: z.number().int().nonnegative(),
  visits: z.number().int().nonnegative(),
});
export type DomainUsageDailyEntry = z.infer<typeof DomainUsageDailyEntrySchema>;

export const WebUsageMapSchema = createSafeRecordSchema(
  DomainUsageDailyEntrySchema,
).superRefine((usage, ctx) => {
  for (const [key, entry] of Object.entries(usage)) {
    if (entry.id !== key) {
      ctx.addIssue({
        code: 'custom',
        path: [key, 'id'],
        message: `Web usage id '${entry.id}' must match map key '${key}'`,
      });
    }
  }
});
export type WebUsageMap = z.infer<typeof WebUsageMapSchema>;

// ---------------------------------------------------------------------------
// Effective Runtime State
// ---------------------------------------------------------------------------

export const EffectiveStateSchema = z.object({
  activeMode: AppModeSchema,
  activeProfileId: SafeKeySchema.nullable(),
  effectiveProfileId: SafeKeySchema,
  activeScheduleName: z.string().min(1).nullable(),
  activeScheduleBlockedDomains: z.array(ScheduledDomainRuleSchema).optional(),
  activeScheduleWhitelistOnly: z.boolean().optional(),
  isPaused: z.boolean().optional(),
  visualModifiers: VisualModifiersSchema,
  defaultRedirects: DefaultRedirectsSchema,
  rules: PlatformRulesMapSchema,
  keywords: z.array(KeywordFilterSchema),
  whitelist: z.array(WhitelistEntrySchema),
  zapped: z.array(ZappedElementSchema),
  blocklist: z.array(CustomBlockEntrySchema).optional(),
  domainExceptions: z.array(DomainExceptionEntrySchema).optional(),
  limits: DailySiteLimitsMapSchema,
  intentionality: IntentionalityConfigSchema,
  blockedPageAppearance: BlockedPageAppearanceSchema.optional(),
  siteAccess: EffectiveSiteAccessSummarySchema.optional(),
  whitelistOnlyMode: WhitelistOnlyModeConfigSchema.optional(),
  adultContent: AdultContentConfigSchema.optional(),
  trackingMonitor: TrackingMonitorConfigSchema.optional(),
  threatProtection: ThreatProtectionConfigSchema.optional(),
  emailMonitor: EmailMonitorConfigSchema.optional(),
  piiMonitor: PiiMonitorConfigSchema.optional(),
  incognitoBlocking: IncognitoBlockingConfigSchema.optional(),
  tamperProtection: TamperProtectionConfigSchema.optional(),
  syncConfig: SyncConfigSchema.optional(),
  pomodoroConfig: PomodoroConfigSchema.optional(),
  pomodoro: PomodoroRuntimeStateSchema.optional(),
  trackBrowserWideUsage: z.boolean().optional(),
  tempSiteUnlocks: z.array(TempSiteUnlockSchema).optional(),
  isFrictionLocked: z.boolean(),
  unlockedUntil: z.number().int().nonnegative().nullable(),
});
export type EffectiveState = z.infer<typeof EffectiveStateSchema>;

// ---------------------------------------------------------------------------
// 7. JSON Export / Import Envelope (v1)
// ---------------------------------------------------------------------------

export const ExportedFrictionLockSchema = z.strictObject({
  cooldownSeconds: z.number().int().min(0).max(600),
  phraseLockEnabled: z.boolean(),
});

export const ExportedSettingsSchema = z.strictObject({
  schemaVersion: z.literal(1),
  activeMode: AppModeSchema,
  activeProfileId: SafeKeySchema.nullable(),
  isPaused: z.boolean().optional(),
  intentionality: IntentionalityConfigSchema,
  frictionLock: ExportedFrictionLockSchema,
  blockedPageAppearance: BlockedPageAppearanceSchema.optional(),
  siteAccess: ExportedSiteAccessConfigSchema.optional(),
  whitelistOnlyMode: WhitelistOnlyModeConfigSchema.optional(),
  adultContent: AdultContentConfigSchema.optional(),
  trackingMonitor: TrackingMonitorConfigSchema.optional(),
  threatProtection: ThreatProtectionConfigSchema.optional(),
  emailMonitor: EmailMonitorConfigSchema.optional(),
  piiMonitor: PiiMonitorConfigSchema.optional(),
  incognitoBlocking: IncognitoBlockingConfigSchema.optional(),
  tamperProtection: TamperProtectionConfigSchema.optional(),
  syncConfig: SyncConfigSchema.optional(),
  pomodoro: PomodoroConfigSchema.optional(),
  trackBrowserWideUsage: z.boolean().optional(),
  updatedAt: IsoDateTimeSchema,
});

export const ExportedDailySiteLimitSchema = z.strictObject({
  platform: PlatformIdSchema,
  dailyLimitMinutes: z.number().int().min(1).max(1440),
  enabled: z.boolean(),
});

export const ExportedDailySiteLimitsMapSchema = z.record(
  PlatformIdSchema,
  ExportedDailySiteLimitSchema,
);

export const FocusLayerExportV1Schema = z
  .strictObject({
    app: z.literal('FocusLayer'),
    schemaVersion: z.literal(1),
    exportedAt: IsoDateTimeSchema,
    data: z.strictObject({
      settings: ExportedSettingsSchema,
      profiles: createSafeRecordSchema(ContextProfileSchema),
      schedules: z.array(FocusScheduleSchema),
      limits: ExportedDailySiteLimitsMapSchema,
      keywords: z.array(KeywordFilterSchema),
      whitelist: z.array(WhitelistEntrySchema),
      zapped: z.array(ZappedElementSchema),
      blocklist: z.array(CustomBlockEntrySchema).optional(),
      domainExceptions: z.array(DomainExceptionEntrySchema).optional(),
      analytics: AnalyticsMapSchema.optional(),
      webUsage: WebUsageMapSchema.optional(),
      trackerLog: TrackerLogMapSchema.optional(),
      threatLog: ThreatLogSchema.optional(),
      emailAlertLog: EmailAlertLogSchema.optional(),
      piiLeakLog: PiiLeakLogSchema.optional(),
      tamperLog: TamperLogSchema.optional(),
    }),
  })
  .superRefine((envelope, ctx) => {
    const profileIds = Object.keys(envelope.data.profiles);
    if (profileIds.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['data', 'profiles'],
        message: 'At least one profile must be present in exported data',
      });
    }

    for (const [key, profile] of Object.entries(envelope.data.profiles)) {
      if (profile.id !== key) {
        ctx.addIssue({
          code: 'custom',
          path: ['data', 'profiles', key, 'id'],
          message: `Profile id '${profile.id}' must match map key '${key}'`,
        });
      }
    }

    const activeProfileId = envelope.data.settings.activeProfileId;
    if (
      activeProfileId !== null &&
      !Object.prototype.hasOwnProperty.call(
        envelope.data.profiles,
        activeProfileId,
      )
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['data', 'settings', 'activeProfileId'],
        message: `Referenced activeProfileId '${activeProfileId}' does not exist in data.profiles`,
      });
    }

    envelope.data.schedules.forEach((schedule, index) => {
      if (
        !Object.prototype.hasOwnProperty.call(
          envelope.data.profiles,
          schedule.profileId,
        )
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['data', 'schedules', index, 'profileId'],
          message: `Referenced profileId '${schedule.profileId}' does not exist in data.profiles`,
        });
      }
    });

    for (const platform of PLATFORM_IDS) {
      const limit = envelope.data.limits[platform];
      if (limit.platform !== platform) {
        ctx.addIssue({
          code: 'custom',
          path: ['data', 'limits', platform, 'platform'],
          message: `Expected platform '${platform}' to match key '${platform}'`,
        });
      }
    }
  });
export type FocusLayerExportV1 = z.infer<typeof FocusLayerExportV1Schema>;
