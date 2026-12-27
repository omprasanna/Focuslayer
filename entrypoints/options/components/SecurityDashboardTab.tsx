import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Eye,
  Lock,
  MailWarning,
  Shield,
  ShieldAlert,
  ShieldBan,
  ShieldCheck,
} from 'lucide-react';
import type { WebUsageRange } from '../../../src/background/analytics.ts';
import {
  computeSecurityDashboardSummary,
  filterSecurityTimeline,
  type SecurityShieldCard,
  type UnifiedSecurityEventKind,
} from '../../../src/background/securityDashboard.ts';
import { Switch } from '../../../src/components/Switch.tsx';
import type {
  AdultContentConfig,
  EmailAlertLog,
  EmailMonitorConfig,
  GlobalSettings,
  PiiLeakLog,
  PiiMonitorConfig,
  ThreatLog,
  ThreatProtectionConfig,
  TrackerLogMap,
  TrackingMonitorConfig,
  WebUsageMap,
} from '../../../src/types/index.ts';

export interface SecurityDashboardTabProps {
  settings: GlobalSettings;
  trackerLog: TrackerLogMap;
  threatLog: ThreatLog;
  emailAlertLog: EmailAlertLog;
  piiLeakLog: PiiLeakLog;
  webUsage: WebUsageMap;
  incognitoAllowed: boolean;
  now: () => Date;
  onNavigateHash: (hash: string) => void;
  onResumeProtection: () => Promise<boolean>;
  onDismissAllAlerts: () => Promise<boolean>;
  onOpenExtensionSettings: () => Promise<void>;
  onUpdateThreatProtectionConfig: (
    patch: Partial<ThreatProtectionConfig>,
  ) => Promise<boolean>;
  onUpdatePiiMonitorConfig: (
    patch: Partial<Omit<PiiMonitorConfig, 'monitoredIdentities'>>,
  ) => Promise<boolean>;
  onUpdateEmailMonitorConfig: (
    patch: Partial<EmailMonitorConfig>,
  ) => Promise<boolean>;
  onUpdateTrackingMonitorConfig: (
    patch: Partial<TrackingMonitorConfig>,
  ) => Promise<boolean>;
  onUpdateAdultContentConfig: (
    patch: Partial<AdultContentConfig>,
  ) => Promise<boolean>;
}

const RANGES: ReadonlyArray<{ id: WebUsageRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: '84d', label: '12 Weeks' },
];

const TIMELINE_KINDS: ReadonlyArray<{
  id: 'all' | UnifiedSecurityEventKind;
  label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'threat', label: 'Threats' },
  { id: 'email', label: 'Emails' },
  { id: 'pii', label: 'PII Leaks' },
];

function getShieldIcon(id: SecurityShieldCard['id']) {
  switch (id) {
    case 'threats':
      return ShieldAlert;
    case 'pii':
      return ShieldCheck;
    case 'email':
      return MailWarning;
    case 'tracking':
      return Eye;
    case 'adult':
      return ShieldBan;
    case 'friction':
      return Lock;
  }
}

function getPostureAccentColor(
  status: 'protected' | 'good' | 'attention' | 'at_risk' | 'paused',
): string {
  switch (status) {
    case 'protected':
      return 'var(--fl-accent)';
    case 'good':
      return 'var(--fl-accent)';
    case 'attention':
      return 'var(--fl-warning)';
    case 'at_risk':
      return 'var(--fl-danger)';
    case 'paused':
      return 'var(--fl-text-muted)';
  }
}

function formatShortDay(dateKey: string): string {
  const parts = dateKey.split('-');
  if (parts.length !== 3) return dateKey;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function SecurityDashboardTab({
  settings,
  trackerLog,
  threatLog,
  emailAlertLog,
  piiLeakLog,
  webUsage,
  incognitoAllowed,
  now,
  onNavigateHash,
  onResumeProtection,
  onDismissAllAlerts,
  onOpenExtensionSettings,
  onUpdateThreatProtectionConfig,
  onUpdatePiiMonitorConfig,
  onUpdateEmailMonitorConfig,
  onUpdateTrackingMonitorConfig,
  onUpdateAdultContentConfig,
}: SecurityDashboardTabProps) {
  const [range, setRange] = useState<WebUsageRange>('7d');
  const [kindFilter, setKindFilter] = useState<
    'all' | UnifiedSecurityEventKind
  >('all');
  const [highOnly, setHighOnly] = useState(false);

  const summary = useMemo(
    () =>
      computeSecurityDashboardSummary(
        {
          settings,
          trackerLog,
          threatLog,
          emailAlertLog,
          piiLeakLog,
          webUsage,
          incognitoAllowed,
        },
        { range, now: now() },
      ),
    [
      settings,
      trackerLog,
      threatLog,
      emailAlertLog,
      piiLeakLog,
      webUsage,
      incognitoAllowed,
      range,
      now,
    ],
  );

  const filteredTimeline = useMemo(
    () =>
      filterSecurityTimeline(summary.timeline, {
        kind: kindFilter,
        severity: highOnly ? 'high' : 'all',
      }),
    [summary.timeline, kindFilter, highOnly],
  );

  const handleShieldToggle = (id: SecurityShieldCard['id'], next: boolean) => {
    switch (id) {
      case 'threats':
        void onUpdateThreatProtectionConfig({ enabled: next });
        return;
      case 'pii':
        void onUpdatePiiMonitorConfig({ enabled: next });
        return;
      case 'email':
        void onUpdateEmailMonitorConfig({ enabled: next });
        return;
      case 'tracking':
        void onUpdateTrackingMonitorConfig({ enabled: next });
        return;
      case 'adult':
        void onUpdateAdultContentConfig({ enabled: next });
        return;
      case 'friction':
        return;
    }
  };

  // SVG circular gauge geometry
  const gaugeRadius = 40;
  const gaugeCircumference = 2 * Math.PI * gaugeRadius;
  const gaugeDashOffset =
    gaugeCircumference * (1 - Math.max(0, Math.min(100, summary.postureScore)) / 100);
  const postureColor = getPostureAccentColor(summary.postureStatus);

  const maxDailyTotal = useMemo(() => {
    let max = 1;
    for (const pt of summary.dailyActivity) {
      const sum = pt.threats + pt.emails + pt.pii;
      if (sum > max) max = sum;
    }
    return max;
  }, [summary.dailyActivity]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <Shield
              className="h-5 w-5 shrink-0"
              style={{ color: postureColor }}
              aria-hidden="true"
            />
            <h1 className="text-xl font-semibold tracking-tight">
              Security Dashboard
            </h1>
          </div>
          <p
            className="text-xs leading-relaxed"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Centralized view of local threat blocking, PII leak protection,
            webmail scanning, tracking defense, and offline breach audits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Security dashboard time range"
            className="inline-flex rounded-md border p-0.5"
            style={{
              backgroundColor: 'var(--fl-surface)',
              borderColor: 'var(--fl-border)',
            }}
          >
            {RANGES.map((opt) => {
              const active = range === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRange(opt.id)}
                  className="h-7 cursor-pointer rounded px-2.5 text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: active
                      ? 'var(--fl-segment-active-bg)'
                      : 'transparent',
                    color: active
                      ? 'var(--fl-segment-active-text)'
                      : 'var(--fl-text-muted)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {summary.totalUnreadAlerts > 0 ? (
            <button
              type="button"
              onClick={() => void onDismissAllAlerts()}
              className="h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--fl-warning-subtle)',
                borderColor: 'var(--fl-warning-border)',
                color: 'var(--fl-warning)',
              }}
            >
              Dismiss all alerts ({summary.totalUnreadAlerts})
            </button>
          ) : null}
        </div>
      </header>

      {/* Posture Card + KPIs */}
      <section
        data-fl-security-posture="true"
        className="flex flex-col gap-4 rounded-lg border p-5 md:flex-row md:items-center md:justify-between"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex items-center gap-4">
          <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
            <svg
              viewBox="0 0 100 100"
              className="h-24 w-24 -rotate-90"
              aria-hidden="true"
            >
              <circle
                cx="50"
                cy="50"
                r={gaugeRadius}
                fill="none"
                stroke="var(--fl-border)"
                strokeWidth="8"
              />
              <circle
                cx="50"
                cy="50"
                r={gaugeRadius}
                fill="none"
                stroke={postureColor}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={gaugeCircumference}
                strokeDashoffset={gaugeDashOffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="tabular-nums text-xl font-bold leading-none">
                {summary.postureScore}
              </span>
              <span
                className="mt-0.5 text-[10px]"
                style={{ color: 'var(--fl-text-muted)' }}
              >
                / 100
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase"
                style={{
                  backgroundColor:
                    summary.postureStatus === 'at_risk'
                      ? 'var(--fl-danger-subtle)'
                      : summary.postureStatus === 'attention'
                        ? 'var(--fl-warning-subtle)'
                        : summary.postureStatus === 'paused'
                          ? 'var(--fl-surface-elevated)'
                          : 'var(--fl-accent-subtle)',
                  borderColor:
                    summary.postureStatus === 'at_risk'
                      ? 'var(--fl-danger-border)'
                      : summary.postureStatus === 'attention'
                        ? 'var(--fl-warning-border)'
                        : summary.postureStatus === 'paused'
                          ? 'var(--fl-border)'
                          : 'var(--fl-accent-border)',
                  color: postureColor,
                }}
              >
                {summary.postureLabel}
              </span>
              {summary.totalUnreadAlerts > 0 ? (
                <span
                  className="rounded border px-2 py-0.5 font-mono text-[10.5px]"
                  style={{
                    backgroundColor: 'var(--fl-warning-subtle)',
                    borderColor: 'var(--fl-warning-border)',
                    color: 'var(--fl-warning)',
                  }}
                >
                  {summary.totalUnreadAlerts} unread
                </span>
              ) : null}
            </div>
            <p className="text-sm font-medium">Local Security Posture</p>
            <p
              className="max-w-xs text-[11.5px] leading-snug"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Calculated purely on-device from your active shields and
              anti-bypass lock configuration.
            </p>
            {summary.isPaused ? (
              <button
                type="button"
                onClick={() => void onResumeProtection()}
                className="mt-1 h-7 w-fit cursor-pointer rounded-md px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-segment-active-bg)',
                  color: 'var(--fl-segment-active-text)',
                }}
              >
                Resume Protection
              </button>
            ) : null}
          </div>
        </div>

        <div className="grid flex-1 grid-cols-2 gap-3 md:max-w-md">
          <div
            data-fl-security-kpi="threats"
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
              Threats Blocked
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{
                color:
                  summary.kpis.threatsBlocked > 0
                    ? 'var(--fl-danger)'
                    : 'var(--fl-text)',
              }}
            >
              {summary.kpis.threatsBlocked.toLocaleString()}
            </span>
          </div>

          <div
            data-fl-security-kpi="trackers"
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
              Trackers Detected
            </span>
            <span className="tabular-nums text-xl font-semibold">
              {summary.kpis.trackersDetected.toLocaleString()}
            </span>
          </div>

          <div
            data-fl-security-kpi="emails"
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
              Suspicious Emails
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{
                color:
                  summary.kpis.suspiciousEmails > 0
                    ? 'var(--fl-warning)'
                    : 'var(--fl-text)',
              }}
            >
              {summary.kpis.suspiciousEmails.toLocaleString()}
            </span>
          </div>

          <div
            data-fl-security-kpi="pii"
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
              PII Leak Warnings
            </span>
            <span
              className="tabular-nums text-xl font-semibold"
              style={{
                color:
                  summary.kpis.piiLeaks > 0
                    ? 'var(--fl-danger)'
                    : 'var(--fl-text)',
              }}
            >
              {summary.kpis.piiLeaks.toLocaleString()}
            </span>
          </div>
        </div>
      </section>

      {/* Offline Breach Audit Banner */}
      {summary.breachMatches.length > 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs"
          style={{
            backgroundColor: 'var(--fl-warning-subtle)',
            borderColor: 'var(--fl-warning-border)',
            color: 'var(--fl-warning)',
          }}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong>
                {summary.breachMatches.length} offline breach catalog match
                {summary.breachMatches.length === 1 ? '' : 'es'}
              </strong>{' '}
              detected across visited sites or monitored email domains.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigateHash('pii')}
            className="inline-flex cursor-pointer items-center gap-1 font-semibold underline underline-offset-2"
          >
            View Breach Audit
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Active Safety Shields */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Active Safety Shields</h2>
          <span
            className="text-[11px]"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            {summary.shields.filter((s) => s.status === 'active').length}/
            {summary.shields.length} fully active
          </span>
        </div>

        <div
          data-fl-security-shields="true"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {summary.shields.map((shield) => {
            const Icon = getShieldIcon(shield.id);
            const badgeColor =
              shield.status === 'active'
                ? 'var(--fl-accent)'
                : shield.status === 'partial'
                  ? 'var(--fl-warning)'
                  : 'var(--fl-text-muted)';
            const badgeBg =
              shield.status === 'active'
                ? 'var(--fl-accent-subtle)'
                : shield.status === 'partial'
                  ? 'var(--fl-warning-subtle)'
                  : 'var(--fl-surface-elevated)';
            const badgeBorder =
              shield.status === 'active'
                ? 'var(--fl-accent-border)'
                : shield.status === 'partial'
                  ? 'var(--fl-warning-border)'
                  : 'var(--fl-border)';

            return (
              <div
                key={shield.id}
                data-fl-shield-card={shield.id}
                className="flex flex-col justify-between gap-3 rounded-lg border p-3.5"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon
                      className="h-4 w-4 shrink-0"
                      style={{ color: badgeColor }}
                      aria-hidden="true"
                    />
                    <span className="text-xs font-semibold">{shield.name}</span>
                  </div>
                  {shield.canQuickToggle ? (
                    <Switch
                      checked={shield.enabled}
                      aria-label={`Toggle ${shield.name}`}
                      onChange={(next) => handleShieldToggle(shield.id, next)}
                    />
                  ) : (
                    <span
                      className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase"
                      style={{
                        backgroundColor: badgeBg,
                        borderColor: badgeBorder,
                        color: badgeColor,
                      }}
                    >
                      {shield.status}
                    </span>
                  )}
                </div>

                <p
                  className="text-[11px] leading-snug"
                  style={{ color: 'var(--fl-text-muted)' }}
                >
                  {shield.summary}
                </p>

                <div className="flex items-center justify-between border-t pt-2" style={{ borderColor: 'var(--fl-border)' }}>
                  <span
                    className="rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase"
                    style={{
                      backgroundColor: badgeBg,
                      borderColor: badgeBorder,
                      color: badgeColor,
                    }}
                  >
                    {shield.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateHash(shield.targetHash)}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--fl-text-secondary)' }}
                  >
                    Configure
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 7-Day Activity Chart + Recommendations */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section
          className="flex flex-col gap-3 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">7-Day Security Activity</h2>
            <div
              className="flex items-center gap-3 text-[10.5px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: '#ef4444' }} />
                Threats
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: '#f59e0b' }} />
                Emails
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: '#38bdf8' }} />
                PII
              </span>
            </div>
          </div>

          <svg
            viewBox="0 0 350 120"
            className="h-32 w-full"
            role="img"
            aria-label="7-day security activity bar chart"
          >
            {summary.dailyActivity.map((point, index) => {
              const barWidth = 26;
              const gap = 22;
              const x = 16 + index * (barWidth + gap);
              const chartBottom = 96;
              const maxBarHeight = 76;

              const threatH = (point.threats / maxDailyTotal) * maxBarHeight;
              const emailH = (point.emails / maxDailyTotal) * maxBarHeight;
              const piiH = (point.pii / maxDailyTotal) * maxBarHeight;

              const yThreat = chartBottom - threatH;
              const yEmail = yThreat - emailH;
              const yPii = yEmail - piiH;
              const total = point.threats + point.emails + point.pii;

              return (
                <g key={point.dateKey}>
                  <rect
                    x={x}
                    y={chartBottom - maxBarHeight}
                    width={barWidth}
                    height={maxBarHeight}
                    rx="3"
                    fill="var(--fl-surface-elevated)"
                  />
                  {point.threats > 0 ? (
                    <rect
                      x={x}
                      y={yThreat}
                      width={barWidth}
                      height={threatH}
                      rx="2"
                      fill="#ef4444"
                    />
                  ) : null}
                  {point.emails > 0 ? (
                    <rect
                      x={x}
                      y={yEmail}
                      width={barWidth}
                      height={emailH}
                      rx="2"
                      fill="#f59e0b"
                    />
                  ) : null}
                  {point.pii > 0 ? (
                    <rect
                      x={x}
                      y={yPii}
                      width={barWidth}
                      height={piiH}
                      rx="2"
                      fill="#38bdf8"
                    />
                  ) : null}
                  {total > 0 ? (
                    <text
                      x={x + barWidth / 2}
                      y={Math.max(12, yPii - 4)}
                      textAnchor="middle"
                      fontSize="9"
                      fill="var(--fl-text-muted)"
                    >
                      {total}
                    </text>
                  ) : null}
                  <text
                    x={x + barWidth / 2}
                    y="112"
                    textAnchor="middle"
                    fontSize="9"
                    fill="var(--fl-text-muted)"
                  >
                    {formatShortDay(point.dateKey)}
                  </text>
                </g>
              );
            })}
          </svg>
        </section>

        <section
          data-fl-security-recs="true"
          className="flex flex-col gap-3 rounded-lg border p-4"
          style={{
            backgroundColor: 'var(--fl-surface)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <h2 className="text-sm font-semibold">Recommended Actions</h2>
          {summary.recommendations.length === 0 ? (
            <div
              className="flex flex-1 items-center justify-center gap-2 rounded-md border border-dashed px-4 py-6 text-xs"
              style={{
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-accent)',
              }}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>All recommended local shields are active.</span>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {summary.recommendations.map((rec) => {
                const isHigh = rec.severity === 'high';
                const isMedium = rec.severity === 'medium';
                const accent = isHigh
                  ? 'var(--fl-danger)'
                  : isMedium
                    ? 'var(--fl-warning)'
                    : 'var(--fl-text-muted)';

                return (
                  <li
                    key={rec.id}
                    className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--fl-surface-elevated)',
                      borderColor: 'var(--fl-border)',
                    }}
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="font-semibold" style={{ color: accent }}>
                        {rec.title}
                      </span>
                      <span
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {rec.detail}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (rec.actionKind === 'resume') {
                          void onResumeProtection();
                        } else if (rec.actionKind === 'open_incognito_settings') {
                          void onOpenExtensionSettings();
                        } else if (rec.targetHash) {
                          onNavigateHash(rec.targetHash);
                        }
                      }}
                      className="h-7 shrink-0 cursor-pointer rounded border px-2.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text)',
                      }}
                    >
                      {rec.actionLabel}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Unified Security Timeline */}
      <section
        data-fl-security-timeline="true"
        className="flex flex-col gap-3 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Unified Security Timeline</h2>
            <p
              className="text-[11.5px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              Combined feed of blocked threats, suspicious emails, and redacted
              PII leak warnings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter security timeline by category"
              className="inline-flex rounded-md border p-0.5"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
              }}
            >
              {TIMELINE_KINDS.map((opt) => {
                const active = kindFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setKindFilter(opt.id)}
                    className="h-7 cursor-pointer rounded px-2.5 text-[11px] font-medium transition-colors"
                    style={{
                      backgroundColor: active
                        ? 'var(--fl-segment-active-bg)'
                        : 'transparent',
                      color: active
                        ? 'var(--fl-segment-active-text)'
                        : 'var(--fl-text-muted)',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <label
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px]"
              style={{
                backgroundColor: 'var(--fl-surface-elevated)',
                borderColor: 'var(--fl-border)',
                color: 'var(--fl-text-secondary)',
              }}
            >
              <input
                type="checkbox"
                checked={highOnly}
                onChange={(e) => setHighOnly(e.target.checked)}
              />
              High severity only
            </label>
          </div>
        </div>

        {filteredTimeline.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-8 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No security events match your current filters for this range.
          </div>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {filteredTimeline.slice(0, 25).map((evt) => (
              <li
                key={evt.id}
                data-fl-timeline-kind={evt.kind}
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
                    <span
                      className="shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      {evt.kind}
                    </span>
                    <span className="truncate font-medium">{evt.title}</span>
                    {evt.isUnread ? (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: 'var(--fl-warning)' }}
                        aria-label="Unread alert"
                      />
                    ) : null}
                  </div>
                  <span
                    className="truncate font-mono text-[11px]"
                    style={{ color: 'var(--fl-text-muted)' }}
                  >
                    {evt.domain} · {evt.detail}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateHash(evt.targetHash)}
                    className="h-6 cursor-pointer rounded border px-2 text-[10.5px] font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-secondary)',
                    }}
                  >
                    Inspect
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
    </div>
  );
}

export default SecurityDashboardTab;
