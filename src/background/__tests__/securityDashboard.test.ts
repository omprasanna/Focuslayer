import { describe, expect, it } from 'vitest';
import {
  createDefaultEmailAlertLog,
  createDefaultGlobalSettings,
  createDefaultPiiLeakLog,
  createDefaultThreatLog,
  getLocalDateKey,
} from '../../storage/defaults.ts';
import { sha256Hex } from '../../utils/crypto.ts';
import {
  computeSecurityDashboardSummary,
  filterSecurityTimeline,
} from '../securityDashboard.ts';

describe('securityDashboard', () => {
  const fixedNow = new Date(2026, 11, 20, 12, 0, 0);
  const todayKey = getLocalDateKey(fixedNow);

  it('calculates full 100/100 posture when all shields and Friction Lock are enabled', async () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    settings.trackingMonitor = {
      enabled: true,
      blockDetectedTrackers: true,
      stripTrackingParams: true,
    };
    settings.adultContent = {
      enabled: true,
      blockAdultDomains: true,
      blockAdultTlds: true,
      blockExplicitKeywords: true,
      enforceSafeSearch: true,
      allowExceptions: true,
      blockIncognito: false,
      scanPageContent: true,
      redirectUrl: null,
    };
    settings.frictionLock = {
      pinHash: await sha256Hex('1234'),
      cooldownSeconds: 60,
      phraseLockEnabled: false,
      unlockedUntil: null,
    };

    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {},
        threatLog: createDefaultThreatLog(),
        emailAlertLog: createDefaultEmailAlertLog(),
        piiLeakLog: createDefaultPiiLeakLog(),
        webUsage: {},
        incognitoAllowed: true,
      },
      { range: '7d', now: fixedNow },
    );

    expect(summary.postureScore).toBe(100);
    expect(summary.postureStatus).toBe('protected');
    expect(summary.postureLabel).toBe('Protected');
    expect(summary.shields).toHaveLength(6);
    expect(summary.shields.every((s) => s.status === 'active')).toBe(true);
    expect(summary.recommendations).toHaveLength(0);
  });

  it('returns paused posture and resume recommendation when FocusLayer is paused', () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    settings.isPaused = true;

    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {},
        threatLog: createDefaultThreatLog(),
        emailAlertLog: createDefaultEmailAlertLog(),
        piiLeakLog: createDefaultPiiLeakLog(),
        webUsage: {},
      },
      { range: '7d', now: fixedNow },
    );

    expect(summary.postureScore).toBe(0);
    expect(summary.postureStatus).toBe('paused');
    expect(summary.postureLabel).toBe('Paused');
    expect(summary.recommendations[0]?.actionKind).toBe('resume');
    expect(
      summary.shields
        .filter((s) => s.id !== 'friction')
        .every((s) => s.status === 'paused'),
    ).toBe(true);
  });

  it('generates prioritized recommendations for disabled shields, breach hits, incognito permission, and missing lock', () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    settings.threatProtection = {
      ...settings.threatProtection!,
      enabled: false,
    };
    settings.piiMonitor = {
      ...settings.piiMonitor!,
      enabled: false,
    };
    settings.emailMonitor = {
      ...settings.emailMonitor!,
      enabled: false,
    };
    settings.adultContent = {
      ...settings.adultContent!,
      enabled: true,
      blockIncognito: true,
    };

    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {},
        threatLog: createDefaultThreatLog(),
        emailAlertLog: createDefaultEmailAlertLog(),
        piiLeakLog: createDefaultPiiLeakLog(),
        webUsage: {
          [`${todayKey}:dropbox.com`]: {
            id: `${todayKey}:dropbox.com`,
            dateKey: todayKey,
            domain: 'dropbox.com',
            seconds: 60,
            visits: 1,
          },
        },
        incognitoAllowed: false,
      },
      { range: '7d', now: fixedNow },
    );

    const recIds = summary.recommendations.map((r) => r.id);
    expect(recIds).toContain('threats-off');
    expect(recIds).toContain('pii-off');
    expect(recIds).toContain('email-off');
    expect(recIds).toContain('tracking-detect-only');
    expect(recIds).toContain('breach-hits');
    expect(recIds).toContain('incognito-permission');
    expect(recIds).toContain('no-friction-lock');
    expect(summary.kpis.breachAuditHits).toBe(1);
    expect(summary.postureStatus).toBe('at_risk');
  });

  it('merges, sorts newest-first, filters timeline, and builds 7-day activity buckets', () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    const t1 = '2026-12-20T09:00:00.000Z';
    const t2 = '2026-12-20T10:00:00.000Z';
    const t3 = '2026-12-20T11:00:00.000Z';

    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {
          [`${todayKey}:news.example`]: {
            id: `${todayKey}:news.example`,
            dateKey: todayKey,
            siteDomain: 'news.example',
            totalDetections: 4,
            blockedDetections: 2,
            trackingParamsDetected: 1,
            byCategory: {
              advertising: 2,
              analytics: 2,
              social: 0,
              session_replay: 0,
              fingerprinting: 0,
            },
            trackerDomains: ['doubleclick.net'],
          },
        },
        threatLog: {
          events: [
            {
              id: 'th-1',
              timestamp: t1,
              dateKey: todayKey,
              domain: 'phish.example',
              sanitizedUrl: 'https://phish.example/',
              category: 'phishing',
              severity: 'high',
              rule: 'catalog_domain',
              label: 'Phishing domain blocked',
              source: 'navigation',
              action: 'blocked',
            },
          ],
          lastAcknowledgedAt: null,
        },
        emailAlertLog: {
          events: [
            {
              id: 'em-1',
              fingerprint: 'em_1',
              timestamp: t2,
              dateKey: todayKey,
              provider: 'gmail',
              senderDomain: 'spoof.example',
              senderMasked: 'a***@spoof.example',
              subjectPreview: 'Reset password',
              riskLevel: 'medium',
              score: 40,
              reasons: ['Suspicious link'],
              suspiciousLinkCount: 1,
              dangerousAttachmentCount: 0,
            },
          ],
          lastAcknowledgedAt: null,
        },
        piiLeakLog: {
          events: [
            {
              id: 'pii-1',
              fingerprint: 'pii_1',
              timestamp: t3,
              dateKey: todayKey,
              domain: 'pay.example',
              leakType: 'credit_card',
              severity: 'high',
              source: 'clipboard_paste',
              label: 'Card pasted',
              redactedPreview: '****-****-****-4242',
            },
          ],
          lastAcknowledgedAt: null,
        },
        webUsage: {},
      },
      { range: '7d', now: fixedNow },
    );

    expect(summary.totalUnreadAlerts).toBe(3);
    expect(summary.kpis.highSeverityEvents).toBe(2);
    expect(summary.timeline.map((e) => e.kind)).toEqual([
      'pii',
      'email',
      'threat',
    ]);
    expect(summary.dailyActivity).toHaveLength(7);
    const todayBucket = summary.dailyActivity[6];
    expect(todayBucket).toMatchObject({
      dateKey: todayKey,
      threats: 1,
      emails: 1,
      pii: 1,
      trackers: 4,
    });

    expect(
      filterSecurityTimeline(summary.timeline, { kind: 'email' }).map(
        (e) => e.id,
      ),
    ).toEqual(['email:em-1']);
    expect(
      filterSecurityTimeline(summary.timeline, { severity: 'high' }).map(
        (e) => e.kind,
      ),
    ).toEqual(['pii', 'threat']);
  });

  it('bases unread-alerts recommendation severity on unread high-severity events, not acknowledged ones', () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {},
        threatLog: {
          events: [
            {
              id: 'th-acked',
              timestamp: '2026-12-20T08:00:00.000Z',
              dateKey: todayKey,
              domain: 'phish.example',
              sanitizedUrl: 'https://phish.example/',
              category: 'phishing',
              severity: 'high',
              rule: 'catalog_domain',
              label: 'Phishing domain blocked',
              source: 'navigation',
              action: 'blocked',
            },
          ],
          lastAcknowledgedAt: '2026-12-20T09:00:00.000Z',
        },
        emailAlertLog: {
          events: [
            {
              id: 'em-unread-med',
              fingerprint: 'em_med',
              timestamp: '2026-12-20T10:00:00.000Z',
              dateKey: todayKey,
              provider: 'gmail',
              senderDomain: 'spoof.example',
              senderMasked: 'a***@spoof.example',
              subjectPreview: 'Reset password',
              riskLevel: 'medium',
              score: 40,
              reasons: ['Suspicious link'],
              suspiciousLinkCount: 1,
              dangerousAttachmentCount: 0,
            },
          ],
          lastAcknowledgedAt: null,
        },
        piiLeakLog: createDefaultPiiLeakLog(),
        webUsage: {},
      },
      { range: '7d', now: fixedNow },
    );

    const unreadRec = summary.recommendations.find(
      (r) => r.id === 'unread-alerts',
    );
    expect(unreadRec).toBeDefined();
    expect(unreadRec?.severity).toBe('medium');
  });

  it('recommends enabling Incognito access when standalone incognitoBlocking is enabled without permission', () => {
    const settings = createDefaultGlobalSettings(fixedNow.toISOString());
    settings.incognitoBlocking = {
      enabled: true,
      mode: 'enforce_rules',
      blockDuringSchedulesOnly: false,
      warnWhenPermissionMissing: true,
    };
    const summary = computeSecurityDashboardSummary(
      {
        settings,
        trackerLog: {},
        threatLog: createDefaultThreatLog(),
        emailAlertLog: createDefaultEmailAlertLog(),
        piiLeakLog: createDefaultPiiLeakLog(),
        webUsage: {},
        incognitoAllowed: false,
      },
      { range: '7d', now: fixedNow },
    );
    expect(summary.recommendations.map((r) => r.id)).toContain(
      'incognito-permission',
    );
  });
});
