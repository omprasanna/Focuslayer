import type {
  AnalyticsMap,
  ContextProfile,
  CustomBlockEntry,
  DailySiteLimitsMap,
  DomainExceptionEntry,
  EmailAlertLog,
  FocusSchedule,
  GlobalSettings,
  KeywordFilter,
  PiiLeakLog,
  TamperLog,
  ThreatLog,
  TrackerLogMap,
  WebUsageMap,
  WhitelistEntry,
  ZappedElement,
} from './domain.ts';

export const CURRENT_SCHEMA_VERSION = 1 as const;
export const ANALYTICS_RETENTION_DAYS = 84 as const;

export const STORAGE_KEYS = {
  SETTINGS: 'fl:settings',
  PROFILES: 'fl:profiles',
  SCHEDULES: 'fl:schedules',
  LIMITS: 'fl:limits',
  KEYWORDS: 'fl:keywords',
  WHITELIST: 'fl:whitelist',
  ZAPPED: 'fl:zapped',
  BLOCKLIST: 'fl:blocklist',
  DOMAIN_EXCEPTIONS: 'fl:domain_exceptions',
  ANALYTICS: 'fl:analytics',
  WEB_USAGE: 'fl:web_usage',
  TRACKER_LOG: 'fl:tracker_log',
  THREAT_LOG: 'fl:threat_log',
  EMAIL_ALERT_LOG: 'fl:email_alert_log',
  PII_LEAK_LOG: 'fl:pii_leak_log',
  TAMPER_LOG: 'fl:tamper_log',
} as const;

export type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS];

export interface StorageSchemaMap {
  [STORAGE_KEYS.SETTINGS]: GlobalSettings;
  [STORAGE_KEYS.PROFILES]: Record<string, ContextProfile>;
  [STORAGE_KEYS.SCHEDULES]: FocusSchedule[];
  [STORAGE_KEYS.LIMITS]: DailySiteLimitsMap;
  [STORAGE_KEYS.KEYWORDS]: KeywordFilter[];
  [STORAGE_KEYS.WHITELIST]: WhitelistEntry[];
  [STORAGE_KEYS.ZAPPED]: ZappedElement[];
  [STORAGE_KEYS.BLOCKLIST]: CustomBlockEntry[];
  [STORAGE_KEYS.DOMAIN_EXCEPTIONS]: DomainExceptionEntry[];
  [STORAGE_KEYS.ANALYTICS]: AnalyticsMap;
  [STORAGE_KEYS.WEB_USAGE]: WebUsageMap;
  [STORAGE_KEYS.TRACKER_LOG]: TrackerLogMap;
  [STORAGE_KEYS.THREAT_LOG]: ThreatLog;
  [STORAGE_KEYS.EMAIL_ALERT_LOG]: EmailAlertLog;
  [STORAGE_KEYS.PII_LEAK_LOG]: PiiLeakLog;
  [STORAGE_KEYS.TAMPER_LOG]: TamperLog;
}

export const SUPPORTED_HOST_PATTERNS = [
  '*://*.youtube.com/*',
  '*://*.facebook.com/*',
  '*://*.instagram.com/*',
  '*://*.x.com/*',
  '*://*.twitter.com/*',
  '*://*.reddit.com/*',
  '*://*.linkedin.com/*',
  '*://*.tiktok.com/*',
] as const;
