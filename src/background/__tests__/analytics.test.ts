import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { getLocalDateKey } from '../../storage/defaults.ts';
import { createStorageStore } from '../../storage/store.ts';
import {
  computeEmailSecurityReport,
  computeFilteredTwelveWeekReport,
  computeNextMidnightMs,
  computePiiLeakReport,
  computeThreatReport,
  computeTrackerReport,
  computeWebUsageReport,
  createAnalyticsEngine,
} from '../analytics.ts';
import { ALARM_MIDNIGHT_MAINTENANCE } from '../constants.ts';

describe('analyticsEngine', () => {
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(2026, 11, 20, 10, 0, 0));
  });

  it('aggregates ITEMS_HIDDEN and BLOCKED_REDIRECT with configurable weights', async () => {
    const now = new Date(2026, 11, 20, 10, 0, 0);
    const engine = createAnalyticsEngine({
      store,
      weights: { shorts: 60, redirect: 180 },
    });

    await engine.recordItemsHidden('youtube', 'shorts', 3, now);
    await engine.recordItemsHidden('instagram', 'reels', 2, now);
    await engine.recordBlockedRedirect('youtube', 1, now);

    const summary = await engine.getWeeklySummary(now);
    expect(summary.totalHidden).toBe(5);
    expect(summary.totalRedirectsBlocked).toBe(1);
    expect(summary.label).toBe('This week: 5 hidden');
    // 3*60 (custom) + 2*45 (default) + 1*180 (custom) = 450s
    expect(summary.estimatedSecondsReclaimed).toBe(450);
    // byPlatform matches byContentType: hiddenCount + redirectsBlocked (3 hidden + 1 redirect)
    expect(summary.byPlatform.youtube).toBe(4);
    expect(summary.byPlatform.instagram).toBe(2);

    const report = await engine.getTwelveWeekReport(now);
    expect(report.windowDays).toBe(84);
    expect(report.totals.hiddenCount).toBe(5);
    expect(report.totals.redirectsBlocked).toBe(1);
    expect(report.bySite.youtube.redirectsBlocked).toBe(1);
    expect(report.byContentType.shorts.hiddenCount).toBe(3);
    expect(report.byContentType.reels.hiddenCount).toBe(2);
    expect(report.byDay).toHaveLength(1);
  });

  it('runs midnight maintenance: resets daily site limits, prunes >84-day history, and re-arms alarm', async () => {
    const today = new Date(2026, 11, 20, 23, 59, 0);
    const midnight = new Date(2026, 11, 21, 0, 0, 1);

    // Seed site usage on Dec 20
    await store.updateSiteLimit('youtube', 30, true, today);
    await store.incrementSiteUsage('youtube', 900, today);

    // Seed analytics at exactly 84 days ago (kept) and 85 days ago (pruned)
    const day84Ago = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() - 84);
    const day85Ago = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() - 85);
    const key84 = getLocalDateKey(day84Ago);
    const key85 = getLocalDateKey(day85Ago);

    await fakeBrowser.storage.local.set({
      'fl:analytics': {
        [`${key84}:youtube:shorts`]: {
          id: `${key84}:youtube:shorts`,
          dateKey: key84,
          platform: 'youtube',
          contentType: 'shorts',
          hiddenCount: 4,
          redirectsBlocked: 0,
          estimatedSecondsSaved: 180,
        },
        [`${key85}:youtube:shorts`]: {
          id: `${key85}:youtube:shorts`,
          dateKey: key85,
          platform: 'youtube',
          contentType: 'shorts',
          hiddenCount: 9,
          redirectsBlocked: 0,
          estimatedSecondsSaved: 405,
        },
      },
    });

    const engine = createAnalyticsEngine({ store });
    const result = await engine.runMidnightMaintenance(midnight);

    expect(result.limitsReset).toBe(true);
    expect(result.prunedCount).toBe(1);

    const limits = await store.getLimits(midnight);
    expect(limits.youtube.usedSecondsToday).toBe(0);
    expect(limits.youtube.lastResetDate).toBe(getLocalDateKey(midnight));

    const analytics = await store.getAnalytics();
    expect(Object.keys(analytics)).toEqual([`${key84}:youtube:shorts`]);

    const nextAlarm = await fakeBrowser.alarms.get(ALARM_MIDNIGHT_MAINTENANCE);
    expect(nextAlarm?.scheduledTime).toBe(computeNextMidnightMs(midnight));
  });

  it('computes filtered 12-week stacked buckets, site/type breakdowns, and week-over-week delta', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const engine = createAnalyticsEngine({ store });
    const lastWeek = new Date(2026, 11, 11, 12, 0, 0); // 9 days ago (W11)
    const olderWeek = new Date(2026, 10, 10, 12, 0, 0); // 40 days ago (W7)

    await engine.recordItemsHidden('youtube', 'shorts', 6, now);
    await engine.recordItemsHidden('instagram', 'reels', 4, now);
    await engine.recordBlockedRedirect('youtube', 2, now);
    await engine.recordItemsHidden('youtube', 'shorts', 3, lastWeek);
    await engine.recordItemsHidden('reddit', 'ads', 5, olderWeek);

    const analytics = await store.getAnalytics();
    const allReport = computeFilteredTwelveWeekReport(analytics, { now });
    expect(allReport.weeklyBuckets).toHaveLength(12);
    expect(allReport.thisWeekHidden).toBe(10);
    expect(allReport.lastWeekHidden).toBe(3);
    expect(allReport.weekOverWeekDeltaPct).toBe(233);
    expect(allReport.totals.hiddenCount).toBe(18);
    expect(allReport.totals.redirectsBlocked).toBe(2);
    // Newest-first sorting
    expect(allReport.byDay[0]?.dateKey).toBe(getLocalDateKey(now));

    const ytShorts = computeFilteredTwelveWeekReport(analytics, {
      platform: 'youtube',
      contentType: 'shorts',
      now,
    });
    expect(ytShorts.totals.hiddenCount).toBe(9);
    expect(ytShorts.thisWeekHidden).toBe(6);
    expect(ytShorts.lastWeekHidden).toBe(3);
    expect(ytShorts.weekOverWeekDeltaPct).toBe(100);
    // bySite is cross-filtered by contentType only (so youtube shorts appear, reddit ads do not)
    expect(ytShorts.bySite.youtube.hiddenCount).toBe(9);
    expect(ytShorts.bySite.reddit.hiddenCount).toBe(0);
    // byContentType is cross-filtered by platform only (youtube redirects still visible)
    expect(ytShorts.byContentType.redirect.redirectsBlocked).toBe(2);
  });

  it('computes browser-wide usage reports across ranges and prunes >84-day web usage on midnight maintenance', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const threeDaysAgo = new Date(2026, 11, 17, 12, 0, 0);
    const fortyDaysAgo = new Date(2026, 10, 10, 12, 0, 0);
    const expiredDay = new Date(2026, 8, 20, 12, 0, 0); // > 84 days ago

    await store.recordDomainUsage('github.com', 600, true, now);
    await store.recordDomainUsage('youtube.com', 300, true, now);
    await store.recordDomainUsage('github.com', 300, true, threeDaysAgo);
    await store.recordDomainUsage('docs.rs', 900, true, fortyDaysAgo);

    // Inject expired entry directly so recordDomainUsage doesn't prune it yet
    const expiredKey = `${getLocalDateKey(expiredDay)}:old.example`;
    const currUsage = await store.getWebUsage();
    await fakeBrowser.storage.local.set({
      'fl:web_usage': {
        ...currUsage,
        [expiredKey]: {
          id: expiredKey,
          dateKey: getLocalDateKey(expiredDay),
          domain: 'old.example',
          seconds: 120,
          visits: 1,
        },
      },
    });

    const usage = await store.getWebUsage();
    const todayReport = computeWebUsageReport(usage, { range: 'today', now });
    expect(todayReport.totalSeconds).toBe(900);
    expect(todayReport.todaySeconds).toBe(900);
    expect(todayReport.uniqueDomains).toBe(2);
    expect(todayReport.topDomains[0]).toMatchObject({
      domain: 'github.com',
      totalSeconds: 600,
      sharePct: 67,
      platform: null,
    });
    expect(todayReport.topDomains[1]).toMatchObject({
      domain: 'youtube.com',
      totalSeconds: 300,
      sharePct: 33,
      platform: 'youtube',
    });

    const weekReport = computeWebUsageReport(usage, { range: '7d', now });
    expect(weekReport.totalSeconds).toBe(1200);
    expect(weekReport.topDomains[0]?.totalSeconds).toBe(900);

    const eightyFourReport = computeWebUsageReport(usage, { range: '84d', now });
    expect(eightyFourReport.totalSeconds).toBe(2100);
    expect(eightyFourReport.uniqueDomains).toBe(3);

    // Midnight maintenance prunes expired fl:web_usage entries
    const engine = createAnalyticsEngine({ store });
    await engine.runMidnightMaintenance(now);
    expect((await store.getWebUsage())[expiredKey]).toBeUndefined();
  });

  it('computes tracker monitoring reports across categories/sites and prunes expired tracker logs', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const expiredDay = new Date(2026, 8, 20, 12, 0, 0);
    const expiredKey = `${getLocalDateKey(expiredDay)}:old.example`;

    await store.recordTrackerEventsBatch(
      [
        {
          siteDomain: 'news.example.com',
          totalDetections: 5,
          blockedDetections: 2,
          trackingParamsDetected: 3,
          byCategory: {
            advertising: 3,
            analytics: 1,
            social: 1,
            session_replay: 0,
            fingerprinting: 0,
          },
          trackerDomains: ['doubleclick.net', 'google-analytics.com'],
        },
      ],
      now,
    );

    const curr = await store.getTrackerLog();
    await fakeBrowser.storage.local.set({
      'fl:tracker_log': {
        ...curr,
        [expiredKey]: {
          id: expiredKey,
          dateKey: getLocalDateKey(expiredDay),
          siteDomain: 'old.example',
          totalDetections: 10,
          blockedDetections: 0,
          trackingParamsDetected: 0,
          byCategory: {
            advertising: 10,
            analytics: 0,
            social: 0,
            session_replay: 0,
            fingerprinting: 0,
          },
          trackerDomains: ['doubleclick.net'],
        },
      },
    });

    const report = computeTrackerReport(await store.getTrackerLog(), {
      range: '7d',
      now,
    });
    expect(report.totalDetections).toBe(5);
    expect(report.blockedDetections).toBe(2);
    expect(report.trackingParamsDetected).toBe(3);
    expect(report.sitesTracked).toBe(1);
    expect(report.byCategory.advertising).toBe(3);
    expect(report.topSites[0]?.siteDomain).toBe('news.example.com');

    const engine = createAnalyticsEngine({ store });
    await engine.runMidnightMaintenance(now);
    expect((await store.getTrackerLog())[expiredKey]).toBeUndefined();
  });

  it('computes threat reports with unread alerts and prunes expired threat events on midnight maintenance', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const expiredDay = new Date(2026, 8, 20, 12, 0, 0);
    await store.recordThreatEventsBatch(
      [
        {
          id: 't-old',
          timestamp: expiredDay.toISOString(),
          dateKey: getLocalDateKey(expiredDay),
          domain: 'old-scam.example',
          sanitizedUrl: 'https://old-scam.example/',
          category: 'scam',
          severity: 'medium',
          rule: 'catalog_domain',
          label: 'Old scam',
          source: 'navigation',
          action: 'blocked',
        },
        {
          id: 't-new',
          timestamp: now.toISOString(),
          dateKey: getLocalDateKey(now),
          domain: 'phishing.focuslayer.test',
          sanitizedUrl: 'https://phishing.focuslayer.test/login',
          category: 'phishing',
          severity: 'high',
          rule: 'catalog_domain',
          label: 'Known phishing domain',
          source: 'navigation',
          action: 'blocked',
        },
      ],
      now,
    );

    const report = computeThreatReport(await store.getThreatLog(), {
      range: '7d',
      now,
    });
    expect(report.blockedCount).toBe(1);
    expect(report.highSeverityCount).toBe(1);
    expect(report.unreadAlerts).toBe(1);
    expect(report.byCategory.phishing).toBe(1);

    await store.acknowledgeThreatAlerts(now);
    expect(
      computeThreatReport(await store.getThreatLog(), { range: '7d', now })
        .unreadAlerts,
    ).toBe(0);

    const engine = createAnalyticsEngine({ store });
    await engine.runMidnightMaintenance(now);
    expect((await store.getThreatLog()).events.map((e) => e.id)).toEqual([
      't-new',
    ]);
  });

  it('computes suspicious email security reports and prunes >84-day alerts on midnight maintenance', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const expiredDay = new Date(2026, 8, 20, 12, 0, 0);

    await store.recordEmailAlert(
      {
        id: 'em-new',
        fingerprint: 'em-00000002',
        timestamp: now.toISOString(),
        dateKey: getLocalDateKey(now),
        provider: 'outlook',
        senderDomain: 'evil.example',
        senderMasked: 'b***@evil.example',
        subjectPreview: 'Urgent verify',
        riskLevel: 'high',
        score: 80,
        reasons: ['Malicious link detected'],
        suspiciousLinkCount: 1,
        dangerousAttachmentCount: 0,
      },
      now,
    );

    // Inject expired alert directly so midnight maintenance proves pruning
    const currentEmailLog = await store.getEmailAlertLog();
    await fakeBrowser.storage.local.set({
      'fl:email_alert_log': {
        ...currentEmailLog,
        events: [
          ...currentEmailLog.events,
          {
            id: 'em-old',
            fingerprint: 'em-00000001',
            timestamp: expiredDay.toISOString(),
            dateKey: getLocalDateKey(expiredDay),
            provider: 'gmail',
            senderDomain: 'old.example',
            senderMasked: 'a***@old.example',
            subjectPreview: 'Old alert',
            riskLevel: 'medium',
            score: 35,
            reasons: ['Old scam lure'],
            suspiciousLinkCount: 0,
            dangerousAttachmentCount: 0,
          },
        ],
      },
    });

    const report = computeEmailSecurityReport(await store.getEmailAlertLog(), {
      range: '7d',
      now,
    });
    expect(report.totalFlagged).toBe(1);
    expect(report.highRiskCount).toBe(1);
    expect(report.unreadAlerts).toBe(2);
    expect(report.byProvider.outlook).toBe(1);

    await store.acknowledgeEmailAlerts(now);
    expect(
      computeEmailSecurityReport(await store.getEmailAlertLog(), {
        range: '7d',
        now,
      }).unreadAlerts,
    ).toBe(0);

    const engine = createAnalyticsEngine({ store });
    await engine.runMidnightMaintenance(now);
    expect((await store.getEmailAlertLog()).events.map((e) => e.id)).toEqual([
      'em-new',
    ]);
  });

  it('computes PII leak reports and prunes >84-day entries on midnight maintenance', async () => {
    const now = new Date(2026, 11, 20, 12, 0, 0);
    const expiredDay = new Date(2026, 8, 20, 12, 0, 0);

    await store.recordPiiLeak(
      {
        id: 'pii-new',
        fingerprint: 'pii_00000002',
        timestamp: now.toISOString(),
        dateKey: getLocalDateKey(now),
        domain: 'example.com',
        leakType: 'credit_card',
        severity: 'high',
        source: 'clipboard_paste',
        label: 'Payment card number detected',
        redactedPreview: '****-****-****-4242',
      },
      now,
    );

    const currentLog = await store.getPiiLeakLog();
    await fakeBrowser.storage.local.set({
      'fl:pii_leak_log': {
        ...currentLog,
        events: [
          ...currentLog.events,
          {
            id: 'pii-old',
            fingerprint: 'pii_00000001',
            timestamp: expiredDay.toISOString(),
            dateKey: getLocalDateKey(expiredDay),
            domain: 'old.example',
            leakType: 'url_pii',
            severity: 'medium',
            source: 'url',
            label: 'Email exposed in URL',
            redactedPreview: 'email=a***@old.example',
          },
        ],
      },
    });

    const report = computePiiLeakReport(await store.getPiiLeakLog(), {
      range: '7d',
      now,
    });
    expect(report.totalEvents).toBe(1);
    expect(report.highRiskCount).toBe(1);
    expect(report.unreadAlerts).toBe(2);
    expect(report.byType.credit_card).toBe(1);

    await store.acknowledgePiiAlerts(now);
    expect(
      computePiiLeakReport(await store.getPiiLeakLog(), { range: '7d', now })
        .unreadAlerts,
    ).toBe(0);

    const engine = createAnalyticsEngine({ store });
    await engine.runMidnightMaintenance(now);
    expect((await store.getPiiLeakLog()).events.map((e) => e.id)).toEqual([
      'pii-new',
    ]);
  });
});
