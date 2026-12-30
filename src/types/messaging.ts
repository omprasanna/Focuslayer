import { z } from 'zod';
import {
  AppModeSchema,
  BlockedPageAppearanceSchema,
  ContentTypeSchema,
  ContextProfileSchema,
  CustomBlockEntrySchema,
  DomainExceptionEntrySchema,
  EffectiveStateSchema,
  EmailMonitorConfigSchema,
  EmailRiskLevelSchema,
  FocusScheduleSchema,
  FrictionLockConfigSchema,
  IncognitoBlockingConfigSchema,
  IntentionalityConfigSchema,
  KeywordFilterSchema,
  PiiLeakSourceSchema,
  PiiLeakTypeSchema,
  PiiMonitorConfigSchema,
  PiiSeveritySchema,
  PlatformIdSchema,
  PomodoroConfigSchema,
  SiteAccessConfigSchema,
  TamperProtectionConfigSchema,
  ThreatProtectionConfigSchema,
  TrackingMonitorConfigSchema,
  WebmailProviderSchema,
  WhitelistEntrySchema,
  ZappedElementSchema,
  ZappedPlatformSchema,
  type AppMode,
  type BlockedPageAppearance,
  type ContextProfile,
  type CustomBlockEntry,
  type DailySiteLimit,
  type DomainExceptionEntry,
  type EffectiveState,
  type EmailAlertLog,
  type EmailRiskLevel,
  type FocusLayerExportV1,
  type FocusSchedule,
  type GlobalSettings,
  type IncognitoBlockingMode,
  type IntentionalityConfig,
  type KeywordFilter,
  type PiiLeakLog,
  type PiiLeakSource,
  type PiiLeakType,
  type PiiSeverity,
  type PlatformId,
  type PomodoroRuntimeState,
  type SyncRemoteMeta,
  type SyncStatusSnapshot,
  type TabThreatSnapshot,
  type TabTrackerSnapshot,
  type TempSiteUnlock,
  type ThreatLog,
  type WebmailProvider,
  type WhitelistEntry,
  type ZappedElement,
  type ZappedPlatform,
} from './domain.ts';

// ---------------------------------------------------------------------------
// Standardized Response Envelope
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  'LOCKED_BY_FRICTION',
  'INVALID_PIN',
  'CHALLENGE_PENDING',
  'CHALLENGE_INVALID',
  'RATE_LIMITED',
  'FORBIDDEN_SENDER',
  'INVALID_PAYLOAD',
  'PROFILE_NOT_FOUND',
  'STORAGE_ERROR',
  'UNSUPPORTED_TAB',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export type ApiResponse<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorCode; message: string };

// ---------------------------------------------------------------------------
// Shared Event Schemas
// ---------------------------------------------------------------------------

export const AnalyticsBatchEventSchema = z.object({
  platform: PlatformIdSchema,
  contentType: ContentTypeSchema,
  count: z.number().int().nonnegative(),
  isRedirect: z.boolean().optional(),
});
export type AnalyticsBatchEvent = z.infer<typeof AnalyticsBatchEventSchema>;

export const UnlockMethodSchema = z.enum(['PIN', 'COOLDOWN', 'PHRASE']);
export type UnlockMethod = z.infer<typeof UnlockMethodSchema>;

export const ChallengeMethodSchema = z.enum(['COOLDOWN', 'PHRASE']);
export type ChallengeMethod = z.infer<typeof ChallengeMethodSchema>;

// ---------------------------------------------------------------------------
// Request / Response Endpoints (UI / Content -> Background)
// ---------------------------------------------------------------------------

export const RequestPayloadSchemas = {
  GET_EFFECTIVE_STATE: z.object({
    platform: PlatformIdSchema.optional(),
  }),
  SET_MODE: z.object({
    mode: AppModeSchema,
  }),
  SET_PAUSED: z.object({
    paused: z.boolean(),
  }),
  TOGGLE_WHITELIST: z.object({
    platform: PlatformIdSchema,
    identifier: z.string().min(1),
    label: z.string().min(1),
    exemptRules: z.array(z.string().min(1)).optional(),
  }),
  ACTIVATE_PROFILE: z.object({
    profileId: z.string().min(1),
  }),
  UPDATE_RULE: z.object({
    profileId: z.string().min(1),
    platform: PlatformIdSchema,
    ruleKey: z.string().min(1),
    enabled: z.boolean(),
  }),
  UPSERT_PROFILE: z.object({
    profile: ContextProfileSchema,
  }),
  DELETE_PROFILE: z.object({
    profileId: z.string().min(1),
  }),
  UPSERT_SCHEDULE: z.object({
    schedule: FocusScheduleSchema,
  }),
  DELETE_SCHEDULE: z.object({
    scheduleId: z.string().min(1),
  }),
  UPDATE_SITE_LIMIT: z.object({
    platform: PlatformIdSchema,
    dailyLimitMinutes: z.number().int().min(1).max(1440),
    enabled: z.boolean(),
  }),
  SAVE_KEYWORDS: z.object({
    keywords: z.array(KeywordFilterSchema),
  }),
  SAVE_WHITELIST: z.object({
    entries: z.array(WhitelistEntrySchema),
  }),
  SAVE_ZAPPED_ELEMENT: z.object({
    platform: ZappedPlatformSchema,
    hostname: z.string().min(1),
    cssSelector: z.string().min(1),
    label: z.string().min(1),
  }),
  SAVE_ZAPPED_ELEMENTS: z.object({
    entries: z.array(ZappedElementSchema),
  }),
  SAVE_BLOCKLIST: z.object({
    entries: z.array(CustomBlockEntrySchema),
  }),
  TOGGLE_QUICK_BLOCK_DOMAIN: z.object({
    domain: z.string().min(1),
    blocked: z.boolean(),
    pathPrefix: z.string().optional(),
    redirectUrl: z.string().nullable().optional(),
    label: z.string().max(100).optional(),
  }),
  SAVE_DOMAIN_EXCEPTIONS: z.object({
    entries: z.array(DomainExceptionEntrySchema),
  }),
  TOGGLE_QUICK_DOMAIN_EXCEPTION: z.object({
    domain: z.string().min(1),
    exempted: z.boolean(),
    pathPrefix: z.string().optional(),
    label: z.string().max(100).optional(),
  }),
  TEST_ZAPPED_SELECTOR: z.object({
    platform: ZappedPlatformSchema,
    hostname: z.string().min(1),
    cssSelector: z.string().min(1),
  }),
  UPDATE_INTENTIONALITY: z.object({
    intentionality: IntentionalityConfigSchema,
  }),
  UPDATE_BLOCKED_PAGE_APPEARANCE: z.object({
    appearance: BlockedPageAppearanceSchema,
  }),
  UPDATE_SITE_ACCESS: z.object({
    enabled: z.boolean().optional(),
    passwordHash: SiteAccessConfigSchema.shape.passwordHash.optional(),
    useFrictionPinFallback: z.boolean().optional(),
    defaultUnlockMinutes: z.number().int().min(1).max(240).optional(),
    allowedDurations: SiteAccessConfigSchema.shape.allowedDurations.optional(),
  }),
  UPDATE_WHITELIST_ONLY_MODE: z.object({
    enabled: z.boolean().optional(),
    allowLocalhost: z.boolean().optional(),
    redirectUrl: z.string().nullable().optional(),
  }),
  UPDATE_ADULT_CONTENT_CONFIG: z.object({
    enabled: z.boolean().optional(),
    blockAdultDomains: z.boolean().optional(),
    blockAdultTlds: z.boolean().optional(),
    blockExplicitKeywords: z.boolean().optional(),
    enforceSafeSearch: z.boolean().optional(),
    allowExceptions: z.boolean().optional(),
    blockIncognito: z.boolean().optional(),
    scanPageContent: z.boolean().optional(),
    redirectUrl: z.string().nullable().optional(),
  }),
  REPORT_ADULT_PAGE_DETECTED: z.object({
    url: z.string().url(),
    score: z.number().int().min(6),
    signals: z.array(z.string()).max(10),
  }),
  GET_INCOGNITO_STATUS: z.void(),
  UPDATE_INCOGNITO_BLOCKING_CONFIG: IncognitoBlockingConfigSchema.partial(),
  UPDATE_TAMPER_PROTECTION_CONFIG: TamperProtectionConfigSchema.partial(),
  CLEAR_TAMPER_LOG: z.void(),
  OPEN_EXTENSION_SETTINGS: z.void(),
  UPDATE_POMODORO_CONFIG: PomodoroConfigSchema.partial(),
  POMODORO_CONTROL: z.object({
    action: z.enum(['START', 'PAUSE', 'RESUME', 'SKIP', 'STOP']),
    workMinutes: z.number().int().min(1).max(180).optional(),
  }),
  SET_WEB_USAGE_TRACKING: z.object({
    enabled: z.boolean(),
  }),
  UPDATE_TRACKING_MONITOR_CONFIG: TrackingMonitorConfigSchema.partial(),
  GET_TAB_TRACKER_SNAPSHOT: z.object({
    tabId: z.number().int().nonnegative(),
  }),
  CLEAR_TRACKER_LOG: z.void(),
  UPDATE_THREAT_PROTECTION_CONFIG: ThreatProtectionConfigSchema.partial(),
  GET_TAB_THREAT_SNAPSHOT: z.object({
    tabId: z.number().int().nonnegative(),
  }),
  DISMISS_THREAT_ALERTS: z.void(),
  CLEAR_THREAT_LOG: z.void(),
  ALLOW_THREAT_DOMAIN_EXCEPTION: z.object({
    domain: z.string().min(1).max(253),
  }),
  UPDATE_EMAIL_MONITOR_CONFIG: EmailMonitorConfigSchema.partial(),
  REPORT_SUSPICIOUS_EMAIL: z.object({
    fingerprint: z.string().min(1).max(64),
    provider: WebmailProviderSchema,
    senderDomain: z.string().max(253),
    senderMasked: z.string().min(1).max(256),
    subjectPreview: z.string().min(1).max(120),
    riskLevel: EmailRiskLevelSchema,
    score: z.number().int().min(30),
    reasons: z.array(z.string().min(1).max(200)).max(10),
    suspiciousLinkCount: z.number().int().nonnegative(),
    dangerousAttachmentCount: z.number().int().nonnegative(),
  }),
  DISMISS_EMAIL_ALERTS: z.void(),
  CLEAR_EMAIL_ALERT_LOG: z.void(),
  TRUST_EMAIL_SENDER_DOMAIN: z.object({
    domain: z.string().min(1).max(253),
  }),
  UPDATE_PII_MONITOR_CONFIG: PiiMonitorConfigSchema.omit({
    monitoredIdentities: true,
  }).partial(),
  ADD_MONITORED_IDENTITY: z.object({
    kind: z.enum(['email', 'phone']),
    value: z.string().min(3).max(254),
  }),
  REMOVE_MONITORED_IDENTITY: z.object({
    id: z.string().min(1),
  }),
  REPORT_PII_LEAK: z.object({
    leakType: PiiLeakTypeSchema,
    severity: PiiSeveritySchema,
    source: PiiLeakSourceSchema,
    label: z.string().min(1).max(200),
    redactedPreview: z.string().min(1).max(160),
  }),
  DISMISS_PII_ALERTS: z.void(),
  CLEAR_PII_LEAK_LOG: z.void(),
  TRUST_PII_DOMAIN: z.object({
    domain: z.string().min(1).max(253),
  }),
  DISMISS_ALL_SECURITY_ALERTS: z.void(),
  UNLOCK_SITE_TEMPORARILY: z.object({
    domain: z.string().min(1),
    pathPrefix: z.string().optional(),
    password: z.string().min(1).max(256),
    durationMinutes: z.number().int().min(1).max(240).optional(),
  }),
  REVOKE_SITE_UNLOCK: z.object({
    domain: z.string().min(1),
    pathPrefix: z.string().optional(),
  }),
  RESET_ALL_SETTINGS: z.void(),
  CLEAR_ANALYTICS: z.void(),
  RECORD_ANALYTICS_BATCH: z.object({
    events: z.array(AnalyticsBatchEventSchema),
  }),
  UPDATE_FRICTION_LOCK: z.object({
    pinHash: FrictionLockConfigSchema.shape.pinHash.optional(),
    cooldownSeconds: FrictionLockConfigSchema.shape.cooldownSeconds.optional(),
    phraseLockEnabled: z.boolean().optional(),
  }),
  LOCK_FRICTION_NOW: z.void(),
  START_PIN_RECOVERY: z.void(),
  COMPLETE_PIN_RECOVERY: z.object({
    challengeId: z.string().min(1),
  }),
  START_FRICTION_CHALLENGE: z.object({
    method: ChallengeMethodSchema,
  }),
  VERIFY_FRICTION_UNLOCK: z.object({
    method: UnlockMethodSchema,
    value: z.string().optional(),
    challengeId: z.string().min(1).optional(),
  }),
  START_ZAPPER_MODE: z.object({
    tabId: z.number().int().nonnegative(),
  }),
  OPEN_OPTIONS_PAGE: z.object({
    hash: z
      .string()
      .regex(/^[a-z0-9_-]{1,64}$/i)
      .optional(),
  }),
  EXPORT_CONFIG: z.void(),
  IMPORT_CONFIG: z.object({
    payload: z.unknown(),
  }),
  GET_SYNC_STATUS: z.void(),
  UPDATE_SYNC_CONFIG: z.object({
    enabled: z.boolean().optional(),
    autoSync: z.boolean().optional(),
    deviceLabel: z.string().min(1).max(60).optional(),
  }),
  SYNC_PUSH_NOW: z.void(),
  SYNC_PULL_NOW: z.void(),
  SYNC_CLEAR_REMOTE: z.void(),
} as const;

export type RequestType = keyof typeof RequestPayloadSchemas;

export interface RequestPayloadMap {
  GET_EFFECTIVE_STATE: { platform?: PlatformId };
  SET_MODE: { mode: AppMode };
  SET_PAUSED: { paused: boolean };
  TOGGLE_WHITELIST: {
    platform: PlatformId;
    identifier: string;
    label: string;
    exemptRules?: string[];
  };
  ACTIVATE_PROFILE: { profileId: string };
  UPDATE_RULE: {
    profileId: string;
    platform: PlatformId;
    ruleKey: string;
    enabled: boolean;
  };
  UPSERT_PROFILE: { profile: ContextProfile };
  DELETE_PROFILE: { profileId: string };
  UPSERT_SCHEDULE: { schedule: FocusSchedule };
  DELETE_SCHEDULE: { scheduleId: string };
  UPDATE_SITE_LIMIT: {
    platform: PlatformId;
    dailyLimitMinutes: number;
    enabled: boolean;
  };
  SAVE_KEYWORDS: { keywords: KeywordFilter[] };
  SAVE_WHITELIST: { entries: WhitelistEntry[] };
  SAVE_ZAPPED_ELEMENT: {
    platform: ZappedPlatform;
    hostname: string;
    cssSelector: string;
    label: string;
  };
  SAVE_ZAPPED_ELEMENTS: { entries: ZappedElement[] };
  SAVE_BLOCKLIST: { entries: CustomBlockEntry[] };
  TOGGLE_QUICK_BLOCK_DOMAIN: {
    domain: string;
    blocked: boolean;
    pathPrefix?: string;
    redirectUrl?: string | null;
    label?: string;
  };
  SAVE_DOMAIN_EXCEPTIONS: { entries: DomainExceptionEntry[] };
  TOGGLE_QUICK_DOMAIN_EXCEPTION: {
    domain: string;
    exempted: boolean;
    pathPrefix?: string;
    label?: string;
  };
  TEST_ZAPPED_SELECTOR: {
    platform: ZappedPlatform;
    hostname: string;
    cssSelector: string;
  };
  UPDATE_INTENTIONALITY: { intentionality: IntentionalityConfig };
  UPDATE_BLOCKED_PAGE_APPEARANCE: { appearance: BlockedPageAppearance };
  UPDATE_SITE_ACCESS: {
    enabled?: boolean;
    passwordHash?: string | null;
    useFrictionPinFallback?: boolean;
    defaultUnlockMinutes?: number;
    allowedDurations?: number[];
  };
  UPDATE_WHITELIST_ONLY_MODE: {
    enabled?: boolean;
    allowLocalhost?: boolean;
    redirectUrl?: string | null;
  };
  UPDATE_ADULT_CONTENT_CONFIG: {
    enabled?: boolean;
    blockAdultDomains?: boolean;
    blockAdultTlds?: boolean;
    blockExplicitKeywords?: boolean;
    enforceSafeSearch?: boolean;
    allowExceptions?: boolean;
    blockIncognito?: boolean;
    scanPageContent?: boolean;
    redirectUrl?: string | null;
  };
  REPORT_ADULT_PAGE_DETECTED: {
    url: string;
    score: number;
    signals: string[];
  };
  GET_INCOGNITO_STATUS: void;
  UPDATE_INCOGNITO_BLOCKING_CONFIG: {
    enabled?: boolean;
    mode?: IncognitoBlockingMode;
    blockDuringSchedulesOnly?: boolean;
    warnWhenPermissionMissing?: boolean;
  };
  UPDATE_TAMPER_PROTECTION_CONFIG: {
    enabled?: boolean;
    blockExtensionsPage?: boolean;
    blockDeveloperToolsPages?: boolean;
    onlyWhileLockedOrScheduled?: boolean;
    logTamperAttempts?: boolean;
  };
  CLEAR_TAMPER_LOG: void;
  OPEN_EXTENSION_SETTINGS: void;
  UPDATE_POMODORO_CONFIG: {
    workMinutes?: number;
    shortBreakMinutes?: number;
    longBreakMinutes?: number;
    cyclesBeforeLongBreak?: number;
    autoStartBreaks?: boolean;
    autoStartWork?: boolean;
    focusProfileId?: string | null;
    strictBlockDuringFocus?: boolean;
    pauseBlockingOnBreak?: boolean;
  };
  POMODORO_CONTROL: {
    action: 'START' | 'PAUSE' | 'RESUME' | 'SKIP' | 'STOP';
    workMinutes?: number;
  };
  SET_WEB_USAGE_TRACKING: {
    enabled: boolean;
  };
  UPDATE_TRACKING_MONITOR_CONFIG: {
    enabled?: boolean;
    blockDetectedTrackers?: boolean;
    stripTrackingParams?: boolean;
  };
  GET_TAB_TRACKER_SNAPSHOT: {
    tabId: number;
  };
  CLEAR_TRACKER_LOG: void;
  UPDATE_THREAT_PROTECTION_CONFIG: {
    enabled?: boolean;
    blockPhishing?: boolean;
    blockMalware?: boolean;
    blockCryptominers?: boolean;
    blockScams?: boolean;
    enableHeuristics?: boolean;
    allowExceptions?: boolean;
    showAlerts?: boolean;
  };
  GET_TAB_THREAT_SNAPSHOT: {
    tabId: number;
  };
  DISMISS_THREAT_ALERTS: void;
  CLEAR_THREAT_LOG: void;
  ALLOW_THREAT_DOMAIN_EXCEPTION: {
    domain: string;
  };
  UPDATE_EMAIL_MONITOR_CONFIG: {
    enabled?: boolean;
    showInlineBanner?: boolean;
    scanLinks?: boolean;
    scanAttachments?: boolean;
    detectSpoofing?: boolean;
    trustedSenderDomains?: string[];
  };
  REPORT_SUSPICIOUS_EMAIL: {
    fingerprint: string;
    provider: WebmailProvider;
    senderDomain: string;
    senderMasked: string;
    subjectPreview: string;
    riskLevel: EmailRiskLevel;
    score: number;
    reasons: string[];
    suspiciousLinkCount: number;
    dangerousAttachmentCount: number;
  };
  DISMISS_EMAIL_ALERTS: void;
  CLEAR_EMAIL_ALERT_LOG: void;
  TRUST_EMAIL_SENDER_DOMAIN: {
    domain: string;
  };
  UPDATE_PII_MONITOR_CONFIG: {
    enabled?: boolean;
    showInlineBanner?: boolean;
    scanUrls?: boolean;
    scanForms?: boolean;
    warnInsecureHttp?: boolean;
    trustedDomains?: string[];
  };
  ADD_MONITORED_IDENTITY: {
    kind: 'email' | 'phone';
    value: string;
  };
  REMOVE_MONITORED_IDENTITY: {
    id: string;
  };
  REPORT_PII_LEAK: {
    leakType: PiiLeakType;
    severity: PiiSeverity;
    source: PiiLeakSource;
    label: string;
    redactedPreview: string;
  };
  DISMISS_PII_ALERTS: void;
  CLEAR_PII_LEAK_LOG: void;
  TRUST_PII_DOMAIN: {
    domain: string;
  };
  DISMISS_ALL_SECURITY_ALERTS: void;
  UNLOCK_SITE_TEMPORARILY: {
    domain: string;
    pathPrefix?: string;
    password: string;
    durationMinutes?: number;
  };
  REVOKE_SITE_UNLOCK: {
    domain: string;
    pathPrefix?: string;
  };
  RESET_ALL_SETTINGS: void;
  CLEAR_ANALYTICS: void;
  RECORD_ANALYTICS_BATCH: {
    events: AnalyticsBatchEvent[];
  };
  UPDATE_FRICTION_LOCK: {
    pinHash?: string | null;
    cooldownSeconds?: number;
    phraseLockEnabled?: boolean;
  };
  LOCK_FRICTION_NOW: void;
  START_PIN_RECOVERY: void;
  COMPLETE_PIN_RECOVERY: { challengeId: string };
  START_FRICTION_CHALLENGE: {
    method: ChallengeMethod;
  };
  VERIFY_FRICTION_UNLOCK: {
    method: UnlockMethod;
    value?: string;
    challengeId?: string;
  };
  START_ZAPPER_MODE: { tabId: number };
  OPEN_OPTIONS_PAGE: { hash?: string };
  EXPORT_CONFIG: void;
  IMPORT_CONFIG: { payload: unknown };
  GET_SYNC_STATUS: void;
  UPDATE_SYNC_CONFIG: {
    enabled?: boolean;
    autoSync?: boolean;
    deviceLabel?: string;
  };
  SYNC_PUSH_NOW: void;
  SYNC_PULL_NOW: void;
  SYNC_CLEAR_REMOTE: void;
}

export interface RequestResponseMap {
  GET_EFFECTIVE_STATE: EffectiveState;
  SET_MODE: GlobalSettings;
  SET_PAUSED: GlobalSettings;
  TOGGLE_WHITELIST: { whitelisted: boolean; entries: WhitelistEntry[] };
  ACTIVATE_PROFILE: GlobalSettings;
  UPDATE_RULE: ContextProfile;
  UPSERT_PROFILE: ContextProfile;
  DELETE_PROFILE: void;
  UPSERT_SCHEDULE: FocusSchedule[];
  DELETE_SCHEDULE: FocusSchedule[];
  UPDATE_SITE_LIMIT: DailySiteLimit;
  SAVE_KEYWORDS: KeywordFilter[];
  SAVE_WHITELIST: WhitelistEntry[];
  SAVE_ZAPPED_ELEMENT: ZappedElement;
  SAVE_ZAPPED_ELEMENTS: ZappedElement[];
  SAVE_BLOCKLIST: CustomBlockEntry[];
  TOGGLE_QUICK_BLOCK_DOMAIN: { blocked: boolean; entries: CustomBlockEntry[] };
  SAVE_DOMAIN_EXCEPTIONS: DomainExceptionEntry[];
  TOGGLE_QUICK_DOMAIN_EXCEPTION: {
    exempted: boolean;
    entries: DomainExceptionEntry[];
  };
  TEST_ZAPPED_SELECTOR: {
    valid: boolean;
    openTabsCount: number;
    matchedCount: number;
    error?: string;
  };
  UPDATE_INTENTIONALITY: GlobalSettings;
  UPDATE_BLOCKED_PAGE_APPEARANCE: GlobalSettings;
  UPDATE_SITE_ACCESS: GlobalSettings;
  UPDATE_WHITELIST_ONLY_MODE: GlobalSettings;
  UPDATE_ADULT_CONTENT_CONFIG: GlobalSettings;
  REPORT_ADULT_PAGE_DETECTED: { blocked: boolean; redirectUrl: string | null };
  GET_INCOGNITO_STATUS: {
    allowed: boolean;
    blockIncognitoActive: boolean;
    mode: IncognitoBlockingMode | null;
    effectiveActive: boolean;
  };
  UPDATE_INCOGNITO_BLOCKING_CONFIG: GlobalSettings;
  UPDATE_TAMPER_PROTECTION_CONFIG: GlobalSettings;
  CLEAR_TAMPER_LOG: void;
  OPEN_EXTENSION_SETTINGS: { opened: boolean; manualHint?: string };
  UPDATE_POMODORO_CONFIG: GlobalSettings;
  POMODORO_CONTROL: PomodoroRuntimeState;
  SET_WEB_USAGE_TRACKING: GlobalSettings;
  UPDATE_TRACKING_MONITOR_CONFIG: GlobalSettings;
  GET_TAB_TRACKER_SNAPSHOT: TabTrackerSnapshot | null;
  CLEAR_TRACKER_LOG: void;
  UPDATE_THREAT_PROTECTION_CONFIG: GlobalSettings;
  GET_TAB_THREAT_SNAPSHOT: TabThreatSnapshot | null;
  DISMISS_THREAT_ALERTS: ThreatLog;
  CLEAR_THREAT_LOG: void;
  ALLOW_THREAT_DOMAIN_EXCEPTION: {
    entries: DomainExceptionEntry[];
  };
  UPDATE_EMAIL_MONITOR_CONFIG: GlobalSettings;
  REPORT_SUSPICIOUS_EMAIL: { recorded: boolean; unreadCount: number };
  DISMISS_EMAIL_ALERTS: EmailAlertLog;
  CLEAR_EMAIL_ALERT_LOG: void;
  TRUST_EMAIL_SENDER_DOMAIN: GlobalSettings;
  UPDATE_PII_MONITOR_CONFIG: GlobalSettings;
  ADD_MONITORED_IDENTITY: GlobalSettings;
  REMOVE_MONITORED_IDENTITY: GlobalSettings;
  REPORT_PII_LEAK: { recorded: boolean; unreadCount: number };
  DISMISS_PII_ALERTS: PiiLeakLog;
  CLEAR_PII_LEAK_LOG: void;
  TRUST_PII_DOMAIN: GlobalSettings;
  DISMISS_ALL_SECURITY_ALERTS: { dismissedAt: string };
  UNLOCK_SITE_TEMPORARILY: {
    unlock: TempSiteUnlock;
    activeUnlocks: TempSiteUnlock[];
  };
  REVOKE_SITE_UNLOCK: { activeUnlocks: TempSiteUnlock[] };
  RESET_ALL_SETTINGS: GlobalSettings;
  CLEAR_ANALYTICS: void;
  RECORD_ANALYTICS_BATCH: void;
  UPDATE_FRICTION_LOCK: GlobalSettings;
  LOCK_FRICTION_NOW: GlobalSettings;
  START_PIN_RECOVERY: {
    challengeId: string;
    readyAt: number;
    expiresAt: number;
  };
  COMPLETE_PIN_RECOVERY: {
    unlockedUntil: number;
    settings: GlobalSettings;
  };
  START_FRICTION_CHALLENGE: {
    challengeId: string;
    method: ChallengeMethod;
    phrase: string | null;
    readyAt: number;
    expiresAt: number;
  };
  VERIFY_FRICTION_UNLOCK: { unlockedUntil: number };
  START_ZAPPER_MODE: void;
  OPEN_OPTIONS_PAGE: void;
  EXPORT_CONFIG: FocusLayerExportV1;
  IMPORT_CONFIG: { importedAt: string };
  GET_SYNC_STATUS: SyncStatusSnapshot;
  UPDATE_SYNC_CONFIG: GlobalSettings;
  SYNC_PUSH_NOW: {
    meta: SyncRemoteMeta;
    bytesUsed: number;
    chunkCount: number;
  };
  SYNC_PULL_NOW: {
    meta: SyncRemoteMeta;
    importedAt: string;
  };
  SYNC_CLEAR_REMOTE: void;
}

export interface RequestEnvelope<T extends RequestType = RequestType> {
  kind: 'FL_REQUEST';
  type: T;
  payload: RequestPayloadMap[T];
}

// ---------------------------------------------------------------------------
// Broadcast Events (Background -> Content Scripts & UI)
// ---------------------------------------------------------------------------

export const BroadcastPayloadSchemas = {
  STATE_UPDATED: z.object({
    effectiveState: EffectiveStateSchema,
  }),
  DAILY_LIMIT_REACHED: z.object({
    platform: PlatformIdSchema,
    limitMinutes: z.number().int().min(1).max(1440),
  }),
  SCHEDULE_STATE_CHANGED: z.object({
    activeScheduleName: z.string().min(1).nullable(),
    profileId: z.string().min(1),
  }),
  TOGGLE_ZAPPER_OVERLAY: z.object({
    active: z.boolean(),
  }),
} as const;

export type BroadcastEventType = keyof typeof BroadcastPayloadSchemas;

export interface BroadcastPayloadMap {
  STATE_UPDATED: { effectiveState: EffectiveState };
  DAILY_LIMIT_REACHED: { platform: PlatformId; limitMinutes: number };
  SCHEDULE_STATE_CHANGED: {
    activeScheduleName: string | null;
    profileId: string;
  };
  TOGGLE_ZAPPER_OVERLAY: { active: boolean };
}

export interface BroadcastEnvelope<
  E extends BroadcastEventType = BroadcastEventType,
> {
  kind: 'FL_EVENT';
  type: E;
  payload: BroadcastPayloadMap[E];
}
