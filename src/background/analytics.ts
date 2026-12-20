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
  type PlatformId,
} from '../types/index.ts';
import { ALARM_MIDNIGHT_MAINTENANCE } from './constants.ts';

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
