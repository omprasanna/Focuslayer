import { useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Eye,
  Globe,
  KeyRound,
  MailWarning,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  computeEmailSecurityReport,
  computeFilteredTwelveWeekReport,
  computePiiLeakReport,
  computeThreatReport,
  computeTrackerReport,
  computeWebUsageReport,
  type WebUsageRange,
} from '../../../src/background/analytics.ts';
import {
  auditBreachedDomains,
  checkLocalPasswordHygiene,
} from '../../../src/utils/piiSecurity.ts';
import { Switch } from '../../../src/components/Switch.tsx';
import {
  CONTENT_TYPES,
  PLATFORM_IDS,
  THREAT_CATEGORIES,
  TRACKER_CATEGORIES,
  type AnalyticsMap,
  type ContentType,
  type EmailAlertLog,
  type EmailMonitorConfig,
  type PiiLeakLog,
  type PiiMonitorConfig,
  type PlatformId,
  type ThreatCategory,
  type ThreatLog,
  type ThreatProtectionConfig,
  type TrackerCategory,
  type TrackerLogMap,
  type TrackingMonitorConfig,
  type WebUsageMap,
} from '../../../src/types/index.ts';
import { PLATFORM_DISPLAY_NAMES } from '../tabs.ts';

export interface ReportsTabProps {
  analytics: AnalyticsMap;
  webUsage: WebUsageMap;
  trackerLog: TrackerLogMap;
  threatLog: ThreatLog;
  emailAlertLog: EmailAlertLog;
  piiLeakLog: PiiLeakLog;
  trackBrowserWideUsage: boolean;
  trackingMonitor: TrackingMonitorConfig;
  threatProtection: ThreatProtectionConfig;
  emailMonitor: EmailMonitorConfig;
  piiMonitor: PiiMonitorConfig;
  now: () => Date;
  onClearAnalytics: () => Promise<boolean>;
  onToggleWebUsageTracking: (enabled: boolean) => Promise<boolean>;
  onUpdateTrackingMonitorConfig: (
    patch: Partial<TrackingMonitorConfig>,
  ) => Promise<boolean>;
  onUpdateThreatProtectionConfig: (
    patch: Partial<ThreatProtectionConfig>,
  ) => Promise<boolean>;
  onDismissThreatAlerts: () => Promise<boolean>;
  onClearThreatLog: () => Promise<boolean>;
  onUpdateEmailMonitorConfig: (
    patch: Partial<EmailMonitorConfig>,
  ) => Promise<boolean>;
  onDismissEmailAlerts: () => Promise<boolean>;
  onClearEmailAlertLog: () => Promise<boolean>;
  onTrustEmailSenderDomain: (domain: string) => Promise<boolean>;
  onUpdatePiiMonitorConfig: (
    patch: Partial<Omit<PiiMonitorConfig, 'monitoredIdentities'>>,
  ) => Promise<boolean>;
  onAddMonitoredIdentity: (
    kind: 'email' | 'phone',
    value: string,
  ) => Promise<boolean>;
  onRemoveMonitoredIdentity: (id: string) => Promise<boolean>;
  onDismissPiiAlerts: () => Promise<boolean>;
  onClearPiiLeakLog: () => Promise<boolean>;
  onTrustPiiDomain: (domain: string) => Promise<boolean>;
}

const THREAT_CATEGORY_LABELS: Readonly<Record<ThreatCategory, string>> = {
  phishing: 'Phishing',
  malware: 'Malware',
  cryptominer: 'Cryptominers',
  scam: 'Scams',
};

const TRACKER_CATEGORY_LABELS: Readonly<Record<TrackerCategory, string>> = {
  advertising: 'Advertising',
  analytics: 'Analytics',
  social: 'Social Pixels',
  session_replay: 'Session Replay',
  fingerprinting: 'Fingerprinting',
};

const USAGE_RANGES: ReadonlyArray<{ id: WebUsageRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '84d', label: '12 Weeks' },
];

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

const CONTENT_TYPE_LABELS: Readonly<Record<ContentType, string>> = {
  shorts: 'Shorts',
  reels: 'Reels',
  stories: 'Stories',
  ads: 'Ads & Sponsored',
  recommendations: 'Recommendations',
  keywords: 'Keywords',
  zapped: 'Zapped Elements',
  redirect: 'Redirects',
};

const STACK_SERIES: ReadonlyArray<{
  key: ContentType;
  label: string;
  color: string;
}> = [
  { key: 'shorts', label: 'Shorts', color: '#10b981' },
  { key: 'reels', label: 'Reels', color: '#38bdf8' },
  { key: 'stories', label: 'Stories', color: '#a78bfa' },
  { key: 'ads', label: 'Ads', color: '#f59e0b' },
  { key: 'recommendations', label: 'Recs', color: '#fb7185' },
  { key: 'keywords', label: 'Keywords', color: '#94a3b8' },
  { key: 'zapped', label: 'Zapped', color: '#71717a' },
];

function formatReclaimedTime(seconds: number): string {
  if (seconds <= 0) return '0m';
  if (seconds < 60) return '< 1m';
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

function formatShortDate(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const d = new Date(year, month, day);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ReportsTab({
  analytics,
  webUsage,
  trackerLog,
  threatLog,
  emailAlertLog,
  piiLeakLog,
  trackBrowserWideUsage,
  trackingMonitor,
  threatProtection,
  emailMonitor,
  piiMonitor,
  now,
  onClearAnalytics,
  onToggleWebUsageTracking,
  onUpdateTrackingMonitorConfig,
  onUpdateThreatProtectionConfig,
  onDismissThreatAlerts,
  onClearThreatLog,
  onUpdateEmailMonitorConfig,
  onDismissEmailAlerts,
  onClearEmailAlertLog,
  onTrustEmailSenderDomain,
  onUpdatePiiMonitorConfig,
  onAddMonitoredIdentity,
  onRemoveMonitoredIdentity,
  onDismissPiiAlerts,
  onClearPiiLeakLog,
  onTrustPiiDomain,
}: ReportsTabProps) {
  const siteFilterId = useId();
  const typeFilterId = useId();
  const clearDialogRef = useRef<HTMLDialogElement | null>(null);
  const clearTitleId = useId();

  const [siteFilter, setSiteFilter] = useState<PlatformId | 'all'>('all');
  const [contentFilter, setContentFilter] = useState<ContentType | 'all'>('all');
  const [selectedWeekIndex, setSelectedWeekIndex] = useState<number>(11);
  const [showAllDays, setShowAllDays] = useState(false);
  const [usageRange, setUsageRange] = useState<WebUsageRange>('7d');
  const [showAllDomains, setShowAllDomains] = useState(false);
  const [trustedDomainInput, setTrustedDomainInput] = useState('');
  const [identityKind, setIdentityKind] = useState<'email' | 'phone'>('email');
  const [identityInput, setIdentityInput] = useState('');
  const [passwordCheckInput, setPasswordCheckInput] = useState('');
  const [piiTrustedDomainInput, setPiiTrustedDomainInput] = useState('');

  const usageReport = useMemo(
    () =>
      computeWebUsageReport(webUsage, {
        range: usageRange,
        now: now(),
      }),
    [webUsage, usageRange, now],
  );

  const trackerReport = useMemo(
    () =>
      computeTrackerReport(trackerLog, {
        range: usageRange,
        now: now(),
      }),
    [trackerLog, usageRange, now],
  );

  const threatReport = useMemo(
    () =>
      computeThreatReport(threatLog, {
        range: usageRange,
        now: now(),
      }),
    [threatLog, usageRange, now],
  );

  const emailReport = useMemo(
    () =>
      computeEmailSecurityReport(emailAlertLog, {
        range: usageRange,
        now: now(),
      }),
    [emailAlertLog, usageRange, now],
  );

  const piiReport = useMemo(
    () =>
      computePiiLeakReport(piiLeakLog, {
        range: usageRange,
        now: now(),
      }),
    [piiLeakLog, usageRange, now],
  );

  const breachAuditMatches = useMemo(() => {
    const visitedDomains = Object.values(webUsage).map((entry) => entry.domain);
    const emailDomains = piiMonitor.monitoredIdentities
      .filter((item) => item.kind === 'email')
      .map((item) => item.maskedLabel.split('@')[1] ?? '')
      .filter(Boolean);
    return auditBreachedDomains(visitedDomains, emailDomains);
  }, [webUsage, piiMonitor.monitoredIdentities]);

  const passwordHygiene = useMemo(
    () =>
      passwordCheckInput
        ? checkLocalPasswordHygiene(passwordCheckInput)
        : null,
    [passwordCheckInput],
  );

  const maxDomainSeconds = useMemo(
    () => Math.max(1, usageReport.topDomains[0]?.totalSeconds ?? 1),
    [usageReport.topDomains],
  );
  const visibleDomains = showAllDomains
    ? usageReport.topDomains
    : usageReport.topDomains.slice(0, 10);

  const report = useMemo(
    () =>
      computeFilteredTwelveWeekReport(analytics, {
        platform: siteFilter,
        contentType: contentFilter,
        now: now(),
      }),
    [analytics, siteFilter, contentFilter, now],
  );

  const maxWeeklyTotal = useMemo(() => {
    let max = 0;
    for (const bucket of report.weeklyBuckets) {
      const barVal =
        contentFilter === 'redirect' ? bucket.redirectsBlocked : bucket.totalHidden;
      if (barVal > max) max = barVal;
    }
    return Math.max(1, max);
  }, [report.weeklyBuckets, contentFilter]);

  const maxSiteCount = useMemo(() => {
    let max = 0;
    for (const pid of PLATFORM_IDS) {
      const s = report.bySite[pid];
      const val = s.hiddenCount + s.redirectsBlocked;
      if (val > max) max = val;
    }
    return Math.max(1, max);
  }, [report.bySite]);

  const maxContentTypeCount = useMemo(() => {
    let max = 0;
    for (const ct of CONTENT_TYPES) {
      const entry = report.byContentType[ct];
      const val = entry.hiddenCount + entry.redirectsBlocked;
      if (val > max) max = val;
    }
    return Math.max(1, max);
  }, [report.byContentType]);

  const activeWeek =
    report.weeklyBuckets[selectedWeekIndex] ?? report.weeklyBuckets[11];

  const hasAnyData =
    report.totals.hiddenCount > 0 || report.totals.redirectsBlocked > 0;

  const visibleDays = showAllDays ? report.byDay : report.byDay.slice(0, 14);

  const openClearDialog = () => {
    const dialog = clearDialogRef.current;
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  };

  const closeClearDialog = () => {
    const dialog = clearDialogRef.current;
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      if (dialog.open) dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  };

  const handleConfirmClear = async () => {
    const ok = await onClearAnalytics();
    if (ok) {
      closeClearDialog();
    }
  };

  // Pure SVG chart geometry
  const chartW = 720;
  const chartH = 220;
  const padTop = 18;
  const padBottom = 30;
  const padLeft = 40;
  const padRight = 14;
  const plotW = chartW - padLeft - padRight;
  const plotH = chartH - padTop - padBottom;
  const colW = plotW / 12;
  const barW = Math.min(34, colW * 0.62);

  return (
    <div className="flex flex-col gap-6">
      {/* Header + Filter Bar */}
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">
              12-Week Reports
            </h1>
            <p
              className="mt-1 text-xs leading-relaxed"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Rolling 84-day summary stored 100% locally in your browser. Zero
              telemetry leaves this device.
            </p>
          </div>
          <button
            type="button"
            onClick={openClearDialog}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-error-border)',
              color: 'var(--fl-error)',
            }}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear History</span>
          </button>
        </div>

        <div role="search" className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label
              htmlFor={siteFilterId}
              className="text-[11px] font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Platform
            </label>
            <select
              id={siteFilterId}
              aria-label="Filter by site"
              value={siteFilter}
              onChange={(e) => setSiteFilter(e.target.value as PlatformId | 'all')}
              className="h-8 min-w-[160px] cursor-pointer rounded-md border px-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              <option value="all">All 7 Sites</option>
              {PLATFORM_IDS.map((pid) => (
                <option key={pid} value={pid}>
                  {PLATFORM_DISPLAY_NAMES[pid]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <label
              htmlFor={typeFilterId}
              className="text-[11px] font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Content Type
            </label>
            <select
              id={typeFilterId}
              aria-label="Filter by content type"
              value={contentFilter}
              onChange={(e) =>
                setContentFilter(e.target.value as ContentType | 'all')
              }
              className="h-8 min-w-[170px] cursor-pointer rounded-md border px-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              <option value="all">All Content Types</option>
              {CONTENT_TYPES.map((ct) => (
                <option key={ct} value={ct}>
                  {CONTENT_TYPE_LABELS[ct]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      {/* 4 Summary KPI Cards */}
      <section
        aria-label="Summary Metrics"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <div
          data-fl-kpi="this-week"
          className="flex flex-col gap-1 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <span
            className="text-[11px] font-medium"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Hidden This Week
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span className="tabular-nums text-2xl font-semibold tracking-tight">
              {report.thisWeekHidden.toLocaleString()}
            </span>
            {report.weekOverWeekDeltaPct !== null ? (
              <span
                className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                  color:
                    report.weekOverWeekDeltaPct >= 0
                      ? 'var(--fl-accent)'
                      : 'var(--fl-text-muted)',
                }}
              >
                {report.weekOverWeekDeltaPct >= 0 ? '+' : ''}
                {report.weekOverWeekDeltaPct}% vs last wk
              </span>
            ) : null}
          </div>
        </div>

        <div
          data-fl-kpi="total-12w"
          className="flex flex-col gap-1 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <BarChart3
              className="h-3.5 w-3.5"
              style={{ color: 'var(--fl-text-muted)' }}
              aria-hidden="true"
            />
            <span
              className="text-[11px] font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              12-Week Total Hidden
            </span>
          </div>
          <span className="tabular-nums text-2xl font-semibold tracking-tight">
            {report.totals.hiddenCount.toLocaleString()}
          </span>
        </div>

        <div
          data-fl-kpi="redirects"
          className="flex flex-col gap-1 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <Shield
              className="h-3.5 w-3.5"
              style={{ color: 'var(--fl-text-muted)' }}
              aria-hidden="true"
            />
            <span
              className="text-[11px] font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Blocked Redirects
            </span>
          </div>
          <span className="tabular-nums text-2xl font-semibold tracking-tight">
            {report.totals.redirectsBlocked.toLocaleString()}
          </span>
        </div>

        <div
          data-fl-kpi="time-reclaimed"
          className="flex flex-col gap-1 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <Clock
              className="h-3.5 w-3.5"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <span
              className="text-[11px] font-medium"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Est. Time Reclaimed
            </span>
          </div>
          <span
            className="tabular-nums text-2xl font-semibold tracking-tight"
            style={{ color: 'var(--fl-accent)' }}
          >
            {formatReclaimedTime(report.totals.estimatedSecondsSaved)}
          </span>
        </div>
      </section>

      {/* Pure SVG 12-Week Stacked Bar Chart */}
      <section
        aria-label="12-Week Trend Chart"
        className="flex flex-col gap-3 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <h2 className="text-sm font-semibold">
              12-Week Activity ({formatShortDate(report.startDateKey)} –{' '}
              {formatShortDate(report.endDateKey)})
            </h2>
          </div>

          {activeWeek ? (
            <div
              data-fl-chart-tooltip="true"
              className="tabular-nums rounded border px-2.5 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              {activeWeek.label} ({formatShortDate(activeWeek.startDateKey)} –{' '}
              {formatShortDate(activeWeek.endDateKey)}):{' '}
              <strong>{activeWeek.totalHidden}</strong> hidden ·{' '}
              <strong>{activeWeek.redirectsBlocked}</strong> redirects · ~
              {formatReclaimedTime(activeWeek.estimatedSecondsSaved)}
            </div>
          ) : null}
        </div>

        {!hasAnyData ? (
          <div
            className="flex h-[180px] items-center justify-center rounded-md border border-dashed text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No hidden items recorded for the selected filters yet. Browse a
            supported platform with rules enabled to populate your local report.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              role="img"
              aria-label="12-Week Distractions Hidden Chart"
              className="h-auto w-full min-w-[560px]"
            >
              {/* Horizontal gridlines */}
              {[0, 0.5, 1].map((ratio) => {
                const y = padTop + plotH * (1 - ratio);
                const tickVal = Math.round(maxWeeklyTotal * ratio);
                return (
                  <g key={ratio}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={chartW - padRight}
                      y2={y}
                      stroke="var(--fl-border)"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 3.5}
                      textAnchor="end"
                      fontSize="10"
                      fontFamily="ui-monospace, monospace"
                      fill="var(--fl-text-muted)"
                    >
                      {tickVal}
                    </text>
                  </g>
                );
              })}

              {/* Stacked Weekly Bars */}
              {report.weeklyBuckets.map((bucket, idx) => {
                const cx = padLeft + colW * idx + colW / 2;
                const x = cx - barW / 2;
                const isSelected = idx === selectedWeekIndex;
                let yCursor = padTop + plotH;

                const segments =
                  contentFilter === 'redirect'
                    ? bucket.redirectsBlocked > 0
                      ? [
                          {
                            key: 'redirect',
                            value: bucket.redirectsBlocked,
                            color: '#14b8a6',
                          },
                        ]
                      : []
                    : STACK_SERIES.map((series) => ({
                        key: series.key,
                        value: bucket.byContentType[series.key],
                        color: series.color,
                      })).filter((s) => s.value > 0);

                return (
                  <g
                    key={bucket.label}
                    tabIndex={0}
                    role="button"
                    aria-label={`${bucket.label}: ${bucket.totalHidden} hidden, ${bucket.redirectsBlocked} redirects`}
                    onMouseEnter={() => setSelectedWeekIndex(idx)}
                    onFocus={() => setSelectedWeekIndex(idx)}
                    onClick={() => setSelectedWeekIndex(idx)}
                    style={{ cursor: 'pointer', outline: 'none' }}
                  >
                    <rect
                      x={padLeft + colW * idx + 2}
                      y={padTop}
                      width={colW - 4}
                      height={plotH}
                      rx={4}
                      fill={
                        isSelected
                          ? 'var(--fl-surface-hover)'
                          : 'transparent'
                      }
                      opacity={isSelected ? 0.55 : 0}
                    />
                    {segments.map((seg) => {
                      const h = (seg.value / maxWeeklyTotal) * plotH;
                      yCursor -= h;
                      return (
                        <rect
                          key={seg.key}
                          x={x}
                          y={yCursor}
                          width={barW}
                          height={Math.max(1, h)}
                          fill={seg.color}
                        />
                      );
                    })}
                    <text
                      x={cx}
                      y={chartH - 10}
                      textAnchor="middle"
                      fontSize="10"
                      fontFamily="ui-monospace, monospace"
                      fontWeight={isSelected ? '700' : '400'}
                      fill={
                        isSelected ? 'var(--fl-text)' : 'var(--fl-text-muted)'
                      }
                    >
                      {bucket.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t pt-3 text-[11px]" style={{ borderColor: 'var(--fl-border)', color: 'var(--fl-text-muted)' }}>
          {(contentFilter === 'redirect'
            ? [{ key: 'redirect', label: 'Redirects', color: '#14b8a6' }]
            : STACK_SERIES
          ).map((series) => (
            <div key={series.key} className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ backgroundColor: series.color }}
                aria-hidden="true"
              />
              <span>{series.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom 2-Column Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Breakdown by Platform & Content Type */}
        <div className="flex flex-col gap-5">
          <section
            aria-label="Breakdown by Platform"
            className="flex flex-col gap-3 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <h2 className="text-sm font-semibold">Breakdown by Platform</h2>
            <div className="flex flex-col gap-2.5">
              {PLATFORM_IDS.map((pid) => {
                const entry = report.bySite[pid];
                const total = entry.hiddenCount + entry.redirectsBlocked;
                const pct = Math.round((total / maxSiteCount) * 100);
                const selected = siteFilter === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => setSiteFilter(selected ? 'all' : pid)}
                    className="flex cursor-pointer flex-col gap-1 rounded-md p-1.5 text-left transition-colors"
                    style={{
                      backgroundColor: selected
                        ? 'var(--fl-accent-subtle)'
                        : 'transparent',
                    }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">
                        {PLATFORM_DISPLAY_NAMES[pid]}
                      </span>
                      <span
                        className="tabular-nums font-mono text-[11px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {total.toLocaleString()} · ~
                        {formatReclaimedTime(entry.estimatedSecondsSaved)}
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: 'var(--fl-border)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${total > 0 ? Math.max(3, pct) : 0}%`,
                          backgroundColor: 'var(--fl-accent)',
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-label="Breakdown by Content Type"
            className="flex flex-col gap-3 rounded-lg border p-5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <h2 className="text-sm font-semibold">Breakdown by Content Type</h2>
            <div className="flex flex-col gap-2">
              {CONTENT_TYPES.map((ct) => {
                const entry = report.byContentType[ct];
                const total = entry.hiddenCount + entry.redirectsBlocked;
                const pct = Math.round((total / maxContentTypeCount) * 100);
                const selected = contentFilter === ct;
                const seriesColor =
                  STACK_SERIES.find((s) => s.key === ct)?.color ?? '#14b8a6';
                return (
                  <button
                    key={ct}
                    type="button"
                    onClick={() => setContentFilter(selected ? 'all' : ct)}
                    className="flex cursor-pointer flex-col gap-1 rounded-md p-1 text-left transition-colors"
                    style={{
                      backgroundColor: selected
                        ? 'var(--fl-surface-hover)'
                        : 'transparent',
                    }}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span>{CONTENT_TYPE_LABELS[ct]}</span>
                      <span
                        className="tabular-nums font-mono text-[11px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {total.toLocaleString()}
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: 'var(--fl-border)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${total > 0 ? Math.max(3, pct) : 0}%`,
                          backgroundColor: seriesColor,
                        }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Recent Daily Log Table */}
        <section
          aria-label="Recent Daily Log"
          className="flex flex-col gap-3 rounded-lg border p-5"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Recent Daily Log</h2>
            <span
              className="tabular-nums font-mono text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              {report.byDay.length} active day{report.byDay.length === 1 ? '' : 's'}
            </span>
          </div>

          {report.byDay.length === 0 ? (
            <p
              className="py-8 text-center text-xs"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              No daily entries match your current filter.
            </p>
          ) : (
            <>
              <div
                className="overflow-x-auto rounded-md border"
                style={{ borderColor: 'var(--fl-border)' }}
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr
                      className="border-b text-[10.5px] uppercase tracking-wider"
                      style={{
                        backgroundColor: 'var(--fl-surface-elevated)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      <th scope="col" className="px-3 py-2 font-medium">
                        Date
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">
                        Hidden
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">
                        Redirects
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">
                        Est. Saved
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleDays.map((day, idx) => (
                      <tr
                        key={day.dateKey}
                        className={idx > 0 ? 'border-t' : undefined}
                        style={{ borderColor: 'var(--fl-border)' }}
                      >
                        <td className="tabular-nums px-3 py-2 font-mono">
                          {day.dateKey}
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right font-mono">
                          {day.hiddenCount.toLocaleString()}
                        </td>
                        <td className="tabular-nums px-3 py-2 text-right font-mono">
                          {day.redirectsBlocked.toLocaleString()}
                        </td>
                        <td
                          className="tabular-nums px-3 py-2 text-right font-mono"
                          style={{ color: 'var(--fl-accent)' }}
                        >
                          {formatReclaimedTime(day.estimatedSecondsSaved)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {report.byDay.length > 14 ? (
                <button
                  type="button"
                  onClick={() => setShowAllDays((prev) => !prev)}
                  className="cursor-pointer self-center text-xs font-medium underline underline-offset-2"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {showAllDays
                    ? 'Show recent 14 days'
                    : `Show all ${report.byDay.length} days`}
                </button>
              ) : null}
            </>
          )}
        </section>
      </div>

      {/* Browser-Wide Website Usage Statistics */}
      <section
        aria-label="Browser-Wide Usage Statistics"
        data-fl-web-usage-section="true"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Globe
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Browser-Wide Usage Statistics
              </h2>
              <p
                className="text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Active focused tab time and visits across all websites, stored
                100% locally for 12 rolling weeks.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Usage time range"
              className="flex rounded-md border p-0.5"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
              }}
            >
              {USAGE_RANGES.map((opt) => {
                const selected = usageRange === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setUsageRange(opt.id)}
                    className="h-6 cursor-pointer rounded px-2 text-[11px] font-medium transition-colors"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--fl-segment-active-bg)',
                            color: 'var(--fl-segment-active-text)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: 'var(--fl-text-muted)',
                          }
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span style={{ color: 'var(--fl-text-muted)' }}>Track usage</span>
              <Switch
                checked={trackBrowserWideUsage}
                aria-label="Track browser-wide website usage"
                onChange={(next) => void onToggleWebUsageTracking(next)}
              />
            </div>
          </div>
        </div>

        {/* 4 Compact Usage KPIs */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div
            data-fl-usage-kpi="total-time"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Total Active Time
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {formatDuration(usageReport.totalSeconds)}
            </span>
          </div>
          <div
            data-fl-usage-kpi="today-time"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Today
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {formatDuration(usageReport.todaySeconds)}
            </span>
          </div>
          <div
            data-fl-usage-kpi="unique-sites"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Unique Websites
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {usageReport.uniqueDomains.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-usage-kpi="total-visits"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Total Visits
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {usageReport.totalVisits.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Top Websites Breakdown */}
        {usageReport.topDomains.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-8 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            {trackBrowserWideUsage
              ? 'No browser-wide browsing time recorded for this range yet.'
              : 'Browser-wide usage tracking is currently paused.'}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <h3
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--fl-text-secondary)' }}
            >
              Top Websites
            </h3>
            <ul
              data-fl-top-domains="true"
              className="flex flex-col gap-2"
            >
              {visibleDomains.map((item) => {
                const pct = Math.round(
                  (item.totalSeconds / maxDomainSeconds) * 100,
                );
                return (
                  <li
                    key={item.domain}
                    className="flex flex-col gap-1 rounded-md border px-3 py-2"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                    }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono font-medium">
                          {item.domain}
                        </span>
                        {item.platform ? (
                          <span
                            className="shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-medium"
                            style={{
                              backgroundColor: 'var(--fl-surface)',
                              borderColor: 'var(--fl-border)',
                              color: 'var(--fl-text-muted)',
                            }}
                          >
                            Social
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="tabular-nums shrink-0 font-mono text-[11px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        <strong style={{ color: 'var(--fl-text)' }}>
                          {formatDuration(item.totalSeconds)}
                        </strong>{' '}
                        · {item.visits} visit{item.visits === 1 ? '' : 's'} ·{' '}
                        {item.sharePct}%
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded-full"
                      style={{ backgroundColor: 'var(--fl-border)' }}
                    >
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${item.totalSeconds > 0 ? Math.max(2, pct) : 0}%`,
                          backgroundColor: item.platform
                            ? '#38bdf8'
                            : 'var(--fl-accent)',
                        }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>

            {usageReport.topDomains.length > 10 ? (
              <button
                type="button"
                onClick={() => setShowAllDomains((prev) => !prev)}
                className="cursor-pointer self-center text-xs font-medium underline underline-offset-2"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                {showAllDomains
                  ? 'Show top 10 websites'
                  : `Show all ${usageReport.topDomains.length} sites`}
              </button>
            ) : null}
          </div>
        )}
      </section>

      {/* Online Tracking Monitoring */}
      <section
        id="tracking"
        aria-label="Online Tracking Monitoring"
        data-fl-tracking-section="true"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Eye
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Online Tracking Monitoring
              </h2>
              <p
                className="text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Detects third-party advertising, analytics, social, session-replay,
                and fingerprinting trackers locally with optional DNR blocking.
              </p>
            </div>
          </div>

          <span
            className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium"
            style={{
              backgroundColor:
                trackingMonitor.enabled && trackingMonitor.blockDetectedTrackers
                  ? 'var(--fl-accent-subtle)'
                  : 'var(--fl-surface-elevated)',
              borderColor:
                trackingMonitor.enabled && trackingMonitor.blockDetectedTrackers
                  ? 'var(--fl-accent-border)'
                  : 'var(--fl-border)',
              color:
                trackingMonitor.enabled && trackingMonitor.blockDetectedTrackers
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
            }}
          >
            {!trackingMonitor.enabled
              ? 'Off'
              : trackingMonitor.blockDetectedTrackers
                ? 'Blocking Active'
                : 'Monitoring'}
          </span>
        </div>

        <div
          className="grid grid-cols-1 gap-2.5 rounded-md border p-3 text-xs sm:grid-cols-3"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span>Monitor trackers</span>
            <Switch
              checked={trackingMonitor.enabled}
              aria-label="Enable Online Tracking Monitoring"
              onChange={(next) =>
                void onUpdateTrackingMonitorConfig({ enabled: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Block trackers (DNR)</span>
            <Switch
              checked={trackingMonitor.blockDetectedTrackers}
              aria-label="Block detected third-party trackers"
              onChange={(next) =>
                void onUpdateTrackingMonitorConfig({
                  blockDetectedTrackers: next,
                })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Strip tracking params</span>
            <Switch
              checked={trackingMonitor.stripTrackingParams}
              aria-label="Strip URL tracking parameters"
              onChange={(next) =>
                void onUpdateTrackingMonitorConfig({
                  stripTrackingParams: next,
                })
              }
            />
          </div>
        </div>

        {/* 4 Compact Tracker KPIs */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div
            data-fl-tracker-kpi="detections"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Tracker Requests
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {trackerReport.totalDetections.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-tracker-kpi="blocked"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Blocked Trackers
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{ color: 'var(--fl-accent)' }}
            >
              {trackerReport.blockedDetections.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-tracker-kpi="params"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Tracking Params
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {trackerReport.trackingParamsDetected.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-tracker-kpi="sites"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Sites Tracked
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {trackerReport.sitesTracked.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap gap-2">
          {TRACKER_CATEGORIES.map((cat) => (
            <span
              key={cat}
              className="tabular-nums rounded border px-2 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color:
                  trackerReport.byCategory[cat] > 0
                    ? 'var(--fl-text)'
                    : 'var(--fl-text-muted)',
              }}
            >
              {TRACKER_CATEGORY_LABELS[cat]}:{' '}
              {trackerReport.byCategory[cat].toLocaleString()}
            </span>
          ))}
        </div>

        {/* Top Tracked Sites */}
        {trackerReport.topSites.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-6 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No third-party trackers detected for this range yet.
          </div>
        ) : (
          <ul
            data-fl-tracked-sites="true"
            className="flex flex-col gap-1.5"
          >
            {trackerReport.topSites.slice(0, 8).map((site) => (
              <li
                key={site.siteDomain}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono font-medium">
                    {site.siteDomain}
                  </span>
                  <span
                    className="shrink-0 text-[10.5px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {site.trackerCount} tracker
                    {site.trackerCount === 1 ? '' : 's'}
                  </span>
                </div>
                <span
                  className="tabular-nums shrink-0 font-mono text-[11px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  <strong style={{ color: 'var(--fl-text)' }}>
                    {site.totalDetections}
                  </strong>{' '}
                  req · {site.blockedDetections} blocked ·{' '}
                  {site.trackingParamsDetected} params
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Blocked Threat Monitoring */}
      <section
        id="threats"
        aria-label="Blocked Threat Monitoring"
        data-fl-threat-section="true"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-danger)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">Blocked Threat Monitoring</h2>
              <p
                className="text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Real-time local blocking and alerts for phishing, malware,
                browser cryptominers, and scam websites.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {threatReport.unreadAlerts > 0 ? (
              <button
                type="button"
                onClick={() => void onDismissThreatAlerts()}
                className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--fl-danger-subtle)',
                  borderColor: 'var(--fl-danger-border)',
                  color: 'var(--fl-danger)',
                }}
              >
                Dismiss alerts ({threatReport.unreadAlerts})
              </button>
            ) : null}
            <button
              type="button"
              disabled={threatLog.events.length === 0}
              onClick={() => void onClearThreatLog()}
              className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              Clear Threat Log
            </button>
            <span
              className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium"
              style={{
                backgroundColor: threatProtection.enabled
                  ? 'var(--fl-accent-subtle)'
                  : 'var(--fl-surface-elevated)',
                borderColor: threatProtection.enabled
                  ? 'var(--fl-accent-border)'
                  : 'var(--fl-border)',
                color: threatProtection.enabled
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
            >
              {threatProtection.enabled ? 'Active' : 'Off'}
            </span>
          </div>
        </div>

        <div
          className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-md border p-3 text-xs sm:grid-cols-2 lg:grid-cols-4"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span>Real-time protection</span>
            <Switch
              checked={threatProtection.enabled}
              aria-label="Enable Real-time Threat Protection"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ enabled: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Phishing</span>
            <Switch
              checked={threatProtection.blockPhishing}
              aria-label="Block phishing websites"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ blockPhishing: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Malware</span>
            <Switch
              checked={threatProtection.blockMalware}
              aria-label="Block malware websites"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ blockMalware: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Cryptominers</span>
            <Switch
              checked={threatProtection.blockCryptominers}
              aria-label="Block browser cryptominers"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ blockCryptominers: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Scams</span>
            <Switch
              checked={threatProtection.blockScams}
              aria-label="Block scam websites"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ blockScams: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Local URL heuristics</span>
            <Switch
              checked={threatProtection.enableHeuristics}
              aria-label="Enable local URL threat heuristics"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ enableHeuristics: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Allow exceptions</span>
            <Switch
              checked={threatProtection.allowExceptions}
              aria-label="Allow domain exceptions for threats"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ allowExceptions: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Show threat alerts</span>
            <Switch
              checked={threatProtection.showAlerts}
              aria-label="Show threat alert banner in Popup"
              onChange={(next) =>
                void onUpdateThreatProtectionConfig({ showAlerts: next })
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div
            data-fl-threat-kpi="blocked"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Threats Blocked
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{ color: 'var(--fl-danger)' }}
            >
              {threatReport.blockedCount.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-threat-kpi="high-risk"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              High-Risk Events
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {threatReport.highSeverityCount.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-threat-kpi="unread"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Unread Alerts
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {threatReport.unreadAlerts.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-threat-kpi="domains"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Flagged Domains
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {threatReport.uniqueDomains.toLocaleString()}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {THREAT_CATEGORIES.map((cat) => (
            <span
              key={cat}
              className="tabular-nums rounded border px-2 py-1 font-mono text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color:
                  threatReport.byCategory[cat] > 0
                    ? 'var(--fl-text)'
                    : 'var(--fl-text-muted)',
              }}
            >
              {THREAT_CATEGORY_LABELS[cat]}:{' '}
              {threatReport.byCategory[cat].toLocaleString()}
            </span>
          ))}
        </div>

        {threatReport.recentEvents.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-6 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No malicious websites or cryptominers blocked in this range.
          </div>
        ) : (
          <ul data-fl-threat-events="true" className="flex flex-col gap-1.5">
            {threatReport.recentEvents.slice(0, 12).map((evt) => (
              <li
                key={evt.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{
                      backgroundColor: 'var(--fl-danger-subtle)',
                      borderColor: 'var(--fl-danger-border)',
                      color: 'var(--fl-danger)',
                    }}
                  >
                    {evt.category}
                  </span>
                  <span className="truncate font-mono font-medium">
                    {evt.domain}
                  </span>
                  <span
                    className="truncate text-[11px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.label}
                  </span>
                </div>
                <span
                  className="tabular-nums shrink-0 font-mono text-[10.5px]"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {evt.action} · {evt.dateKey}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Suspicious Email Monitoring */}
      <section
        id="email"
        aria-label="Suspicious Email Monitoring"
        data-fl-email-section="true"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MailWarning
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-warning)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Suspicious Email Monitoring
              </h2>
              <p
                className="text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Scans opened emails in Gmail, Outlook, Yahoo, Proton, and Zoho
                strictly in memory — email bodies are never stored or sent.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {emailReport.unreadAlerts > 0 ? (
              <button
                type="button"
                onClick={() => void onDismissEmailAlerts()}
                className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--fl-warning-subtle)',
                  borderColor: 'var(--fl-warning-border)',
                  color: 'var(--fl-warning)',
                }}
              >
                Dismiss alerts ({emailReport.unreadAlerts})
              </button>
            ) : null}
            <button
              type="button"
              disabled={emailAlertLog.events.length === 0}
              onClick={() => void onClearEmailAlertLog()}
              className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              Clear Email Log
            </button>
            <span
              className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium"
              style={{
                backgroundColor: emailMonitor.enabled
                  ? 'var(--fl-accent-subtle)'
                  : 'var(--fl-surface-elevated)',
                borderColor: emailMonitor.enabled
                  ? 'var(--fl-accent-border)'
                  : 'var(--fl-border)',
                color: emailMonitor.enabled
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
            >
              {emailMonitor.enabled ? 'Active' : 'Off'}
            </span>
          </div>
        </div>

        <div
          className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-md border p-3 text-xs sm:grid-cols-2 lg:grid-cols-3"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span>Monitor webmail</span>
            <Switch
              checked={emailMonitor.enabled}
              aria-label="Enable Suspicious Email Monitoring"
              onChange={(next) =>
                void onUpdateEmailMonitorConfig({ enabled: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Show inline warning banner</span>
            <Switch
              checked={emailMonitor.showInlineBanner}
              aria-label="Show inline email warning banner"
              onChange={(next) =>
                void onUpdateEmailMonitorConfig({ showInlineBanner: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Scan links &amp; mismatches</span>
            <Switch
              checked={emailMonitor.scanLinks}
              aria-label="Scan email links"
              onChange={(next) =>
                void onUpdateEmailMonitorConfig({ scanLinks: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Flag risky attachments</span>
            <Switch
              checked={emailMonitor.scanAttachments}
              aria-label="Flag risky email attachments"
              onChange={(next) =>
                void onUpdateEmailMonitorConfig({ scanAttachments: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Detect sender spoofing</span>
            <Switch
              checked={emailMonitor.detectSpoofing}
              aria-label="Detect email sender spoofing"
              onChange={(next) =>
                void onUpdateEmailMonitorConfig({ detectSpoofing: next })
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div
            data-fl-email-kpi="flagged"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Flagged Emails
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {emailReport.totalFlagged.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-email-kpi="high-risk"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              High-Risk Emails
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{ color: 'var(--fl-danger)' }}
            >
              {emailReport.highRiskCount.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-email-kpi="unread"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Unread Alerts
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {emailReport.unreadAlerts.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-email-kpi="trusted"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Trusted Senders
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {emailMonitor.trustedSenderDomains.length.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Trusted Sender Domains */}
        <div className="flex flex-col gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={trustedDomainInput}
              onChange={(e) => setTrustedDomainInput(e.target.value)}
              placeholder="Trust sender domain (e.g. company.com)"
              aria-label="Trusted email sender domain"
              className="h-8 min-w-[200px] flex-1 rounded-md border px-2.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <button
              type="button"
              onClick={() => {
                const candidate = trustedDomainInput.trim();
                if (!candidate) return;
                void (async () => {
                  const ok = await onTrustEmailSenderDomain(candidate);
                  if (ok) setTrustedDomainInput('');
                })();
              }}
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Add Trusted
            </button>
          </div>
          {emailMonitor.trustedSenderDomains.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {emailMonitor.trustedSenderDomains.map((domain) => (
                <span
                  key={domain}
                  className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                  }}
                >
                  {domain}
                  <button
                    type="button"
                    aria-label={`Remove trusted sender ${domain}`}
                    onClick={() =>
                      void onUpdateEmailMonitorConfig({
                        trustedSenderDomains:
                          emailMonitor.trustedSenderDomains.filter(
                            (d) => d !== domain,
                          ),
                      })
                    }
                    className="cursor-pointer opacity-70 hover:opacity-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {emailReport.recentEvents.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-6 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No suspicious emails detected for this range.
          </div>
        ) : (
          <ul data-fl-email-events="true" className="flex flex-col gap-1.5">
            {emailReport.recentEvents.slice(0, 12).map((evt) => (
              <li
                key={evt.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                      style={{
                        backgroundColor:
                          evt.riskLevel === 'high'
                            ? 'var(--fl-danger-subtle)'
                            : 'var(--fl-warning-subtle)',
                        borderColor:
                          evt.riskLevel === 'high'
                            ? 'var(--fl-danger-border)'
                            : 'var(--fl-warning-border)',
                        color:
                          evt.riskLevel === 'high'
                            ? 'var(--fl-danger)'
                            : 'var(--fl-warning)',
                      }}
                    >
                      {evt.riskLevel}
                    </span>
                    <span className="truncate font-mono font-medium">
                      {evt.senderMasked}
                    </span>
                    <span
                      className="truncate text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {evt.subjectPreview}
                    </span>
                  </div>
                  <span
                    className="truncate text-[11px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.reasons[0] ?? 'Suspicious email pattern'} · {evt.provider}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {evt.senderDomain ? (
                    <button
                      type="button"
                      onClick={() =>
                        void onTrustEmailSenderDomain(evt.senderDomain)
                      }
                      className="h-6 cursor-pointer rounded border px-2 text-[10.5px] font-medium"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-secondary)',
                      }}
                    >
                      Trust domain
                    </button>
                  ) : null}
                  <span
                    className="tabular-nums font-mono text-[10.5px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.dateKey}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Personal Information Leak Monitoring */}
      <section
        id="pii"
        data-fl-pii-section="true"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{
                color:
                  piiReport.unreadAlerts > 0
                    ? 'var(--fl-danger)'
                    : 'var(--fl-accent)',
              }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                Personal Information Leak Monitoring
              </h2>
              <p
                className="text-[11.5px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                Detects exposed cards, SSNs, API keys, URL credentials, and
                insecure HTTP password forms locally — raw values are never
                stored or transmitted.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {piiReport.unreadAlerts > 0 ? (
              <button
                type="button"
                onClick={() => void onDismissPiiAlerts()}
                className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--fl-warning-subtle)',
                  borderColor: 'var(--fl-warning-border)',
                  color: 'var(--fl-warning)',
                }}
              >
                Dismiss alerts ({piiReport.unreadAlerts})
              </button>
            ) : null}
            <button
              type="button"
              disabled={piiLeakLog.events.length === 0}
              onClick={() => void onClearPiiLeakLog()}
              className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              Clear Leak Log
            </button>
            <span
              className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium"
              style={{
                backgroundColor: piiMonitor.enabled
                  ? 'var(--fl-accent-subtle)'
                  : 'var(--fl-surface-elevated)',
                borderColor: piiMonitor.enabled
                  ? 'var(--fl-accent-border)'
                  : 'var(--fl-border)',
                color: piiMonitor.enabled
                  ? 'var(--fl-accent)'
                  : 'var(--fl-text-muted)',
              }}
            >
              {piiMonitor.enabled ? 'Active' : 'Off'}
            </span>
          </div>
        </div>

        <div
          className="grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-md border p-3 text-xs sm:grid-cols-2 lg:grid-cols-3"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span>Monitor PII leaks</span>
            <Switch
              checked={piiMonitor.enabled}
              aria-label="Enable Personal Information Leak Monitoring"
              onChange={(next) =>
                void onUpdatePiiMonitorConfig({ enabled: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Show inline warning banner</span>
            <Switch
              checked={piiMonitor.showInlineBanner}
              aria-label="Show inline PII warning banner"
              onChange={(next) =>
                void onUpdatePiiMonitorConfig({ showInlineBanner: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Scan URLs for secrets</span>
            <Switch
              checked={piiMonitor.scanUrls}
              aria-label="Scan URLs for sensitive data"
              onChange={(next) =>
                void onUpdatePiiMonitorConfig({ scanUrls: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Scan form &amp; paste inputs</span>
            <Switch
              checked={piiMonitor.scanForms}
              aria-label="Scan form and clipboard paste inputs"
              onChange={(next) =>
                void onUpdatePiiMonitorConfig({ scanForms: next })
              }
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Warn HTTP password fields</span>
            <Switch
              checked={piiMonitor.warnInsecureHttp}
              aria-label="Warn on insecure HTTP password fields"
              onChange={(next) =>
                void onUpdatePiiMonitorConfig({ warnInsecureHttp: next })
              }
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div
            data-fl-pii-kpi="events"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Leak Warnings
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {piiReport.totalEvents.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-pii-kpi="high-risk"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              High-Risk Leaks
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{ color: 'var(--fl-danger)' }}
            >
              {piiReport.highRiskCount.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-pii-kpi="unread"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Unread Alerts
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {piiReport.unreadAlerts.toLocaleString()}
            </span>
          </div>
          <div
            data-fl-pii-kpi="breaches"
            className="flex flex-col gap-1 rounded-md border p-3"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <span className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
              Breach Audit Hits
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{
                color:
                  breachAuditMatches.length > 0
                    ? 'var(--fl-warning)'
                    : 'var(--fl-text)',
              }}
            >
              {breachAuditMatches.length.toLocaleString()}
            </span>
          </div>
        </div>

        {/* Monitored Identities (hashed locally with SHA-256) */}
        <div
          className="flex flex-col gap-2.5 rounded-md border p-3 text-xs"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div>
            <h3 className="text-xs font-semibold">
              Monitored Identities (SHA-256 Hashed Locally)
            </h3>
            <p
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Add personal email addresses or phone numbers to get warned if
              they are pasted or typed on untrusted pages. Only a SHA-256 hash
              and masked preview are saved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={identityKind}
              aria-label="Monitored identity type"
              onChange={(e) =>
                setIdentityKind(e.target.value === 'phone' ? 'phone' : 'email')
              }
              className="h-8 rounded-md border px-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            >
              <option value="email">Email</option>
              <option value="phone">Phone</option>
            </select>
            <input
              type="text"
              value={identityInput}
              onChange={(e) => setIdentityInput(e.target.value)}
              placeholder={
                identityKind === 'email'
                  ? 'you@example.com'
                  : '+1 555 234 5678'
              }
              aria-label="Identity value to monitor"
              className="h-8 min-w-[200px] flex-1 rounded-md border px-2.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <button
              type="button"
              onClick={() => {
                const candidate = identityInput.trim();
                if (!candidate) return;
                void (async () => {
                  const ok = await onAddMonitoredIdentity(
                    identityKind,
                    candidate,
                  );
                  if (ok) setIdentityInput('');
                })();
              }}
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Add Identity
            </button>
          </div>
          {piiMonitor.monitoredIdentities.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {piiMonitor.monitoredIdentities.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                  }}
                >
                  <span
                    className="text-[10px] uppercase"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {item.kind}
                  </span>
                  {item.maskedLabel}
                  <button
                    type="button"
                    aria-label={`Remove monitored identity ${item.maskedLabel}`}
                    onClick={() => void onRemoveMonitoredIdentity(item.id)}
                    className="cursor-pointer opacity-70 hover:opacity-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {/* Local Breach Exposure Audit */}
        <div
          className="flex flex-col gap-2 rounded-md border p-3 text-xs"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <h3 className="text-xs font-semibold">
            Local Breach Exposure Audit (Offline Catalog)
          </h3>
          {breachAuditMatches.length === 0 ? (
            <p
              className="text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              None of your locally tracked sites or monitored email domains
              match the bundled historic breach catalog.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {breachAuditMatches.slice(0, 8).map((match) => (
                <li
                  key={match.domain}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-1.5"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                  }}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor:
                            match.severity === 'high'
                              ? 'var(--fl-danger-subtle)'
                              : 'var(--fl-warning-subtle)',
                          borderColor:
                            match.severity === 'high'
                              ? 'var(--fl-danger-border)'
                              : 'var(--fl-warning-border)',
                          color:
                            match.severity === 'high'
                              ? 'var(--fl-danger)'
                              : 'var(--fl-warning)',
                        }}
                      >
                        {match.year}
                      </span>
                      <span className="font-semibold">{match.name}</span>
                      <span
                        className="font-mono text-[11px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {match.matchedDomain}
                      </span>
                    </div>
                    <span
                      className="text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Exposed: {match.exposedData.join(', ')} · {match.summary}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* In-Memory Password Hygiene Check */}
        <div
          className="flex flex-col gap-2 rounded-md border p-3 text-xs"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center gap-1.5">
            <KeyRound
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--fl-text-muted)' }}
              aria-hidden="true"
            />
            <h3 className="text-xs font-semibold">
              Local Password Hygiene Check (In-Memory Only)
            </h3>
          </div>
          <input
            type="password"
            autoComplete="off"
            value={passwordCheckInput}
            onChange={(e) => setPasswordCheckInput(e.target.value)}
            placeholder="Test a password locally (never saved or sent)"
            aria-label="Local password hygiene check input"
            className="h-8 rounded-md border px-2.5 text-xs"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text)',
            }}
          />
          {passwordHygiene ? (
            <div className="flex flex-col gap-1 text-[11px]">
              <div className="flex items-center gap-2">
                <span className="font-semibold">
                  Strength: {passwordHygiene.verdict} ({passwordHygiene.score}/4)
                </span>
                {passwordHygiene.isCommon ? (
                  <span style={{ color: 'var(--fl-danger)' }}>
                    Found in common breached passwords list
                  </span>
                ) : null}
              </div>
              {passwordHygiene.warnings.length > 0 ? (
                <ul
                  className="ml-4 list-disc"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {passwordHygiene.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Trusted Sites */}
        <div className="flex flex-col gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={piiTrustedDomainInput}
              onChange={(e) => setPiiTrustedDomainInput(e.target.value)}
              placeholder="Trust site domain (e.g. bank.com)"
              aria-label="Trusted PII monitoring domain"
              className="h-8 min-w-[200px] flex-1 rounded-md border px-2.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text)',
              }}
            />
            <button
              type="button"
              onClick={() => {
                const candidate = piiTrustedDomainInput.trim();
                if (!candidate) return;
                void (async () => {
                  const ok = await onTrustPiiDomain(candidate);
                  if (ok) setPiiTrustedDomainInput('');
                })();
              }}
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Add Trusted Site
            </button>
          </div>
          {piiMonitor.trustedDomains.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {piiMonitor.trustedDomains.map((domain) => (
                <span
                  key={domain}
                  className="inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                  }}
                >
                  {domain}
                  <button
                    type="button"
                    aria-label={`Remove trusted PII site ${domain}`}
                    onClick={() =>
                      void onUpdatePiiMonitorConfig({
                        trustedDomains: piiMonitor.trustedDomains.filter(
                          (d) => d !== domain,
                        ),
                      })
                    }
                    className="cursor-pointer opacity-70 hover:opacity-100"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>

        {piiReport.recentEvents.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-6 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No personal information leak warnings recorded for this range.
          </div>
        ) : (
          <ul data-fl-pii-events="true" className="flex flex-col gap-1.5">
            {piiReport.recentEvents.slice(0, 12).map((evt) => (
              <li
                key={evt.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface-elevated)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                      style={{
                        backgroundColor:
                          evt.severity === 'high'
                            ? 'var(--fl-danger-subtle)'
                            : 'var(--fl-warning-subtle)',
                        borderColor:
                          evt.severity === 'high'
                            ? 'var(--fl-danger-border)'
                            : 'var(--fl-warning-border)',
                        color:
                          evt.severity === 'high'
                            ? 'var(--fl-danger)'
                            : 'var(--fl-warning)',
                      }}
                    >
                      {evt.severity}
                    </span>
                    <span className="truncate font-mono font-medium">
                      {evt.domain}
                    </span>
                    <span
                      className="truncate font-mono text-[11px]"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      {evt.redactedPreview}
                    </span>
                  </div>
                  <span
                    className="truncate text-[11px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.label} · {evt.source}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onTrustPiiDomain(evt.domain)}
                    className="h-6 cursor-pointer rounded border px-2 text-[10.5px] font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-secondary)',
                    }}
                  >
                    Trust site
                  </button>
                  <span
                    className="tabular-nums font-mono text-[10.5px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.dateKey}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Clear History Confirmation Dialog */}
      <dialog
        ref={clearDialogRef}
        aria-labelledby={clearTitleId}
        className="fl-dialog"
        onCancel={(e) => {
          e.preventDefault();
          closeClearDialog();
        }}
      >
        <div
          className="flex flex-col gap-4 rounded-lg border p-5 shadow-xl"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
            color: 'var(--fl-text)',
          }}
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-error)' }}
              aria-hidden="true"
            />
            <div>
              <h2 id={clearTitleId} className="text-sm font-semibold">
                Clear Analytics History?
              </h2>
              <p
                className="mt-1 text-xs leading-relaxed"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                This permanently removes your local 12-week count history,
                estimated time reclaimed stats, browser-wide usage statistics,
                tracker detection logs, blocked threat logs, suspicious email
                alert logs, and personal information leak logs. Your profiles,
                schedules, limits, and filters will not be affected.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={closeClearDialog}
              className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmClear()}
              className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-error)',
                borderColor: 'var(--fl-error)',
                color: '#ffffff',
              }}
            >
              Confirm Clear
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

export default ReportsTab;
