import { browser } from 'wxt/browser';
import { getLocalDateKey } from '../storage/defaults.ts';
import {
  DEFAULT_TIME_SAVED_WEIGHTS,
  storageStore as defaultStorageStore,
  type StorageStore,
} from '../storage/store.ts';
import {
  ANALYTICS_RETENTION_DAYS,
  CONTENT_TYPES,
  PLATFORM_IDS,
  type AnalyticsBatchEvent,
  type AnalyticsMap,
  type ContentType,
  type EmailAlertEvent,
  type EmailAlertLog,
  type PiiLeakEvent,
  type PiiLeakLog,
  type PiiLeakType,
  type PlatformId,
  type ThreatCategory,
  type ThreatEvent,
  type ThreatLog,
  type TrackerCategory,
  type TrackerCategoryCounts,
  type TrackerLogMap,
  type WebUsageMap,
  type WebmailProvider,
} from '../types/index.ts';
import {
  ALARM_MIDNIGHT_MAINTENANCE,
  resolvePlatformFromUrl,
} from './constants.ts';

export type TimeSavedWeights = Record<ContentType, number>;

export interface WeeklyAnalyticsSummary {
  startDateKey: string;
  endDateKey: string;
  totalHidden: number;
  totalRedirectsBlocked: number;
  estimatedSecondsReclaimed: number;
  estimatedMinutesReclaimed: number;
  label: string;
  byPlatform: Record<PlatformId, number>;
  byContentType: Record<ContentType, number>;
}

export interface DailyAnalyticsBucket {
  dateKey: string;
  hiddenCount: number;
  redirectsBlocked: number;
  estimatedSecondsSaved: number;
}

export interface TwelveWeekAnalyticsReport {
  windowDays: number;
  startDateKey: string;
  endDateKey: string;
  totals: {
    hiddenCount: number;
    redirectsBlocked: number;
    estimatedSecondsSaved: number;
    estimatedMinutesSaved: number;
  };
  byDay: DailyAnalyticsBucket[];
  bySite: Record<PlatformId, { hiddenCount: number; redirectsBlocked: number; estimatedSecondsSaved: number }>;
  byContentType: Record<ContentType, { hiddenCount: number; redirectsBlocked: number; estimatedSecondsSaved: number }>;
}

export interface WeeklyStackedBucket {
  weekIndex: number; // 0 (oldest, W1) .. 11 (newest, W12)
  label: string; // "W1" .. "W12"
  startDateKey: string;
  endDateKey: string;
  totalHidden: number;
  redirectsBlocked: number;
  estimatedSecondsSaved: number;
  byContentType: Record<ContentType, number>;
}

export interface FilteredTwelveWeekReport {
  windowDays: number;
  startDateKey: string;
  endDateKey: string;
  platformFilter: PlatformId | 'all';
  contentTypeFilter: ContentType | 'all';
  thisWeekHidden: number;
  lastWeekHidden: number;
  weekOverWeekDeltaPct: number | null;
  totals: {
    hiddenCount: number;
    redirectsBlocked: number;
    estimatedSecondsSaved: number;
    estimatedMinutesSaved: number;
  };
  weeklyBuckets: WeeklyStackedBucket[];
  byDay: DailyAnalyticsBucket[];
  bySite: Record<PlatformId, { hiddenCount: number; redirectsBlocked: number; estimatedSecondsSaved: number }>;
  byContentType: Record<ContentType, { hiddenCount: number; redirectsBlocked: number; estimatedSecondsSaved: number }>;
}

export interface AnalyticsEngineOptions {
  store?: StorageStore;
  weights?: Partial<TimeSavedWeights>;
}

function createZeroPlatformMap(): Record<PlatformId, number> {
  return {
    youtube: 0,
    facebook: 0,
    instagram: 0,
    x: 0,
    reddit: 0,
    linkedin: 0,
    tiktok: 0,
  };
}

function createZeroContentTypeMap(): Record<ContentType, number> {
  return {
    shorts: 0,
    reels: 0,
    stories: 0,
    ads: 0,
    recommendations: 0,
    keywords: 0,
    zapped: 0,
    redirect: 0,
  };
}

function createEmptySiteTotals() {
  return {
    youtube: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    facebook: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    instagram: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    x: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    reddit: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    linkedin: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    tiktok: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
  };
}

function createEmptyContentTypeTotals() {
  return {
    shorts: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    reels: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    stories: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    ads: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    recommendations: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    keywords: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    zapped: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
    redirect: { hiddenCount: 0, redirectsBlocked: 0, estimatedSecondsSaved: 0 },
  };
}

function dateKeyDaysAgo(now: Date, daysAgo: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - daysAgo);
  return getLocalDateKey(d);
}

/**
 * Returns the epoch ms of the next local midnight (+1 second buffer so alarms
 * always fire cleanly on the new calendar day).
 */
export function computeNextMidnightMs(now: Date = new Date()): number {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
    0,
  ).getTime();
}

export function computeWeeklySummary(
  analytics: AnalyticsMap,
  now: Date = new Date(),
): WeeklyAnalyticsSummary {
  const startDateKey = dateKeyDaysAgo(now, 6);
  const endDateKey = getLocalDateKey(now);
  const byPlatform = createZeroPlatformMap();
  const byContentType = createZeroContentTypeMap();

  let totalHidden = 0;
  let totalRedirectsBlocked = 0;
  let estimatedSecondsReclaimed = 0;

  for (const entry of Object.values(analytics)) {
    if (entry.dateKey < startDateKey || entry.dateKey > endDateKey) continue;
    totalHidden += entry.hiddenCount;
    totalRedirectsBlocked += entry.redirectsBlocked;
    estimatedSecondsReclaimed += entry.estimatedSecondsSaved;
    byPlatform[entry.platform] += entry.hiddenCount + entry.redirectsBlocked;
    byContentType[entry.contentType] += entry.hiddenCount + entry.redirectsBlocked;
  }

  return {
    startDateKey,
    endDateKey,
    totalHidden,
    totalRedirectsBlocked,
    estimatedSecondsReclaimed,
    estimatedMinutesReclaimed: Math.round(estimatedSecondsReclaimed / 60),
    label: `This week: ${totalHidden} hidden`,
    byPlatform,
    byContentType,
  };
}

export function computeTwelveWeekReport(
  analytics: AnalyticsMap,
  now: Date = new Date(),
  windowDays: number = ANALYTICS_RETENTION_DAYS,
): TwelveWeekAnalyticsReport {
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);
  const endDateKey = getLocalDateKey(now);
  const byDayMap = new Map<string, DailyAnalyticsBucket>();
  const bySite = createEmptySiteTotals();
  const byContentType = createEmptyContentTypeTotals();

  let hiddenCount = 0;
  let redirectsBlocked = 0;
  let estimatedSecondsSaved = 0;

  for (const entry of Object.values(analytics)) {
    if (entry.dateKey < startDateKey || entry.dateKey > endDateKey) continue;

    hiddenCount += entry.hiddenCount;
    redirectsBlocked += entry.redirectsBlocked;
    estimatedSecondsSaved += entry.estimatedSecondsSaved;

    const existingDay = byDayMap.get(entry.dateKey) ?? {
      dateKey: entry.dateKey,
      hiddenCount: 0,
      redirectsBlocked: 0,
      estimatedSecondsSaved: 0,
    };
    byDayMap.set(entry.dateKey, {
      dateKey: entry.dateKey,
      hiddenCount: existingDay.hiddenCount + entry.hiddenCount,
      redirectsBlocked: existingDay.redirectsBlocked + entry.redirectsBlocked,
      estimatedSecondsSaved:
        existingDay.estimatedSecondsSaved + entry.estimatedSecondsSaved,
    });

    if (PLATFORM_IDS.includes(entry.platform)) {
      const site = bySite[entry.platform];
      site.hiddenCount += entry.hiddenCount;
      site.redirectsBlocked += entry.redirectsBlocked;
      site.estimatedSecondsSaved += entry.estimatedSecondsSaved;
    }

    if (CONTENT_TYPES.includes(entry.contentType)) {
      const ct = byContentType[entry.contentType];
      ct.hiddenCount += entry.hiddenCount;
      ct.redirectsBlocked += entry.redirectsBlocked;
      ct.estimatedSecondsSaved += entry.estimatedSecondsSaved;
    }
  }

  const byDay = [...byDayMap.values()].sort((a, b) =>
    a.dateKey.localeCompare(b.dateKey),
  );

  return {
    windowDays,
    startDateKey,
    endDateKey,
    totals: {
      hiddenCount,
      redirectsBlocked,
      estimatedSecondsSaved,
      estimatedMinutesSaved: Math.round(estimatedSecondsSaved / 60),
    },
    byDay,
    bySite,
    byContentType,
  };
}

/**
 * Computes a filterable 12-week (84-day) local analytics report with 12 stacked
 * weekly buckets (`W1` oldest .. `W12` newest), week-over-week delta, cross-filtered
 * site & content-type breakdowns, and newest-first daily log rows.
 */
export function computeFilteredTwelveWeekReport(
  analytics: AnalyticsMap,
  options: {
    platform?: PlatformId | 'all';
    contentType?: ContentType | 'all';
    now?: Date;
  } = {},
): FilteredTwelveWeekReport {
  const platformFilter = options.platform ?? 'all';
  const contentTypeFilter = options.contentType ?? 'all';
  const now = options.now ?? new Date();
  const windowDays = ANALYTICS_RETENTION_DAYS; // 84 days = 12 * 7

  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);
  const endDateKey = getLocalDateKey(now);
  const thisWeekStartKey = dateKeyDaysAgo(now, 6);
  const lastWeekStartKey = dateKeyDaysAgo(now, 13);
  const lastWeekEndKey = dateKeyDaysAgo(now, 7);

  const weeklyBuckets: WeeklyStackedBucket[] = [];
  for (let i = 0; i < 12; i += 1) {
    const bucketStartDaysAgo = (12 - i) * 7 - 1;
    const bucketEndDaysAgo = (11 - i) * 7;
    weeklyBuckets.push({
      weekIndex: i,
      label: `W${i + 1}`,
      startDateKey: dateKeyDaysAgo(now, bucketStartDaysAgo),
      endDateKey: dateKeyDaysAgo(now, bucketEndDaysAgo),
      totalHidden: 0,
      redirectsBlocked: 0,
      estimatedSecondsSaved: 0,
      byContentType: createZeroContentTypeMap(),
    });
  }

  const byDayMap = new Map<string, DailyAnalyticsBucket>();
  const bySite = createEmptySiteTotals();
  const byContentType = createEmptyContentTypeTotals();

  let thisWeekHidden = 0;
  let lastWeekHidden = 0;
  let hiddenCount = 0;
  let redirectsBlocked = 0;
  let estimatedSecondsSaved = 0;

  for (const entry of Object.values(analytics)) {
    if (entry.dateKey < startDateKey || entry.dateKey > endDateKey) continue;

    const matchesPlatform =
      platformFilter === 'all' || entry.platform === platformFilter;
    const matchesContentType =
      contentTypeFilter === 'all' || entry.contentType === contentTypeFilter;

    if (matchesContentType && PLATFORM_IDS.includes(entry.platform)) {
      const site = bySite[entry.platform];
      site.hiddenCount += entry.hiddenCount;
      site.redirectsBlocked += entry.redirectsBlocked;
      site.estimatedSecondsSaved += entry.estimatedSecondsSaved;
    }

    if (matchesPlatform && CONTENT_TYPES.includes(entry.contentType)) {
      const ct = byContentType[entry.contentType];
      ct.hiddenCount += entry.hiddenCount;
      ct.redirectsBlocked += entry.redirectsBlocked;
      ct.estimatedSecondsSaved += entry.estimatedSecondsSaved;
    }

    if (!matchesPlatform || !matchesContentType) continue;

    hiddenCount += entry.hiddenCount;
    redirectsBlocked += entry.redirectsBlocked;
    estimatedSecondsSaved += entry.estimatedSecondsSaved;

    if (entry.dateKey >= thisWeekStartKey && entry.dateKey <= endDateKey) {
      thisWeekHidden += entry.hiddenCount;
    } else if (
      entry.dateKey >= lastWeekStartKey &&
      entry.dateKey <= lastWeekEndKey
    ) {
      lastWeekHidden += entry.hiddenCount;
    }

    for (const bucket of weeklyBuckets) {
      if (
        entry.dateKey >= bucket.startDateKey &&
        entry.dateKey <= bucket.endDateKey
      ) {
        bucket.totalHidden += entry.hiddenCount;
        bucket.redirectsBlocked += entry.redirectsBlocked;
        bucket.estimatedSecondsSaved += entry.estimatedSecondsSaved;
        if (CONTENT_TYPES.includes(entry.contentType)) {
          bucket.byContentType[entry.contentType] += entry.hiddenCount;
        }
        break;
      }
    }

    const existingDay = byDayMap.get(entry.dateKey) ?? {
      dateKey: entry.dateKey,
      hiddenCount: 0,
      redirectsBlocked: 0,
      estimatedSecondsSaved: 0,
    };
    byDayMap.set(entry.dateKey, {
      dateKey: entry.dateKey,
      hiddenCount: existingDay.hiddenCount + entry.hiddenCount,
      redirectsBlocked: existingDay.redirectsBlocked + entry.redirectsBlocked,
      estimatedSecondsSaved:
        existingDay.estimatedSecondsSaved + entry.estimatedSecondsSaved,
    });
  }

  const byDay = [...byDayMap.values()].sort((a, b) =>
    b.dateKey.localeCompare(a.dateKey),
  );

  const weekOverWeekDeltaPct =
    lastWeekHidden > 0
      ? Math.round(((thisWeekHidden - lastWeekHidden) / lastWeekHidden) * 100)
      : null;

  return {
    windowDays,
    startDateKey,
    endDateKey,
    platformFilter,
    contentTypeFilter,
    thisWeekHidden,
    lastWeekHidden,
    weekOverWeekDeltaPct,
    totals: {
      hiddenCount,
      redirectsBlocked,
      estimatedSecondsSaved,
      estimatedMinutesSaved: Math.round(estimatedSecondsSaved / 60),
    },
    weeklyBuckets,
    byDay,
    bySite,
    byContentType,
  };
}

export type WebUsageRange = 'today' | '7d' | '30d' | '84d';

export interface DomainUsageSummary {
  domain: string;
  totalSeconds: number;
  visits: number;
  activeDays: number;
  sharePct: number;
  platform: PlatformId | null;
}

export interface DailyUsageBucket {
  dateKey: string;
  totalSeconds: number;
  visits: number;
  uniqueDomains: number;
}

export interface WebUsageReport {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  totalSeconds: number;
  todaySeconds: number;
  totalVisits: number;
  uniqueDomains: number;
  topDomains: DomainUsageSummary[];
  byDay: DailyUsageBucket[];
}

const WEB_USAGE_RANGE_DAYS: Readonly<Record<WebUsageRange, number>> = {
  today: 1,
  '7d': 7,
  '30d': 30,
  '84d': ANALYTICS_RETENTION_DAYS,
};

/**
 * Aggregates local browser-wide website usage across `today`, `7d`, `30d`, or
 * `84d` (12 weeks) windows.
 */
export function computeWebUsageReport(
  webUsage: WebUsageMap,
  options: { range?: WebUsageRange; now?: Date } = {},
): WebUsageReport {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const windowDays = WEB_USAGE_RANGE_DAYS[range];
  const endDateKey = getLocalDateKey(now);
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);

  const byDomainMap = new Map<
    string,
    { totalSeconds: number; visits: number; days: Set<string> }
  >();
  const byDayMap = new Map<
    string,
    { totalSeconds: number; visits: number; domains: Set<string> }
  >();

  let totalSeconds = 0;
  let todaySeconds = 0;
  let totalVisits = 0;

  for (const entry of Object.values(webUsage)) {
    if (entry.dateKey === endDateKey) {
      todaySeconds += entry.seconds;
    }
    if (entry.dateKey < startDateKey || entry.dateKey > endDateKey) continue;

    totalSeconds += entry.seconds;
    totalVisits += entry.visits;

    const existingDomain = byDomainMap.get(entry.domain) ?? {
      totalSeconds: 0,
      visits: 0,
      days: new Set<string>(),
    };
    existingDomain.totalSeconds += entry.seconds;
    existingDomain.visits += entry.visits;
    existingDomain.days.add(entry.dateKey);
    byDomainMap.set(entry.domain, existingDomain);

    const existingDay = byDayMap.get(entry.dateKey) ?? {
      totalSeconds: 0,
      visits: 0,
      domains: new Set<string>(),
    };
    existingDay.totalSeconds += entry.seconds;
    existingDay.visits += entry.visits;
    existingDay.domains.add(entry.domain);
    byDayMap.set(entry.dateKey, existingDay);
  }

  const denom = Math.max(1, totalSeconds);
  const topDomains: DomainUsageSummary[] = [...byDomainMap.entries()]
    .map(([domain, stats]) => ({
      domain,
      totalSeconds: stats.totalSeconds,
      visits: stats.visits,
      activeDays: stats.days.size,
      sharePct:
        totalSeconds > 0
          ? Math.round((stats.totalSeconds / denom) * 100)
          : 0,
      platform: resolvePlatformFromUrl(`https://${domain}/`),
    }))
    .sort((a, b) => {
      if (b.totalSeconds !== a.totalSeconds) {
        return b.totalSeconds - a.totalSeconds;
      }
      if (b.visits !== a.visits) {
        return b.visits - a.visits;
      }
      return a.domain.localeCompare(b.domain);
    });

  const byDay: DailyUsageBucket[] = [...byDayMap.entries()]
    .map(([dateKey, stats]) => ({
      dateKey,
      totalSeconds: stats.totalSeconds,
      visits: stats.visits,
      uniqueDomains: stats.domains.size,
    }))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey));

  return {
    range,
    startDateKey,
    endDateKey,
    totalSeconds,
    todaySeconds,
    totalVisits,
    uniqueDomains: topDomains.length,
    topDomains,
    byDay,
  };
}

export interface TrackerSiteSummary {
  siteDomain: string;
  totalDetections: number;
  blockedDetections: number;
  trackingParamsDetected: number;
  trackerCount: number;
  trackerDomains: string[];
}

export interface TrackerReport {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  totalDetections: number;
  blockedDetections: number;
  trackingParamsDetected: number;
  sitesTracked: number;
  byCategory: TrackerCategoryCounts;
  topSites: TrackerSiteSummary[];
  topTrackerDomains: Array<{ domain: string; sitesCount: number }>;
}

/**
 * Aggregates local third-party tracker detections across `today`, `7d`, `30d`,
 * or `84d` (12 weeks) windows.
 */
export function computeTrackerReport(
  trackerLog: TrackerLogMap,
  options: { range?: WebUsageRange; now?: Date } = {},
): TrackerReport {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const windowDays = WEB_USAGE_RANGE_DAYS[range];
  const endDateKey = getLocalDateKey(now);
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);

  const byCategory: TrackerCategoryCounts = {
    advertising: 0,
    analytics: 0,
    social: 0,
    session_replay: 0,
    fingerprinting: 0,
  };
  const siteMap = new Map<
    string,
    {
      totalDetections: number;
      blockedDetections: number;
      trackingParamsDetected: number;
      trackerDomains: Set<string>;
    }
  >();
  const trackerSites = new Map<string, Set<string>>();

  let totalDetections = 0;
  let blockedDetections = 0;
  let trackingParamsDetected = 0;

  for (const entry of Object.values(trackerLog)) {
    if (entry.dateKey < startDateKey || entry.dateKey > endDateKey) continue;

    totalDetections += entry.totalDetections;
    blockedDetections += entry.blockedDetections;
    trackingParamsDetected += entry.trackingParamsDetected;

    const cats: readonly TrackerCategory[] = [
      'advertising',
      'analytics',
      'social',
      'session_replay',
      'fingerprinting',
    ];
    for (const cat of cats) {
      byCategory[cat] += entry.byCategory[cat];
    }

    const existingSite = siteMap.get(entry.siteDomain) ?? {
      totalDetections: 0,
      blockedDetections: 0,
      trackingParamsDetected: 0,
      trackerDomains: new Set<string>(),
    };
    existingSite.totalDetections += entry.totalDetections;
    existingSite.blockedDetections += entry.blockedDetections;
    existingSite.trackingParamsDetected += entry.trackingParamsDetected;
    for (const td of entry.trackerDomains) {
      existingSite.trackerDomains.add(td);
      let sites = trackerSites.get(td);
      if (!sites) {
        sites = new Set<string>();
        trackerSites.set(td, sites);
      }
      sites.add(entry.siteDomain);
    }
    siteMap.set(entry.siteDomain, existingSite);
  }

  const topSites: TrackerSiteSummary[] = [...siteMap.entries()]
    .map(([siteDomain, stats]) => ({
      siteDomain,
      totalDetections: stats.totalDetections,
      blockedDetections: stats.blockedDetections,
      trackingParamsDetected: stats.trackingParamsDetected,
      trackerCount: stats.trackerDomains.size,
      trackerDomains: [...stats.trackerDomains].sort(),
    }))
    .sort((a, b) => {
      if (b.totalDetections !== a.totalDetections) {
        return b.totalDetections - a.totalDetections;
      }
      if (b.trackingParamsDetected !== a.trackingParamsDetected) {
        return b.trackingParamsDetected - a.trackingParamsDetected;
      }
      return a.siteDomain.localeCompare(b.siteDomain);
    });

  const topTrackerDomains = [...trackerSites.entries()]
    .map(([domain, sites]) => ({ domain, sitesCount: sites.size }))
    .sort((a, b) => {
      if (b.sitesCount !== a.sitesCount) return b.sitesCount - a.sitesCount;
      return a.domain.localeCompare(b.domain);
    });

  return {
    range,
    startDateKey,
    endDateKey,
    totalDetections,
    blockedDetections,
    trackingParamsDetected,
    sitesTracked: topSites.length,
    byCategory,
    topSites,
    topTrackerDomains,
  };
}

export interface ThreatReport {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  totalEvents: number;
  blockedCount: number;
  detectedCount: number;
  highSeverityCount: number;
  unreadAlerts: number;
  uniqueDomains: number;
  byCategory: Record<ThreatCategory, number>;
  topDomains: Array<{
    domain: string;
    category: ThreatCategory;
    count: number;
    blockedCount: number;
  }>;
  recentEvents: ThreatEvent[];
}

/**
 * Aggregates local blocked/detected threat events across `today`, `7d`, `30d`,
 * or `84d` (12 weeks) windows.
 */
export function computeThreatReport(
  threatLog: ThreatLog,
  options: { range?: WebUsageRange; now?: Date } = {},
): ThreatReport {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const windowDays = WEB_USAGE_RANGE_DAYS[range];
  const endDateKey = getLocalDateKey(now);
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);

  const byCategory: Record<ThreatCategory, number> = {
    phishing: 0,
    malware: 0,
    cryptominer: 0,
    scam: 0,
  };
  const domainMap = new Map<
    string,
    { category: ThreatCategory; count: number; blockedCount: number }
  >();
  const filtered: ThreatEvent[] = [];

  let blockedCount = 0;
  let detectedCount = 0;
  let highSeverityCount = 0;
  let unreadAlerts = 0;
  const lastAckMs = threatLog.lastAcknowledgedAt
    ? Date.parse(threatLog.lastAcknowledgedAt)
    : 0;

  for (const event of threatLog.events) {
    const evtMs = Date.parse(event.timestamp);
    if (!Number.isNaN(evtMs) && evtMs > lastAckMs) {
      unreadAlerts += 1;
    }

    if (event.dateKey < startDateKey || event.dateKey > endDateKey) continue;
    filtered.push(event);
    if (event.action === 'blocked') {
      blockedCount += 1;
    } else {
      detectedCount += 1;
    }
    if (event.severity === 'high') {
      highSeverityCount += 1;
    }
    byCategory[event.category] += 1;

    const existing = domainMap.get(event.domain);
    if (existing) {
      existing.count += 1;
      if (event.action === 'blocked') existing.blockedCount += 1;
    } else {
      domainMap.set(event.domain, {
        category: event.category,
        count: 1,
        blockedCount: event.action === 'blocked' ? 1 : 0,
      });
    }
  }

  const topDomains = [...domainMap.entries()]
    .map(([domain, stats]) => ({ domain, ...stats }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.domain.localeCompare(b.domain);
    });

  return {
    range,
    startDateKey,
    endDateKey,
    totalEvents: filtered.length,
    blockedCount,
    detectedCount,
    highSeverityCount,
    unreadAlerts,
    uniqueDomains: topDomains.length,
    byCategory,
    topDomains,
    recentEvents: filtered.slice(0, 25),
  };
}

export interface EmailSecurityReport {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  totalFlagged: number;
  highRiskCount: number;
  mediumRiskCount: number;
  unreadAlerts: number;
  byProvider: Record<WebmailProvider, number>;
  recentEvents: EmailAlertEvent[];
}

/**
 * Aggregates local suspicious email alerts across `today`, `7d`, `30d`, or
 * `84d` (12 weeks) windows.
 */
export function computeEmailSecurityReport(
  log: EmailAlertLog,
  options: { range?: WebUsageRange; now?: Date } = {},
): EmailSecurityReport {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const windowDays = WEB_USAGE_RANGE_DAYS[range];
  const endDateKey = getLocalDateKey(now);
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);

  const byProvider: Record<WebmailProvider, number> = {
    gmail: 0,
    outlook: 0,
    yahoo: 0,
    proton: 0,
    zoho: 0,
  };
  const filtered: EmailAlertEvent[] = [];
  let highRiskCount = 0;
  let mediumRiskCount = 0;
  let unreadAlerts = 0;
  const lastAckMs = log.lastAcknowledgedAt
    ? Date.parse(log.lastAcknowledgedAt)
    : 0;

  for (const event of log.events) {
    const evtMs = Date.parse(event.timestamp);
    if (!Number.isNaN(evtMs) && evtMs > lastAckMs) {
      unreadAlerts += 1;
    }
    if (event.dateKey < startDateKey || event.dateKey > endDateKey) continue;
    filtered.push(event);
    if (event.riskLevel === 'high') {
      highRiskCount += 1;
    } else {
      mediumRiskCount += 1;
    }
    byProvider[event.provider] += 1;
  }

  return {
    range,
    startDateKey,
    endDateKey,
    totalFlagged: filtered.length,
    highRiskCount,
    mediumRiskCount,
    unreadAlerts,
    byProvider,
    recentEvents: filtered.slice(0, 25),
  };
}

export interface PiiLeakReport {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  totalEvents: number;
  highRiskCount: number;
  mediumRiskCount: number;
  unreadAlerts: number;
  byType: Record<PiiLeakType, number>;
  recentEvents: PiiLeakEvent[];
}

/**
 * Aggregates local redacted PII leak alerts across `today`, `7d`, `30d`, or
 * `84d` (12 weeks) windows.
 */
export function computePiiLeakReport(
  log: PiiLeakLog,
  options: { range?: WebUsageRange; now?: Date } = {},
): PiiLeakReport {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const windowDays = WEB_USAGE_RANGE_DAYS[range];
  const endDateKey = getLocalDateKey(now);
  const startDateKey = dateKeyDaysAgo(now, windowDays - 1);

  const byType: Record<PiiLeakType, number> = {
    credit_card: 0,
    ssn: 0,
    api_key: 0,
    private_key: 0,
    insecure_password: 0,
    url_pii: 0,
    monitored_identity: 0,
  };
  const filtered: PiiLeakEvent[] = [];
  let highRiskCount = 0;
  let mediumRiskCount = 0;
  let unreadAlerts = 0;
  const lastAckMs = log.lastAcknowledgedAt
    ? Date.parse(log.lastAcknowledgedAt)
    : 0;

  for (const event of log.events) {
    const evtMs = Date.parse(event.timestamp);
    if (!Number.isNaN(evtMs) && evtMs > lastAckMs) {
      unreadAlerts += 1;
    }
    if (event.dateKey < startDateKey || event.dateKey > endDateKey) continue;
    filtered.push(event);
    if (event.severity === 'high') {
      highRiskCount += 1;
    } else {
      mediumRiskCount += 1;
    }
    byType[event.leakType] += 1;
  }

  return {
    range,
    startDateKey,
    endDateKey,
    totalEvents: filtered.length,
    highRiskCount,
    mediumRiskCount,
    unreadAlerts,
    byType,
    recentEvents: filtered.slice(0, 25),
  };
}

/**
 * 12-week local analytics engine managing `ITEMS_HIDDEN` / `BLOCKED_REDIRECT`
 * aggregation, weighted time-reclaimed heuristics, weekly summaries, and
 * midnight maintenance (daily limit reset + 84-day rolling pruning).
 */
export function createAnalyticsEngine(options: AnalyticsEngineOptions = {}) {
  const store = options.store ?? defaultStorageStore;
  const weights: TimeSavedWeights = {
    ...DEFAULT_TIME_SAVED_WEIGHTS,
    ...options.weights,
  };

  async function recordBatch(
    events: readonly AnalyticsBatchEvent[],
    now: Date = new Date(),
  ): Promise<AnalyticsMap> {
    return store.recordAnalyticsBatch(events, now, weights);
  }

  async function recordItemsHidden(
    platform: PlatformId,
    contentType: ContentType,
    count: number,
    now: Date = new Date(),
  ): Promise<AnalyticsMap> {
    return recordBatch([{ platform, contentType, count }], now);
  }

  async function recordBlockedRedirect(
    platform: PlatformId,
    count: number = 1,
    now: Date = new Date(),
  ): Promise<AnalyticsMap> {
    return recordBatch(
      [{ platform, contentType: 'redirect', count, isRedirect: true }],
      now,
    );
  }

  async function getWeeklySummary(
    now: Date = new Date(),
  ): Promise<WeeklyAnalyticsSummary> {
    const analytics = await store.getAnalytics();
    return computeWeeklySummary(analytics, now);
  }

  async function getTwelveWeekReport(
    now: Date = new Date(),
  ): Promise<TwelveWeekAnalyticsReport> {
    const analytics = await store.getAnalytics();
    return computeTwelveWeekReport(analytics, now);
  }

  async function scheduleMidnightAlarm(now: Date = new Date()): Promise<number> {
    const when = computeNextMidnightMs(now);
    await browser.alarms.create(ALARM_MIDNIGHT_MAINTENANCE, { when });
    return when;
  }

  async function runMidnightMaintenance(now: Date = new Date()): Promise<{
    dateKey: string;
    prunedCount: number;
    limitsReset: true;
    nextAlarmMs: number;
  }> {
    const before = await store.getAnalytics();
    const beforeCount = Object.keys(before).length;

    await store.resetStaleDailyLimits(now);
    const after = await store.pruneExpiredAnalytics(now);
    await store.pruneExpiredWebUsage(now);
    await store.pruneExpiredTrackerLog(now);
    await store.pruneExpiredThreatLog(now);
    await store.pruneExpiredEmailAlertLog(now);
    await store.pruneExpiredPiiLeakLog(now);
    await store.pruneExpiredTamperLog(now);
    const nextAlarmMs = await scheduleMidnightAlarm(now);

    return {
      dateKey: getLocalDateKey(now),
      prunedCount: Math.max(0, beforeCount - Object.keys(after).length),
      limitsReset: true,
      nextAlarmMs,
    };
  }

  return {
    getWeights: () => ({ ...weights }),
    recordBatch,
    recordItemsHidden,
    recordBlockedRedirect,
    getWeeklySummary,
    getTwelveWeekReport,
    scheduleMidnightAlarm,
    runMidnightMaintenance,
  };
}

export type AnalyticsEngine = ReturnType<typeof createAnalyticsEngine>;
