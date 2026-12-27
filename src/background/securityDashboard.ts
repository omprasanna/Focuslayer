import {
  createDefaultAdultContentConfig,
  createDefaultEmailMonitorConfig,
  createDefaultIncognitoBlockingConfig,
  createDefaultPiiMonitorConfig,
  createDefaultThreatProtectionConfig,
  createDefaultTrackingMonitorConfig,
  getLocalDateKey,
} from '../storage/defaults.ts';
import type {
  EmailAlertLog,
  GlobalSettings,
  PiiLeakLog,
  ThreatLog,
  TrackerLogMap,
  WebUsageMap,
} from '../types/index.ts';
import {
  auditBreachedDomains,
  type BreachAuditMatch,
} from '../utils/piiSecurity.ts';
import {
  computeEmailSecurityReport,
  computePiiLeakReport,
  computeThreatReport,
  computeTrackerReport,
  type WebUsageRange,
} from './analytics.ts';

export type SecurityPostureStatus =
  | 'protected'
  | 'good'
  | 'attention'
  | 'at_risk'
  | 'paused';

export type SecurityShieldId =
  | 'threats'
  | 'pii'
  | 'email'
  | 'tracking'
  | 'adult'
  | 'friction';

export interface SecurityShieldCard {
  id: SecurityShieldId;
  name: string;
  status: 'active' | 'partial' | 'off' | 'paused';
  enabled: boolean;
  summary: string;
  targetHash: string;
  canQuickToggle: boolean;
}

export interface SecurityRecommendation {
  id: string;
  severity: 'high' | 'medium' | 'info';
  title: string;
  detail: string;
  actionLabel: string;
  targetHash?: string;
  actionKind?: 'resume' | 'open_incognito_settings';
}

export type UnifiedSecurityEventKind = 'threat' | 'email' | 'pii';

export interface UnifiedSecurityEvent {
  id: string;
  kind: UnifiedSecurityEventKind;
  severity: 'high' | 'medium';
  timestamp: string;
  dateKey: string;
  domain: string;
  title: string;
  detail: string;
  badge: string;
  targetHash: 'threats' | 'email' | 'pii';
  isUnread: boolean;
}

export interface SecurityDailyActivityPoint {
  dateKey: string;
  threats: number;
  emails: number;
  pii: number;
  trackers: number;
}

export interface SecurityDashboardSummary {
  range: WebUsageRange;
  startDateKey: string;
  endDateKey: string;
  postureScore: number;
  postureStatus: SecurityPostureStatus;
  postureLabel: string;
  isPaused: boolean;
  totalUnreadAlerts: number;
  kpis: {
    threatsBlocked: number;
    threatsDetected: number;
    trackersDetected: number;
    trackersBlocked: number;
    suspiciousEmails: number;
    piiLeaks: number;
    breachAuditHits: number;
    highSeverityEvents: number;
  };
  shields: SecurityShieldCard[];
  recommendations: SecurityRecommendation[];
  dailyActivity: SecurityDailyActivityPoint[];
  timeline: UnifiedSecurityEvent[];
  breachMatches: BreachAuditMatch[];
}

export interface SecurityDashboardInput {
  settings: GlobalSettings;
  trackerLog: TrackerLogMap;
  threatLog: ThreatLog;
  emailAlertLog: EmailAlertLog;
  piiLeakLog: PiiLeakLog;
  webUsage: WebUsageMap;
  incognitoAllowed?: boolean;
}

function dateKeyDaysAgo(now: Date, daysAgo: number): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - daysAgo);
  return getLocalDateKey(d);
}

function isAfterAck(timestamp: string, ackIso: string | null): boolean {
  const evtMs = Date.parse(timestamp);
  if (Number.isNaN(evtMs)) return false;
  if (!ackIso) return true;
  const ackMs = Date.parse(ackIso);
  if (Number.isNaN(ackMs)) return true;
  return evtMs > ackMs;
}

/**
 * Computes a unified, 100% local-first security posture summary across all
 * FocusLayer protection modules, logs, and the offline breach catalog.
 */
export function computeSecurityDashboardSummary(
  input: SecurityDashboardInput,
  options: { range?: WebUsageRange; now?: Date } = {},
): SecurityDashboardSummary {
  const range: WebUsageRange = options.range ?? '7d';
  const now = options.now ?? new Date();
  const incognitoAllowed = input.incognitoAllowed === true;
  const isPaused = input.settings.isPaused === true;

  const threatConfig =
    input.settings.threatProtection ?? createDefaultThreatProtectionConfig();
  const piiConfig =
    input.settings.piiMonitor ?? createDefaultPiiMonitorConfig();
  const emailConfig =
    input.settings.emailMonitor ?? createDefaultEmailMonitorConfig();
  const trackingConfig =
    input.settings.trackingMonitor ?? createDefaultTrackingMonitorConfig();
  const adultConfig =
    input.settings.adultContent ?? createDefaultAdultContentConfig();
  const incognitoConfig =
    input.settings.incognitoBlocking ?? createDefaultIncognitoBlockingConfig();
  const frictionConfig = input.settings.frictionLock;
  const frictionEnabled =
    frictionConfig.pinHash !== null ||
    frictionConfig.cooldownSeconds > 0 ||
    frictionConfig.phraseLockEnabled;

  const threatReport = computeThreatReport(input.threatLog, { range, now });
  const trackerReport = computeTrackerReport(input.trackerLog, { range, now });
  const emailReport = computeEmailSecurityReport(input.emailAlertLog, {
    range,
    now,
  });
  const piiReport = computePiiLeakReport(input.piiLeakLog, { range, now });

  const visitedDomains = Object.values(input.webUsage).map(
    (entry) => entry.domain,
  );
  const emailDomains = piiConfig.monitoredIdentities
    .filter((item) => item.kind === 'email')
    .map((item) => item.maskedLabel.split('@')[1] ?? '')
    .filter(Boolean);
  const breachMatches = auditBreachedDomains(visitedDomains, emailDomains);

  // --- Posture Score (0..100) ---
  let postureScore = 0;
  if (!isPaused) {
    if (threatConfig.enabled) {
      postureScore += 15;
      if (threatConfig.blockPhishing) postureScore += 2;
      if (threatConfig.blockMalware) postureScore += 2;
      if (threatConfig.blockCryptominers) postureScore += 2;
      if (threatConfig.blockScams) postureScore += 2;
      if (threatConfig.enableHeuristics) postureScore += 2;
    }
    if (piiConfig.enabled) {
      postureScore += 10;
      if (piiConfig.scanUrls) postureScore += 4;
      if (piiConfig.scanForms) postureScore += 3;
      if (piiConfig.warnInsecureHttp) postureScore += 3;
    }
    if (emailConfig.enabled) {
      postureScore += 9;
      if (emailConfig.scanLinks) postureScore += 2;
      if (emailConfig.scanAttachments) postureScore += 2;
      if (emailConfig.detectSpoofing) postureScore += 2;
    }
    if (trackingConfig.enabled) {
      postureScore += 7;
      if (trackingConfig.blockDetectedTrackers) postureScore += 5;
      if (trackingConfig.stripTrackingParams) postureScore += 3;
    }
    if (adultConfig.enabled) {
      postureScore += 10;
      if (adultConfig.enforceSafeSearch) postureScore += 3;
      if (adultConfig.scanPageContent !== false) postureScore += 2;
    }
    if (frictionEnabled) {
      postureScore += 10;
    }
  }
  postureScore = Math.max(0, Math.min(100, postureScore));

  let postureStatus: SecurityPostureStatus;
  let postureLabel: string;
  if (isPaused) {
    postureStatus = 'paused';
    postureLabel = 'Paused';
  } else if (postureScore >= 85) {
    postureStatus = 'protected';
    postureLabel = 'Protected';
  } else if (postureScore >= 65) {
    postureStatus = 'good';
    postureLabel = 'Good';
  } else if (postureScore >= 40) {
    postureStatus = 'attention';
    postureLabel = 'Needs Attention';
  } else {
    postureStatus = 'at_risk';
    postureLabel = 'At Risk';
  }

  // --- Shield Cards ---
  const threatSubCount = [
    threatConfig.blockPhishing,
    threatConfig.blockMalware,
    threatConfig.blockCryptominers,
    threatConfig.blockScams,
    threatConfig.enableHeuristics,
  ].filter(Boolean).length;

  const piiSubCount = [
    piiConfig.scanUrls,
    piiConfig.scanForms,
    piiConfig.warnInsecureHttp,
  ].filter(Boolean).length;

  const emailSubCount = [
    emailConfig.scanLinks,
    emailConfig.scanAttachments,
    emailConfig.detectSpoofing,
  ].filter(Boolean).length;

  const shields: SecurityShieldCard[] = [
    {
      id: 'threats',
      name: 'Threat Protection',
      status: isPaused
        ? 'paused'
        : !threatConfig.enabled
          ? 'off'
          : threatSubCount === 5
            ? 'active'
            : 'partial',
      enabled: threatConfig.enabled,
      summary: threatConfig.enabled
        ? `${threatSubCount}/5 layers · ${threatReport.blockedCount} blocked`
        : 'Phishing & malware blocking is off',
      targetHash: 'threats',
      canQuickToggle: true,
    },
    {
      id: 'pii',
      name: 'PII Leak Guard',
      status: isPaused
        ? 'paused'
        : !piiConfig.enabled
          ? 'off'
          : piiSubCount === 3
            ? 'active'
            : 'partial',
      enabled: piiConfig.enabled,
      summary: piiConfig.enabled
        ? `${piiSubCount}/3 scanners · ${piiConfig.monitoredIdentities.length} hashed IDs`
        : 'Cards, SSNs & secret scanning is off',
      targetHash: 'pii',
      canQuickToggle: true,
    },
    {
      id: 'email',
      name: 'Email Guard',
      status: isPaused
        ? 'paused'
        : !emailConfig.enabled
          ? 'off'
          : emailSubCount === 3
            ? 'active'
            : 'partial',
      enabled: emailConfig.enabled,
      summary: emailConfig.enabled
        ? `${emailSubCount}/3 checks · 5 webmail hosts`
        : 'Webmail phishing scanning is off',
      targetHash: 'email',
      canQuickToggle: true,
    },
    {
      id: 'tracking',
      name: 'Tracking Shield',
      status: isPaused
        ? 'paused'
        : !trackingConfig.enabled
          ? 'off'
          : trackingConfig.blockDetectedTrackers &&
              trackingConfig.stripTrackingParams
            ? 'active'
            : 'partial',
      enabled: trackingConfig.enabled,
      summary: !trackingConfig.enabled
        ? 'Tracker monitoring is off'
        : trackingConfig.blockDetectedTrackers
          ? `Blocking on · ${trackerReport.blockedDetections} blocked`
          : `Detect-only · ${trackerReport.totalDetections} seen`,
      targetHash: 'tracking',
      canQuickToggle: true,
    },
    {
      id: 'adult',
      name: 'Adult Content Filter',
      status: isPaused
        ? 'paused'
        : !adultConfig.enabled
          ? 'off'
          : adultConfig.enforceSafeSearch &&
              adultConfig.scanPageContent !== false
            ? 'active'
            : 'partial',
      enabled: adultConfig.enabled,
      summary: adultConfig.enabled
        ? `${adultConfig.enforceSafeSearch ? 'SafeSearch on' : 'SafeSearch off'}${adultConfig.blockIncognito ? ' · Incognito rule' : ''}`
        : 'NSFW & SafeSearch filter is off',
      targetHash: 'blocklist',
      canQuickToggle: true,
    },
    {
      id: 'friction',
      name: 'Friction Lock',
      status: frictionEnabled
        ? 'active'
        : input.settings.tamperProtection?.enabled
          ? 'partial'
          : 'off',
      enabled: frictionEnabled,
      summary: frictionEnabled
        ? input.settings.tamperProtection?.enabled
          ? 'Anti-bypass lock + Tamper Guard active'
          : 'Anti-bypass protection configured'
        : input.settings.tamperProtection?.enabled
          ? 'Tamper Guard active (add Friction Lock)'
          : 'No PIN, cool-down, or phrase lock',
      targetHash: 'friction',
      canQuickToggle: false,
    },
  ];

  // --- Unified Timeline ---
  const { startDateKey, endDateKey } = threatReport;
  const timeline: UnifiedSecurityEvent[] = [];

  for (const evt of input.threatLog.events) {
    if (evt.dateKey < startDateKey || evt.dateKey > endDateKey) continue;
    timeline.push({
      id: `threat:${evt.id}`,
      kind: 'threat',
      severity: evt.severity,
      timestamp: evt.timestamp,
      dateKey: evt.dateKey,
      domain: evt.domain,
      title: evt.label,
      detail: evt.sanitizedUrl,
      badge: evt.category,
      targetHash: 'threats',
      isUnread: isAfterAck(evt.timestamp, input.threatLog.lastAcknowledgedAt),
    });
  }

  for (const evt of input.emailAlertLog.events) {
    if (evt.dateKey < startDateKey || evt.dateKey > endDateKey) continue;
    timeline.push({
      id: `email:${evt.id}`,
      kind: 'email',
      severity: evt.riskLevel,
      timestamp: evt.timestamp,
      dateKey: evt.dateKey,
      domain: evt.senderDomain || evt.provider,
      title: evt.subjectPreview,
      detail: `${evt.senderMasked} · ${evt.reasons[0] ?? 'Suspicious pattern'}`,
      badge: evt.provider,
      targetHash: 'email',
      isUnread: isAfterAck(
        evt.timestamp,
        input.emailAlertLog.lastAcknowledgedAt,
      ),
    });
  }

  for (const evt of input.piiLeakLog.events) {
    if (evt.dateKey < startDateKey || evt.dateKey > endDateKey) continue;
    timeline.push({
      id: `pii:${evt.id}`,
      kind: 'pii',
      severity: evt.severity,
      timestamp: evt.timestamp,
      dateKey: evt.dateKey,
      domain: evt.domain,
      title: evt.label,
      detail: `${evt.redactedPreview} · ${evt.source}`,
      badge: evt.leakType,
      targetHash: 'pii',
      isUnread: isAfterAck(evt.timestamp, input.piiLeakLog.lastAcknowledgedAt),
    });
  }

  timeline.sort((a, b) => {
    const msA = Date.parse(a.timestamp);
    const msB = Date.parse(b.timestamp);
    if (!Number.isNaN(msA) && !Number.isNaN(msB) && msB !== msA) {
      return msB - msA;
    }
    return b.dateKey.localeCompare(a.dateKey);
  });

  // --- 7-Day Daily Activity (oldest -> newest) ---
  const dailyMap = new Map<string, SecurityDailyActivityPoint>();
  const dailyActivity: SecurityDailyActivityPoint[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const key = dateKeyDaysAgo(now, i);
    const point: SecurityDailyActivityPoint = {
      dateKey: key,
      threats: 0,
      emails: 0,
      pii: 0,
      trackers: 0,
    };
    dailyMap.set(key, point);
    dailyActivity.push(point);
  }

  for (const evt of input.threatLog.events) {
    const bucket = dailyMap.get(evt.dateKey);
    if (bucket) bucket.threats += 1;
  }
  for (const evt of input.emailAlertLog.events) {
    const bucket = dailyMap.get(evt.dateKey);
    if (bucket) bucket.emails += 1;
  }
  for (const evt of input.piiLeakLog.events) {
    const bucket = dailyMap.get(evt.dateKey);
    if (bucket) bucket.pii += 1;
  }
  for (const entry of Object.values(input.trackerLog)) {
    const bucket = dailyMap.get(entry.dateKey);
    if (bucket) bucket.trackers += entry.totalDetections;
  }

  const totalUnreadAlerts =
    threatReport.unreadAlerts +
    emailReport.unreadAlerts +
    piiReport.unreadAlerts;

  const highSeverityEvents =
    threatReport.highSeverityCount +
    emailReport.highRiskCount +
    piiReport.highRiskCount;

  const unreadHighSeverityEvents =
    input.threatLog.events.filter(
      (evt) =>
        evt.severity === 'high' &&
        isAfterAck(evt.timestamp, input.threatLog.lastAcknowledgedAt),
    ).length +
    input.emailAlertLog.events.filter(
      (evt) =>
        evt.riskLevel === 'high' &&
        isAfterAck(evt.timestamp, input.emailAlertLog.lastAcknowledgedAt),
    ).length +
    input.piiLeakLog.events.filter(
      (evt) =>
        evt.severity === 'high' &&
        isAfterAck(evt.timestamp, input.piiLeakLog.lastAcknowledgedAt),
    ).length;

  // --- Recommendations (priority ordered) ---
  const recommendations: SecurityRecommendation[] = [];
  if (isPaused) {
    recommendations.push({
      id: 'paused',
      severity: 'high',
      title: 'FocusLayer protection is paused',
      detail:
        'Real-time threat blocking, tracker defense, email checks, and PII scanning are temporarily suspended.',
      actionLabel: 'Resume Protection',
      actionKind: 'resume',
    });
  }
  if (!threatConfig.enabled) {
    recommendations.push({
      id: 'threats-off',
      severity: 'high',
      title: 'Enable Threat Protection',
      detail:
        'Block phishing, malware, scam domains, and browser cryptominers in real time.',
      actionLabel: 'Configure Threats',
      targetHash: 'threats',
    });
  }
  if (!piiConfig.enabled) {
    recommendations.push({
      id: 'pii-off',
      severity: 'medium',
      title: 'Enable Personal Information Leak Monitoring',
      detail:
        'Warn before pasting cards, SSNs, or API keys or entering passwords on HTTP pages.',
      actionLabel: 'Configure PII Guard',
      targetHash: 'pii',
    });
  }
  if (!emailConfig.enabled) {
    recommendations.push({
      id: 'email-off',
      severity: 'medium',
      title: 'Enable Suspicious Email Monitoring',
      detail:
        'Scan opened webmail messages in memory for spoofing, malicious links, and risky attachments.',
      actionLabel: 'Configure Email Guard',
      targetHash: 'email',
    });
  }
  if (trackingConfig.enabled && !trackingConfig.blockDetectedTrackers) {
    recommendations.push({
      id: 'tracking-detect-only',
      severity: 'info',
      title: 'Switch Tracking Shield to active blocking',
      detail:
        'Online Tracking Monitoring is currently detecting trackers without blocking third-party requests.',
      actionLabel: 'Open Tracking Shield',
      targetHash: 'tracking',
    });
  }
  if (totalUnreadAlerts > 0) {
    recommendations.push({
      id: 'unread-alerts',
      severity: unreadHighSeverityEvents > 0 ? 'high' : 'medium',
      title: `${totalUnreadAlerts} unread security alert${totalUnreadAlerts === 1 ? '' : 's'}`,
      detail:
        'Review recent threats, suspicious emails, and PII warnings in the timeline below.',
      actionLabel: 'Inspect Reports',
      targetHash: 'reports',
    });
  }
  if (breachMatches.length > 0) {
    recommendations.push({
      id: 'breach-hits',
      severity: 'medium',
      title: `${breachMatches.length} offline breach catalog match${breachMatches.length === 1 ? '' : 'es'}`,
      detail:
        'One or more visited sites or monitored email domains appear in the bundled historic breach catalog.',
      actionLabel: 'View Breach Audit',
      targetHash: 'pii',
    });
  }
  if (
    !incognitoAllowed &&
    ((adultConfig.enabled && adultConfig.blockIncognito) ||
      (incognitoConfig.enabled && incognitoConfig.warnWhenPermissionMissing))
  ) {
    recommendations.push({
      id: 'incognito-permission',
      severity: 'medium',
      title: 'Allow Incognito access to enforce Private-Window blocking',
      detail:
        'Browser settings currently prevent FocusLayer from closing or blocking Incognito windows.',
      actionLabel: 'Open Extension Settings',
      actionKind: 'open_incognito_settings',
    });
  }
  if (!frictionEnabled) {
    recommendations.push({
      id: 'no-friction-lock',
      severity: 'info',
      title: 'Add a Friction Lock to prevent tampering',
      detail:
        'Set a local SHA-256 PIN, 60-second cool-down, or 40-character phrase before disabling shields.',
      actionLabel: 'Set Up Friction Lock',
      targetHash: 'friction',
    });
  }

  return {
    range,
    startDateKey,
    endDateKey,
    postureScore,
    postureStatus,
    postureLabel,
    isPaused,
    totalUnreadAlerts,
    kpis: {
      threatsBlocked: threatReport.blockedCount,
      threatsDetected: threatReport.detectedCount,
      trackersDetected: trackerReport.totalDetections,
      trackersBlocked: trackerReport.blockedDetections,
      suspiciousEmails: emailReport.totalFlagged,
      piiLeaks: piiReport.totalEvents,
      breachAuditHits: breachMatches.length,
      highSeverityEvents,
    },
    shields,
    recommendations,
    dailyActivity,
    timeline,
    breachMatches,
  };
}

export function filterSecurityTimeline(
  events: readonly UnifiedSecurityEvent[],
  filters: {
    kind?: 'all' | UnifiedSecurityEventKind;
    severity?: 'all' | 'high' | 'medium';
  } = {},
): UnifiedSecurityEvent[] {
  const kind = filters.kind ?? 'all';
  const severity = filters.severity ?? 'all';
  return events.filter((evt) => {
    if (kind !== 'all' && evt.kind !== kind) return false;
    if (severity !== 'all' && evt.severity !== severity) return false;
    return true;
  });
}
