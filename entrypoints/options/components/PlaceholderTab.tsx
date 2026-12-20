import { BarChart3, Clock, Lock } from 'lucide-react';
import type { OptionsTabId } from '../tabs.ts';

export interface PlaceholderTabProps {
  tab: Extract<OptionsTabId, 'schedules' | 'friction' | 'reports'>;
  scheduleCount: number;
  enabledLimitsCount: number;
  frictionLocked: boolean;
  weeklyHidden: number;
  weeklyMinutesReclaimed: number;
}

const META = {
  schedules: {
    title: 'Schedules & Limits',
    description:
      'Configure recurring weekly Focus Schedule blocks and per-site daily active-tab budgets.',
    icon: Clock,
  },
  friction: {
    title: 'Friction Locks',
    description:
      'Configure local PIN protection, 60-second cool-down unlock challenges, and 40-character friction phrases.',
    icon: Lock,
  },
  reports: {
    title: '12-Week Reports',
    description:
      'Inspect rolling 84-day local analytics broken down by day, platform, content type, and estimated time reclaimed.',
    icon: BarChart3,
  },
} as const;

export function PlaceholderTab({
  tab,
  scheduleCount,
  enabledLimitsCount,
  frictionLocked,
  weeklyHidden,
  weeklyMinutesReclaimed,
}: PlaceholderTabProps) {
  const { title, description, icon: Icon } = META[tab];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-[13px]" style={{ color: 'var(--fl-text-muted)' }}>
          {description}
        </p>
      </header>

      <div
        className="flex flex-col gap-4 rounded-md border p-6"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex items-center gap-3">
          <div
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">
              Coming in Step 10
            </h2>
            <p className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
              The underlying background engine and local storage schema are already live.
            </p>
          </div>
        </div>

        <div
          className="grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-2"
          style={{ borderColor: 'var(--fl-border)' }}
        >
          {tab === 'schedules' ? (
            <>
              <div
                className="rounded border p-3"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                  Saved schedules
                </div>
                <div className="tabular-nums mt-1 text-lg font-semibold">
                  {scheduleCount}
                </div>
              </div>
              <div
                className="rounded border p-3"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                  Active daily site limits
                </div>
                <div className="tabular-nums mt-1 text-lg font-semibold">
                  {enabledLimitsCount}
                </div>
              </div>
            </>
          ) : tab === 'friction' ? (
            <div
              className="rounded border p-3"
              style={{
                backgroundColor: 'var(--fl-surface-low)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                Current lock status
              </div>
              <div className="mt-1 text-sm font-semibold">
                {frictionLocked ? 'Locked' : 'Unlocked / Disabled'}
              </div>
            </div>
          ) : (
            <>
              <div
                className="rounded border p-3"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                  Hidden this week
                </div>
                <div className="tabular-nums mt-1 text-lg font-semibold">
                  {weeklyHidden}
                </div>
              </div>
              <div
                className="rounded border p-3"
                style={{
                  backgroundColor: 'var(--fl-surface-low)',
                  borderColor: 'var(--fl-border)',
                }}
              >
                <div className="text-xs" style={{ color: 'var(--fl-text-muted)' }}>
                  Estimated time reclaimed
                </div>
                <div className="tabular-nums mt-1 text-lg font-semibold">
                  ~{weeklyMinutesReclaimed} min
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
