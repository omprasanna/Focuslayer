import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Globe,
  Hourglass,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  ShieldBan,
  ShieldCheck,
  SkipForward,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import { BUILT_IN_PROFILE_IDS } from '../../../src/storage/defaults.ts';
import {
  PLATFORM_IDS,
  type ContextProfile,
  type DailySiteLimitsMap,
  type FocusSchedule,
  type PlatformId,
  type PomodoroConfig,
  type PomodoroRuntimeState,
  type ScheduledDomainRule,
} from '../../../src/types/index.ts';
import {
  normalizeDomainInput,
  validateExternalRedirectUrl,
} from '../../../src/utils/domainMatcher.ts';
import { findOverlappingSchedule } from '../../../src/utils/scheduleOverlap.ts';
import { PLATFORM_DISPLAY_NAMES } from '../tabs.ts';

export interface SchedulesLimitsTabProps {
  schedules: FocusSchedule[];
  profiles: Record<string, ContextProfile>;
  limits: DailySiteLimitsMap;
  isFrictionLocked: boolean;
  pomodoroConfig: PomodoroConfig;
  pomodoroState: PomodoroRuntimeState;
  now?: () => Date;
  onUpsertSchedule: (schedule: FocusSchedule) => Promise<boolean>;
  onDeleteSchedule: (scheduleId: string) => Promise<boolean>;
  onUpdateSiteLimit: (
    platform: PlatformId,
    dailyLimitMinutes: number,
    enabled: boolean,
  ) => Promise<boolean>;
  onUpdatePomodoroConfig: (patch: Partial<PomodoroConfig>) => Promise<boolean>;
  onPomodoroControl: (
    action: 'START' | 'PAUSE' | 'RESUME' | 'SKIP' | 'STOP',
    workMinutes?: number,
  ) => Promise<boolean>;
}

const POMODORO_PRESETS = [
  { label: '25 / 5', workMinutes: 25, shortBreakMinutes: 5 },
  { label: '50 / 10', workMinutes: 50, shortBreakMinutes: 10 },
  { label: '90 / 20', workMinutes: 90, shortBreakMinutes: 20 },
] as const;

function formatTimerClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const DEFAULT_NOW = (): Date => new Date();

function getPomodoroDisplayCycle(
  completedCycles: number,
  phase: PomodoroRuntimeState['phase'],
  cyclesBeforeLongBreak: number,
): number {
  const total = Math.max(1, cyclesBeforeLongBreak);
  if (phase === 'WORK') {
    return (completedCycles % total) + 1;
  }
  if (phase === 'SHORT_BREAK' || phase === 'LONG_BREAK') {
    return completedCycles === 0 ? 1 : ((completedCycles - 1) % total) + 1;
  }
  return completedCycles % total;
}

function getPomodoroPhaseLabel(phase: PomodoroRuntimeState['phase']): string {
  switch (phase) {
    case 'WORK':
      return 'Focus';
    case 'SHORT_BREAK':
      return 'Short Break';
    case 'LONG_BREAK':
      return 'Long Break';
    default:
      return 'Idle';
  }
}

const DAY_LABELS: ReadonlyArray<{ value: number; short: string; letter: string }> = [
  { value: 0, short: 'Sun', letter: 'S' },
  { value: 1, short: 'Mon', letter: 'M' },
  { value: 2, short: 'Tue', letter: 'T' },
  { value: 3, short: 'Wed', letter: 'W' },
  { value: 4, short: 'Thu', letter: 'T' },
  { value: 5, short: 'Fri', letter: 'F' },
  { value: 6, short: 'Sat', letter: 'S' },
];

const LIMIT_PRESETS = [15, 30, 60] as const;

const PLATFORM_DOMAINS: Readonly<Record<PlatformId, string>> = {
  youtube: 'youtube.com',
  facebook: 'facebook.com',
  instagram: 'instagram.com',
  x: 'x.com',
  reddit: 'reddit.com',
  linkedin: 'linkedin.com',
  tiktok: 'tiktok.com',
};

interface ScheduleDraft {
  id: string;
  name: string;
  profileId: string;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  enabled: boolean;
  blockedDomains: ScheduledDomainRule[];
  enableWhitelistOnly: boolean;
  isNew: boolean;
}

function createEmptyDraft(defaultProfileId: string): ScheduleDraft {
  return {
    id: `sched-${crypto.randomUUID().slice(0, 8)}`,
    name: '',
    profileId: defaultProfileId,
    daysOfWeek: [1, 2, 3, 4, 5],
    startTime: '09:00',
    endTime: '17:00',
    enabled: true,
    blockedDomains: [],
    enableWhitelistOnly: false,
    isNew: true,
  };
}

function formatMinutesLabel(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
  }
  return `${mins}m`;
}

export function SchedulesLimitsTab({
  schedules,
  profiles,
  limits,
  isFrictionLocked,
  pomodoroConfig,
  pomodoroState,
  now = DEFAULT_NOW,
  onUpsertSchedule,
  onDeleteSchedule,
  onUpdateSiteLimit,
  onUpdatePomodoroConfig,
  onPomodoroControl,
}: SchedulesLimitsTabProps) {
  const nameInputId = useId();
  const profileSelectId = useId();
  const startTimeId = useId();
  const endTimeId = useId();
  const overlapErrorId = useId();

  const nowRef = useRef(now);
  nowRef.current = now;

  const [pomoDraft, setPomoDraft] = useState<PomodoroConfig>(pomodoroConfig);
  const [pomoInputs, setPomoInputs] = useState({
    workMinutes: String(pomodoroConfig.workMinutes),
    shortBreakMinutes: String(pomodoroConfig.shortBreakMinutes),
    longBreakMinutes: String(pomodoroConfig.longBreakMinutes),
    cyclesBeforeLongBreak: String(pomodoroConfig.cyclesBeforeLongBreak),
  });
  const [pomoError, setPomoError] = useState<string | null>(null);
  const [displaySeconds, setDisplaySeconds] = useState<number>(
    pomodoroState.remainingSeconds,
  );

  useEffect(() => {
    setPomoDraft(pomodoroConfig);
    setPomoInputs({
      workMinutes: String(pomodoroConfig.workMinutes),
      shortBreakMinutes: String(pomodoroConfig.shortBreakMinutes),
      longBreakMinutes: String(pomodoroConfig.longBreakMinutes),
      cyclesBeforeLongBreak: String(pomodoroConfig.cyclesBeforeLongBreak),
    });
  }, [pomodoroConfig]);

  useEffect(() => {
    const computeRemaining = () => {
      if (pomodoroState.status === 'RUNNING' && pomodoroState.endsAt !== null) {
        return Math.max(
          0,
          Math.ceil((pomodoroState.endsAt - nowRef.current().getTime()) / 1000),
        );
      }
      return pomodoroState.remainingSeconds;
    };
    setDisplaySeconds(computeRemaining());
    if (pomodoroState.status !== 'RUNNING') return;
    const id = window.setInterval(() => {
      setDisplaySeconds(computeRemaining());
    }, 1000);
    return () => window.clearInterval(id);
  }, [pomodoroState.status, pomodoroState.endsAt, pomodoroState.remainingSeconds]);

  const handleSavePomodoroConfig = async (e: FormEvent) => {
    e.preventDefault();
    setPomoError(null);
    const workMinutes = Number(pomoInputs.workMinutes.trim());
    const shortBreakMinutes = Number(pomoInputs.shortBreakMinutes.trim());
    const longBreakMinutes = Number(pomoInputs.longBreakMinutes.trim());
    const cyclesBeforeLongBreak = Number(
      pomoInputs.cyclesBeforeLongBreak.trim(),
    );
    if (
      !Number.isInteger(workMinutes) ||
      workMinutes < 1 ||
      workMinutes > 180 ||
      !Number.isInteger(shortBreakMinutes) ||
      shortBreakMinutes < 1 ||
      shortBreakMinutes > 60 ||
      !Number.isInteger(longBreakMinutes) ||
      longBreakMinutes < 1 ||
      longBreakMinutes > 90 ||
      !Number.isInteger(cyclesBeforeLongBreak) ||
      cyclesBeforeLongBreak < 1 ||
      cyclesBeforeLongBreak > 12
    ) {
      setPomoError('Enter valid interval durations within the allowed bounds.');
      return;
    }
    await onUpdatePomodoroConfig({
      ...pomoDraft,
      workMinutes,
      shortBreakMinutes,
      longBreakMinutes,
      cyclesBeforeLongBreak,
    });
  };

  const defaultProfileId =
    profiles[BUILT_IN_PROFILE_IDS.USER_MODE]?.id ??
    profiles[BUILT_IN_PROFILE_IDS.DEFAULT]?.id ??
    Object.keys(profiles)[0] ??
    BUILT_IN_PROFILE_IDS.DEFAULT;

  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [domainInput, setDomainInput] = useState('');
  const [redirectInput, setRedirectInput] = useState('');
  const [matchSubdomains, setMatchSubdomains] = useState(true);
  const [customMinutes, setCustomMinutes] = useState<Record<PlatformId, string>>(
    () => {
      const initial = {} as Record<PlatformId, string>;
      for (const pid of PLATFORM_IDS) {
        initial[pid] = String(limits[pid]?.dailyLimitMinutes ?? 30);
      }
      return initial;
    },
  );

  const limitsKey = PLATFORM_IDS.map(
    (pid) => limits[pid]?.dailyLimitMinutes ?? 30,
  ).join(',');

  useEffect(() => {
    setCustomMinutes((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const pid of PLATFORM_IDS) {
        const stored = String(limits[pid]?.dailyLimitMinutes ?? 30);
        if (next[pid] !== stored) {
          next[pid] = stored;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [limitsKey]);

  const builtInProfiles = useMemo(
    () => Object.values(profiles).filter((p) => p.isBuiltIn),
    [profiles],
  );
  const customProfiles = useMemo(
    () =>
      Object.values(profiles)
        .filter((p) => !p.isBuiltIn)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [profiles],
  );

  const draftCandidate: FocusSchedule | null = useMemo(() => {
    if (!draft) return null;
    return {
      id: draft.id,
      name: draft.name.trim() || 'Untitled Schedule',
      profileId: draft.profileId,
      daysOfWeek: [...draft.daysOfWeek].sort((a, b) => a - b),
      startTime: draft.startTime,
      endTime: draft.endTime,
      enabled: draft.enabled,
      ...(draft.blockedDomains.length > 0
        ? { blockedDomains: draft.blockedDomains }
        : {}),
      enableWhitelistOnly: draft.enableWhitelistOnly,
    };
  }, [draft]);

  const draftOverlap = useMemo(() => {
    if (!draftCandidate || draftCandidate.daysOfWeek.length === 0) return null;
    return findOverlappingSchedule(draftCandidate, schedules);
  }, [draftCandidate, schedules]);

  const isOvernight =
    draft !== null &&
    draft.startTime.length === 5 &&
    draft.endTime.length === 5 &&
    draft.startTime > draft.endTime;

  const openNewEditor = () => {
    setFormError(null);
    setListError(null);
    setDomainInput('');
    setRedirectInput('');
    setMatchSubdomains(true);
    setDraft(createEmptyDraft(defaultProfileId));
  };

  const openEditEditor = (schedule: FocusSchedule) => {
    setFormError(null);
    setListError(null);
    setDomainInput('');
    setRedirectInput('');
    setMatchSubdomains(true);
    setDraft({
      id: schedule.id,
      name: schedule.name,
      profileId: schedule.profileId,
      daysOfWeek: [...schedule.daysOfWeek],
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      enabled: schedule.enabled,
      blockedDomains: schedule.blockedDomains
        ? [...schedule.blockedDomains]
        : [],
      enableWhitelistOnly: schedule.enableWhitelistOnly === true,
      isNew: false,
    });
  };

  const parseAndAppendScheduledDomains = (
    currentList: ScheduledDomainRule[],
    rawDomains: string,
    rawRedirect: string,
    includeSubdomains: boolean,
  ):
    | { ok: true; next: ScheduledDomainRule[]; added: number }
    | { ok: false; error: string } => {
    const items = rawDomains
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (items.length === 0) {
      return { ok: false, error: 'Enter at least one domain (e.g. espn.com).' };
    }
    let validatedRedirect: string | null = null;
    if (rawRedirect.trim()) {
      const check = validateExternalRedirectUrl(rawRedirect);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      validatedRedirect = check.url;
    }
    const next = [...currentList];
    let added = 0;
    for (const raw of items) {
      const parsed = normalizeDomainInput(raw);
      if (!parsed.ok) {
        return { ok: false, error: parsed.error };
      }
      const duplicate = next.some(
        (existing) =>
          existing.domain === parsed.domain &&
          (existing.pathPrefix ?? '') === (parsed.pathPrefix ?? ''),
      );
      if (duplicate) continue;
      if (next.length >= 200) {
        return {
          ok: false,
          error: 'Maximum 200 blocked domains per schedule.',
        };
      }
      next.push({
        domain: parsed.domain,
        ...(parsed.pathPrefix ? { pathPrefix: parsed.pathPrefix } : {}),
        matchSubdomains: includeSubdomains,
        ...(validatedRedirect !== null ? { redirectUrl: validatedRedirect } : {}),
      });
      added += 1;
    }
    return { ok: true, next, added };
  };

  const handleAddScheduledDomain = () => {
    if (!draft) return;
    setFormError(null);
    const result = parseAndAppendScheduledDomains(
      draft.blockedDomains,
      domainInput,
      redirectInput,
      matchSubdomains,
    );
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    if (result.added === 0) {
      setFormError('All entered domains are already in this schedule.');
      return;
    }
    setDraft({ ...draft, blockedDomains: result.next });
    setDomainInput('');
    setRedirectInput('');
  };

  const handleRemoveScheduledDomain = (idx: number) => {
    if (!draft) return;
    setDraft({
      ...draft,
      blockedDomains: draft.blockedDomains.filter((_, i) => i !== idx),
    });
  };

  const toggleDraftDay = (dayValue: number) => {
    if (!draft) return;
    setFormError(null);
    const exists = draft.daysOfWeek.includes(dayValue);
    const nextDays = exists
      ? draft.daysOfWeek.filter((d) => d !== dayValue)
      : [...draft.daysOfWeek, dayValue].sort((a, b) => a - b);
    setDraft({ ...draft, daysOfWeek: nextDays });
  };

  const handleSaveDraft = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || !draftCandidate) return;

    const trimmedName = draft.name.trim();
    if (!trimmedName) {
      setFormError('Schedule name is required.');
      return;
    }
    if (draft.daysOfWeek.length === 0) {
      setFormError('Select at least one day of the week.');
      return;
    }
    if (draftOverlap) {
      setFormError(
        `Overlaps with "${draftOverlap.name}" (${draftOverlap.startTime}–${draftOverlap.endTime}). Adjust days or times.`,
      );
      return;
    }

    let finalBlockedDomains = draft.blockedDomains;
    if (domainInput.trim()) {
      const pending = parseAndAppendScheduledDomains(
        finalBlockedDomains,
        domainInput,
        redirectInput,
        matchSubdomains,
      );
      if (!pending.ok) {
        setFormError(pending.error);
        return;
      }
      finalBlockedDomains = pending.next;
    }

    setFormError(null);
    const ok = await onUpsertSchedule({
      ...draftCandidate,
      name: trimmedName,
      blockedDomains: finalBlockedDomains,
      enableWhitelistOnly: draft.enableWhitelistOnly,
    });
    if (ok) {
      setDraft(null);
      setDomainInput('');
      setRedirectInput('');
    }
  };

  const handleToggleScheduleEnabled = async (
    schedule: FocusSchedule,
    nextEnabled: boolean,
  ) => {
    setListError(null);
    const candidate: FocusSchedule = { ...schedule, enabled: nextEnabled };
    if (nextEnabled) {
      const conflict = findOverlappingSchedule(candidate, schedules);
      if (conflict) {
        setListError(
          `Cannot enable "${schedule.name}" — it overlaps with "${conflict.name}" (${conflict.startTime}–${conflict.endTime}).`,
        );
        return;
      }
    }
    await onUpsertSchedule(candidate);
  };

  const handleApplyCustomMinutes = async (platform: PlatformId) => {
    const raw = customMinutes[platform]?.trim() ?? '';
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 1440) {
      setCustomMinutes((prev) => ({
        ...prev,
        [platform]: String(limits[platform]?.dailyLimitMinutes ?? 30),
      }));
      return;
    }
    const ok = await onUpdateSiteLimit(platform, parsed, limits[platform].enabled);
    setCustomMinutes((prev) => ({
      ...prev,
      [platform]: ok
        ? String(parsed)
        : String(limits[platform]?.dailyLimitMinutes ?? 30),
    }));
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">
            Schedules &amp; Limits
          </h1>
          <p
            className="mt-1 text-xs leading-relaxed"
            style={{ color: 'var(--fl-text-muted)' }}
          >
            Automatically activate focus profiles, block arbitrary websites
            browser-wide during recurring hours, and cap daily browsing time per
            platform.
          </p>
        </div>
        {isFrictionLocked ? (
          <span
            className="rounded border px-2 py-1 font-mono text-[10.5px] font-medium"
            style={{
              backgroundColor: 'var(--fl-warning-subtle)',
              borderColor: 'var(--fl-warning-border)',
              color: 'var(--fl-warning)',
            }}
          >
            Friction Lock Armed
          </span>
        ) : null}
      </header>

      {/* Section 0: Pomodoro Focus Timer */}
      <section
        aria-label="Pomodoro Focus Timer"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor:
            pomodoroState.status === 'RUNNING' && pomodoroState.phase === 'WORK'
              ? 'var(--fl-accent-border)'
              : 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Timer
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">Pomodoro Focus Timer</h2>
              <p className="text-[11.5px]" style={{ color: 'var(--fl-text-muted)' }}>
                Structured focus and break intervals synced with your toolbar badge.
              </p>
            </div>
          </div>
          <span
            data-fl-pomodoro-phase="true"
            className="rounded border px-2 py-0.5 font-mono text-[10.5px] font-medium"
            style={{
              backgroundColor:
                pomodoroState.status === 'RUNNING' &&
                pomodoroState.phase === 'WORK'
                  ? 'var(--fl-accent-subtle)'
                  : pomodoroState.status === 'PAUSED'
                    ? 'var(--fl-warning-subtle)'
                    : 'var(--fl-surface-elevated)',
              borderColor:
                pomodoroState.status === 'RUNNING' &&
                pomodoroState.phase === 'WORK'
                  ? 'var(--fl-accent-border)'
                  : pomodoroState.status === 'PAUSED'
                    ? 'var(--fl-warning-border)'
                    : 'var(--fl-border)',
              color:
                pomodoroState.status === 'RUNNING' &&
                pomodoroState.phase === 'WORK'
                  ? 'var(--fl-accent)'
                  : pomodoroState.status === 'PAUSED'
                    ? 'var(--fl-warning)'
                    : 'var(--fl-text-muted)',
            }}
          >
            {getPomodoroPhaseLabel(pomodoroState.phase)}
            {pomodoroState.status === 'PAUSED' ? ' (Paused)' : ''}
          </span>
        </div>

        {/* Live Timer Display & Controls */}
        <div
          className="flex flex-wrap items-center justify-between gap-4 rounded-md border p-4"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="flex flex-col gap-1">
            <div
              data-fl-pomodoro-clock="true"
              className="tabular-nums font-mono text-3xl font-semibold tracking-tight"
            >
              {formatTimerClock(
                pomodoroState.status === 'IDLE'
                  ? pomodoroConfig.workMinutes * 60
                  : displaySeconds,
              )}
            </div>
            <div
              className="flex flex-wrap items-center gap-3 text-[11px]"
              style={{ color: 'var(--fl-text-muted)' }}
            >
              <span className="tabular-nums">
                Cycle{' '}
                {getPomodoroDisplayCycle(
                  pomodoroState.completedCycles,
                  pomodoroState.phase,
                  pomodoroConfig.cyclesBeforeLongBreak,
                )}{' '}
                / {pomodoroConfig.cyclesBeforeLongBreak}
              </span>
              <span className="tabular-nums">
                Focused today: {Math.floor(pomodoroState.totalFocusSecondsToday / 60)}m
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {pomodoroState.status === 'IDLE' ? (
              <>
                {POMODORO_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setPomoDraft({
                        ...pomoDraft,
                        workMinutes: preset.workMinutes,
                        shortBreakMinutes: preset.shortBreakMinutes,
                      });
                      setPomoInputs({
                        ...pomoInputs,
                        workMinutes: String(preset.workMinutes),
                        shortBreakMinutes: String(preset.shortBreakMinutes),
                      });
                      void onUpdatePomodoroConfig({
                        workMinutes: preset.workMinutes,
                        shortBreakMinutes: preset.shortBreakMinutes,
                      });
                    }}
                    className="h-8 cursor-pointer rounded-md border px-2.5 font-mono text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor:
                        pomodoroConfig.workMinutes === preset.workMinutes
                          ? 'var(--fl-accent-border)'
                          : 'var(--fl-border)',
                      color:
                        pomodoroConfig.workMinutes === preset.workMinutes
                          ? 'var(--fl-accent)'
                          : 'var(--fl-text-muted)',
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void onPomodoroControl('START')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3.5 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--fl-accent)',
                    color: '#ffffff',
                  }}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Start Focus
                </button>
              </>
            ) : (
              <>
                {pomodoroState.status === 'RUNNING' ? (
                  <button
                    type="button"
                    onClick={() => void onPomodoroControl('PAUSE')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text)',
                    }}
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void onPomodoroControl('RESUME')}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--fl-accent)',
                      color: '#ffffff',
                    }}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    Resume
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void onPomodoroControl('SKIP')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-secondary)',
                  }}
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                  Skip
                </button>
                <button
                  type="button"
                  onClick={() => void onPomodoroControl('STOP')}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-danger)',
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </button>
              </>
            )}
          </div>
        </div>

        {/* Settings Form */}
        <form
          onSubmit={(e) => void handleSavePomodoroConfig(e)}
          className="flex flex-col gap-3 rounded-md border p-4"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Focus (min)</span>
              <input
                type="number"
                name="pomodoroWorkMinutes"
                min={1}
                max={180}
                value={pomoInputs.workMinutes}
                onChange={(e) =>
                  setPomoInputs({ ...pomoInputs, workMinutes: e.target.value })
                }
                className="h-8 rounded-md border px-2 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Short Break</span>
              <input
                type="number"
                name="pomodoroShortBreakMinutes"
                min={1}
                max={60}
                value={pomoInputs.shortBreakMinutes}
                onChange={(e) =>
                  setPomoInputs({
                    ...pomoInputs,
                    shortBreakMinutes: e.target.value,
                  })
                }
                className="h-8 rounded-md border px-2 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Long Break</span>
              <input
                type="number"
                name="pomodoroLongBreakMinutes"
                min={1}
                max={90}
                value={pomoInputs.longBreakMinutes}
                onChange={(e) =>
                  setPomoInputs({
                    ...pomoInputs,
                    longBreakMinutes: e.target.value,
                  })
                }
                className="h-8 rounded-md border px-2 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">Cycles / Long</span>
              <input
                type="number"
                name="pomodoroCycles"
                min={1}
                max={12}
                value={pomoInputs.cyclesBeforeLongBreak}
                onChange={(e) =>
                  setPomoInputs({
                    ...pomoInputs,
                    cyclesBeforeLongBreak: e.target.value,
                  })
                }
                className="h-8 rounded-md border px-2 font-mono text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex flex-col gap-1 text-xs sm:min-w-[240px]">
              <span className="font-medium">Auto-activate profile during focus</span>
              <select
                name="pomodoroFocusProfile"
                aria-label="Pomodoro focus profile"
                value={pomoDraft.focusProfileId ?? ''}
                onChange={(e) =>
                  setPomoDraft({
                    ...pomoDraft,
                    focusProfileId: e.target.value || null,
                  })
                }
                className="h-8 cursor-pointer rounded-md border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-surface)',
                  borderColor: 'var(--fl-border)',
                  color: 'var(--fl-text)',
                }}
              >
                <option value="">Keep current active profile</option>
                {Object.values(profiles).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div
            className="grid grid-cols-1 gap-2.5 border-t pt-3 text-xs sm:grid-cols-2"
            style={{ borderColor: 'var(--fl-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span>Auto-start breaks</span>
              <Switch
                checked={pomoDraft.autoStartBreaks}
                aria-label="Auto-start Pomodoro breaks"
                onChange={(next) =>
                  setPomoDraft({ ...pomoDraft, autoStartBreaks: next })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Auto-start next focus</span>
              <Switch
                checked={pomoDraft.autoStartWork}
                aria-label="Auto-start next Pomodoro focus session"
                onChange={(next) =>
                  setPomoDraft({ ...pomoDraft, autoStartWork: next })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Strict Whitelist-Only during focus</span>
              <Switch
                checked={pomoDraft.strictBlockDuringFocus}
                aria-label="Enable strict Whitelist-Only during Pomodoro focus"
                onChange={(next) =>
                  setPomoDraft({ ...pomoDraft, strictBlockDuringFocus: next })
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Pause blocking during breaks</span>
              <Switch
                checked={pomoDraft.pauseBlockingOnBreak}
                aria-label="Pause blocking during Pomodoro breaks"
                onChange={(next) =>
                  setPomoDraft({ ...pomoDraft, pauseBlockingOnBreak: next })
                }
              />
            </div>
          </div>

          {pomoError ? (
            <p
              role="alert"
              className="rounded-md border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--fl-danger-subtle)',
                borderColor: 'var(--fl-danger-border)',
                color: 'var(--fl-danger)',
              }}
            >
              {pomoError}
            </p>
          ) : null}

          <div className="flex justify-end">
            <button
              type="submit"
              className="h-8 cursor-pointer rounded-md px-3 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--fl-segment-active-bg)',
                color: 'var(--fl-segment-active-text)',
              }}
            >
              Save Timer Settings
            </button>
          </div>
        </form>
      </section>

      {/* Section 1: Recurring Focus Schedules */}
      <section
        aria-label="Recurring Focus Schedules"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--fl-accent)' }}
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">Recurring Focus Schedules</h2>
              <p className="text-[11.5px]" style={{ color: 'var(--fl-text-muted)' }}>
                Switch modes, block arbitrary websites browser-wide, or trigger
                Whitelist-Only Mode automatically on a weekly cadence.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={openNewEditor}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-xs font-semibold transition-colors"
            style={{
              backgroundColor: 'var(--fl-accent)',
              borderColor: 'var(--fl-accent)',
              color: '#ffffff',
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Schedule</span>
          </button>
        </div>

        {listError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--fl-error-subtle)',
              borderColor: 'var(--fl-error-border)',
              color: 'var(--fl-error)',
            }}
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{listError}</span>
          </div>
        ) : null}

        {/* Schedule Editor Form */}
        {draft ? (
          <form
            aria-label={draft.isNew ? 'Create focus schedule' : 'Edit focus schedule'}
            onSubmit={(e) => void handleSaveDraft(e)}
            className="flex flex-col gap-4 rounded-md border p-4"
            style={{
              backgroundColor: 'var(--fl-surface-elevated)',
              borderColor: 'var(--fl-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--fl-text-secondary)' }}>
                {draft.isNew ? 'Create Schedule Block' : 'Edit Schedule Block'}
              </h3>
              <div className="flex items-center gap-2 text-xs">
                <span style={{ color: 'var(--fl-text-muted)' }}>Enabled</span>
                <Switch
                  checked={draft.enabled}
                  aria-label="Enable schedule block"
                  onChange={(enabled) => setDraft({ ...draft, enabled })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={nameInputId}
                  className="text-xs font-medium"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  Schedule Name
                </label>
                <input
                  id={nameInputId}
                  name="scheduleName"
                  type="text"
                  required
                  maxLength={100}
                  value={draft.name}
                  onChange={(e) => {
                    setDraft({ ...draft, name: e.target.value });
                    if (formError) setFormError(null);
                  }}
                  placeholder="e.g., Deep Work Morning"
                  className="h-9 rounded-md border px-2.5 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={profileSelectId}
                  className="text-xs font-medium"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  Bound Profile or Mode
                </label>
                <select
                  id={profileSelectId}
                  name="profileId"
                  value={draft.profileId}
                  onChange={(e) => setDraft({ ...draft, profileId: e.target.value })}
                  className="h-9 cursor-pointer rounded-md border px-2 text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                >
                  {customProfiles.length > 0 ? (
                    <optgroup label="Custom Context Profiles">
                      {customProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.baseMode})
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <optgroup label="Built-In Modes & Presets">
                    {builtInProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <legend className="text-xs font-medium" style={{ color: 'var(--fl-text-secondary)' }}>
                  Active Days
                </legend>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, daysOfWeek: [1, 2, 3, 4, 5] })}
                    className="cursor-pointer rounded border px-1.5 py-0.5 hover:opacity-80"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }}
                  >
                    Weekdays
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, daysOfWeek: [0, 6] })}
                    className="cursor-pointer rounded border px-1.5 py-0.5 hover:opacity-80"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }}
                  >
                    Weekends
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({ ...draft, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] })
                    }
                    className="cursor-pointer rounded border px-1.5 py-0.5 hover:opacity-80"
                    style={{
                      backgroundColor: 'var(--fl-surface)',
                      borderColor: 'var(--fl-border)',
                      color: 'var(--fl-text-muted)',
                    }}
                  >
                    Every day
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DAY_LABELS.map((day) => {
                  const checked = draft.daysOfWeek.includes(day.value);
                  const checkboxId = `fl-sched-day-${day.value}`;
                  return (
                    <label
                      key={day.value}
                      htmlFor={checkboxId}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: checked
                          ? 'var(--fl-accent-subtle)'
                          : 'var(--fl-surface)',
                        borderColor: checked
                          ? 'var(--fl-accent-border)'
                          : 'var(--fl-border)',
                        color: checked ? 'var(--fl-accent)' : 'var(--fl-text-muted)',
                      }}
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDraftDay(day.value)}
                        className="sr-only"
                      />
                      <span>{day.short}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={startTimeId}
                  className="text-xs font-medium"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  Start Time
                </label>
                <input
                  id={startTimeId}
                  name="startTime"
                  type="time"
                  required
                  value={draft.startTime}
                  aria-invalid={Boolean(draftOverlap)}
                  aria-describedby={draftOverlap ? overlapErrorId : undefined}
                  onChange={(e) => {
                    setDraft({ ...draft, startTime: e.target.value });
                    if (formError) setFormError(null);
                  }}
                  className="h-9 rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: draftOverlap ? 'var(--fl-error)' : 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={endTimeId}
                  className="text-xs font-medium"
                  style={{ color: 'var(--fl-text-secondary)' }}
                >
                  End Time
                </label>
                <input
                  id={endTimeId}
                  name="endTime"
                  type="time"
                  required
                  value={draft.endTime}
                  aria-invalid={Boolean(draftOverlap)}
                  aria-describedby={draftOverlap ? overlapErrorId : undefined}
                  onChange={(e) => {
                    setDraft({ ...draft, endTime: e.target.value });
                    if (formError) setFormError(null);
                  }}
                  className="h-9 rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface)',
                    borderColor: draftOverlap ? 'var(--fl-error)' : 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
              </div>
            </div>

            {isOvernight ? (
              <p className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
                Overnight block — runs past midnight and ends the following morning.
              </p>
            ) : null}

            {draft.startTime.length === 5 && draft.startTime === draft.endTime ? (
              <p className="text-[11px]" style={{ color: 'var(--fl-text-muted)' }}>
                Full 24-hour block on each selected day.
              </p>
            ) : null}

            {/* Browser-Wide Website Blocking (Optional) */}
            <div
              className="flex flex-col gap-3 rounded-md border p-3.5"
              style={{
                backgroundColor: 'var(--fl-surface)',
                borderColor: 'var(--fl-border)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--fl-accent)' }}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold">
                    Browser-Wide Website Blocking (Optional)
                  </span>
                </div>
                <span
                  className="tabular-nums rounded border px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-muted)',
                  }}
                >
                  {draft.blockedDomains.length} site
                  {draft.blockedDomains.length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  name="scheduleBlockedDomain"
                  value={domainInput}
                  onChange={(e) => {
                    setDomainInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="espn.com, netflix.com/browse"
                  aria-label="Scheduled blocked domain or URL"
                  className="h-8 rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
                <input
                  type="text"
                  name="scheduleBlockedRedirect"
                  value={redirectInput}
                  onChange={(e) => {
                    setRedirectInput(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Optional https:// redirect URL"
                  aria-label="Scheduled redirect URL"
                  className="h-8 rounded-md border px-2.5 font-mono text-xs"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text)',
                  }}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px]">
                  <input
                    type="checkbox"
                    checked={matchSubdomains}
                    onChange={(e) => setMatchSubdomains(e.target.checked)}
                  />
                  <span>Include subdomains (*.domain)</span>
                </label>
                <button
                  type="button"
                  onClick={handleAddScheduledDomain}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded border px-2.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                    color: 'var(--fl-text-secondary)',
                  }}
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  Add Site
                </button>
              </div>

              {draft.blockedDomains.length > 0 ? (
                <ul
                  className="flex flex-col gap-1.5 border-t pt-2.5"
                  style={{ borderColor: 'var(--fl-border)' }}
                >
                  {draft.blockedDomains.map((rule, idx) => {
                    const target = rule.pathPrefix
                      ? `${rule.domain}${rule.pathPrefix}`
                      : rule.domain;
                    return (
                      <li
                        key={`${target}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs"
                        style={{
                          backgroundColor: 'var(--fl-surface-elevated)',
                          borderColor: 'var(--fl-border)',
                        }}
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="font-mono font-medium">{target}</span>
                          <span
                            className="rounded border px-1 py-0.5 text-[9.5px]"
                            style={{
                              backgroundColor: 'var(--fl-surface)',
                              borderColor: 'var(--fl-border)',
                              color: 'var(--fl-text-muted)',
                            }}
                          >
                            {rule.matchSubdomains ? '+ subdomains' : 'exact'}
                          </span>
                          {rule.redirectUrl ? (
                            <span
                              className="inline-flex items-center gap-1 font-mono text-[10.5px]"
                              style={{ color: 'var(--fl-text-muted)' }}
                            >
                              <ArrowRight className="h-2.5 w-2.5" aria-hidden="true" />
                              {rule.redirectUrl}
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove scheduled site ${target}`}
                          onClick={() => handleRemoveScheduledDomain(idx)}
                          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border"
                          style={{
                            backgroundColor: 'var(--fl-surface)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-muted)',
                          }}
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}

              <div
                className="flex flex-wrap items-center justify-between gap-3 border-t pt-2.5 text-xs"
                style={{ borderColor: 'var(--fl-border)' }}
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck
                    className="h-3.5 w-3.5 shrink-0"
                    style={{
                      color: draft.enableWhitelistOnly
                        ? 'var(--fl-accent)'
                        : 'var(--fl-text-muted)',
                    }}
                    aria-hidden="true"
                  />
                  <span>Activate Whitelist-Only Mode during this schedule</span>
                </div>
                <Switch
                  checked={draft.enableWhitelistOnly}
                  aria-label="Enable Whitelist-Only Mode during schedule"
                  onChange={(next) =>
                    setDraft({ ...draft, enableWhitelistOnly: next })
                  }
                />
              </div>
            </div>

            {draftOverlap || formError ? (
              <div
                id={overlapErrorId}
                role="alert"
                className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--fl-error-subtle)',
                  borderColor: 'var(--fl-error-border)',
                  color: 'var(--fl-error)',
                }}
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {formError ??
                    `Schedule overlaps with "${draftOverlap?.name}" (${draftOverlap?.startTime}–${draftOverlap?.endTime}).`}
                </span>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t pt-3" style={{ borderColor: 'var(--fl-border)' }}>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setFormError(null);
                }}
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
                type="submit"
                className="h-8 cursor-pointer rounded-md border px-3 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--fl-accent)',
                  borderColor: 'var(--fl-accent)',
                  color: '#ffffff',
                }}
              >
                Save Schedule
              </button>
            </div>
          </form>
        ) : null}

        {/* Existing Schedule Cards */}
        {schedules.length === 0 ? (
          <div
            className="rounded-md border border-dashed px-4 py-6 text-center text-xs"
            style={{
              borderColor: 'var(--fl-border)',
              color: 'var(--fl-text-muted)',
            }}
          >
            No recurring focus schedules yet. Create one to auto-activate a
            profile during work, study, or evening hours.
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {schedules.map((schedule) => {
              const profile = profiles[schedule.profileId];
              const overnight = schedule.startTime > schedule.endTime;
              return (
                <div
                  key={schedule.id}
                  data-fl-schedule-card={schedule.id}
                  className="flex flex-col gap-2.5 rounded-md border p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  style={{
                    backgroundColor: 'var(--fl-surface-elevated)',
                    borderColor: 'var(--fl-border)',
                  }}
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="pt-0.5">
                      <Switch
                        checked={schedule.enabled}
                        aria-label={`Toggle schedule ${schedule.name}`}
                        onChange={(next) =>
                          void handleToggleScheduleEnabled(schedule, next)
                        }
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="truncate text-sm font-medium"
                          style={{
                            color: schedule.enabled
                              ? 'var(--fl-text)'
                              : 'var(--fl-text-muted)',
                          }}
                        >
                          {schedule.name}
                        </span>
                        <span
                          className="rounded border px-1.5 py-0.5 text-[10.5px] font-medium"
                          style={{
                            backgroundColor: 'var(--fl-surface)',
                            borderColor: 'var(--fl-border)',
                            color: 'var(--fl-text-secondary)',
                          }}
                        >
                          {profile?.name ?? schedule.profileId}
                        </span>
                        {overnight ? (
                          <span
                            className="rounded border px-1.5 py-0.5 text-[10px] font-mono"
                            style={{
                              backgroundColor: 'var(--fl-surface)',
                              borderColor: 'var(--fl-border)',
                              color: 'var(--fl-text-muted)',
                            }}
                          >
                            Overnight
                          </span>
                        ) : null}
                        {schedule.blockedDomains &&
                        schedule.blockedDomains.length > 0 ? (
                          <span
                            data-fl-schedule-sites-badge="true"
                            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: 'var(--fl-danger-subtle)',
                              borderColor: 'var(--fl-danger-border)',
                              color: 'var(--fl-danger)',
                            }}
                          >
                            <ShieldBan className="h-2.5 w-2.5" aria-hidden="true" />
                            {`${schedule.blockedDomains.length} blocked site${
                              schedule.blockedDomains.length === 1 ? '' : 's'
                            }`}
                          </span>
                        ) : null}
                        {schedule.enableWhitelistOnly ? (
                          <span
                            data-fl-schedule-wl-badge="true"
                            className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: 'var(--fl-accent-subtle)',
                              borderColor: 'var(--fl-accent-border)',
                              color: 'var(--fl-accent)',
                            }}
                          >
                            <ShieldCheck className="h-2.5 w-2.5" aria-hidden="true" />
                            Whitelist-Only
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-1" aria-label="Scheduled days">
                          {DAY_LABELS.map((day) => {
                            const active = schedule.daysOfWeek.includes(day.value);
                            return (
                              <span
                                key={day.value}
                                title={day.short}
                                className="inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-semibold"
                                style={{
                                  backgroundColor: active
                                    ? 'var(--fl-accent-subtle)'
                                    : 'var(--fl-surface)',
                                  border: `1px solid ${
                                    active
                                      ? 'var(--fl-accent-border)'
                                      : 'var(--fl-border)'
                                  }`,
                                  color: active
                                    ? 'var(--fl-accent)'
                                    : 'var(--fl-text-muted)',
                                }}
                              >
                                {day.letter}
                              </span>
                            );
                          })}
                        </div>
                        <span
                          className="tabular-nums font-mono text-xs"
                          style={{ color: 'var(--fl-text-muted)' }}
                        >
                          {schedule.startTime} → {schedule.endTime}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-1.5">
                    <button
                      type="button"
                      aria-label={`Edit schedule ${schedule.name}`}
                      onClick={() => openEditEditor(schedule)}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-text-muted)',
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete schedule ${schedule.name}`}
                      onClick={() => void onDeleteSchedule(schedule.id)}
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border"
                      style={{
                        backgroundColor: 'var(--fl-surface)',
                        borderColor: 'var(--fl-border)',
                        color: 'var(--fl-error)',
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Daily Site Time Budgets */}
      <section
        aria-label="Daily Site Limits"
        className="flex flex-col gap-4 rounded-lg border p-5"
        style={{
          backgroundColor: 'var(--fl-surface)',
          borderColor: 'var(--fl-border)',
        }}
      >
        <div className="flex items-center gap-2">
          <Hourglass
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--fl-accent)' }}
            aria-hidden="true"
          />
          <div>
            <h2 className="text-sm font-semibold">Daily Site Time Budgets</h2>
            <p className="text-[11.5px]" style={{ color: 'var(--fl-text-muted)' }}>
              Active focused tab time only. Counters reset automatically at local
              midnight.
            </p>
          </div>
        </div>

        <div
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--fl-surface-elevated)',
            borderColor: 'var(--fl-border)',
          }}
        >
          {PLATFORM_IDS.map((pid, idx) => {
            const limit = limits[pid];
            const budgetSeconds = Math.max(60, limit.dailyLimitMinutes * 60);
            const pct = Math.min(
              100,
              Math.round((limit.usedSecondsToday / budgetSeconds) * 100),
            );
            const isBlocked = limit.enabled && limit.usedSecondsToday >= budgetSeconds;
            const barColor = isBlocked
              ? 'var(--fl-error)'
              : pct >= 80
                ? 'var(--fl-warning)'
                : 'var(--fl-accent)';

            return (
              <div
                key={pid}
                data-fl-limit-row={pid}
                className={`flex flex-col gap-3 px-4 py-3 ${
                  idx > 0 ? 'border-t' : ''
                }`}
                style={{ borderColor: 'var(--fl-border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-[160px]">
                    <Switch
                      checked={limit.enabled}
                      aria-label={`Enable daily limit for ${PLATFORM_DISPLAY_NAMES[pid]}`}
                      onChange={(enabled) =>
                        void onUpdateSiteLimit(pid, limit.dailyLimitMinutes, enabled)
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold">
                          {PLATFORM_DISPLAY_NAMES[pid]}
                        </span>
                        {isBlocked ? (
                          <span
                            className="rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase"
                            style={{
                              backgroundColor: 'var(--fl-error-subtle)',
                              borderColor: 'var(--fl-error-border)',
                              color: 'var(--fl-error)',
                            }}
                          >
                            Blocked
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="font-mono text-[10.5px]"
                        style={{ color: 'var(--fl-text-muted)' }}
                      >
                        {PLATFORM_DOMAINS[pid]}
                      </span>
                    </div>
                  </div>

                  {/* Quick Presets + Custom Input */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {LIMIT_PRESETS.map((preset) => {
                      const active = limit.dailyLimitMinutes === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          aria-pressed={active}
                          aria-label={`Set ${PLATFORM_DISPLAY_NAMES[pid]} limit to ${preset} minutes`}
                          onClick={() => {
                            void onUpdateSiteLimit(pid, preset, limit.enabled);
                          }}
                          className="tabular-nums h-7 cursor-pointer rounded border px-2 font-mono text-[11px] font-medium transition-colors"
                          style={
                            active
                              ? {
                                  backgroundColor: 'var(--fl-segment-active-bg)',
                                  borderColor: 'var(--fl-segment-active-bg)',
                                  color: 'var(--fl-segment-active-text)',
                                }
                              : {
                                  backgroundColor: 'var(--fl-surface)',
                                  borderColor: 'var(--fl-border)',
                                  color: 'var(--fl-text-muted)',
                                }
                          }
                        >
                          {preset}m
                        </button>
                      );
                    })}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleApplyCustomMinutes(pid);
                      }}
                      className="flex items-center gap-1 pl-1"
                    >
                      <label
                        htmlFor={`fl-limit-custom-${pid}`}
                        className="sr-only"
                      >
                        Custom minutes for {PLATFORM_DISPLAY_NAMES[pid]}
                      </label>
                      <input
                        id={`fl-limit-custom-${pid}`}
                        type="number"
                        min={1}
                        max={1440}
                        step={1}
                        value={customMinutes[pid] ?? String(limit.dailyLimitMinutes)}
                        onChange={(e) =>
                          setCustomMinutes((prev) => ({
                            ...prev,
                            [pid]: e.target.value,
                          }))
                        }
                        className="tabular-nums h-7 w-16 rounded border px-1.5 font-mono text-[11px]"
                        style={{
                          backgroundColor: 'var(--fl-surface)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text)',
                        }}
                      />
                      <button
                        type="submit"
                        aria-label={`Apply custom limit for ${PLATFORM_DISPLAY_NAMES[pid]}`}
                        className="h-7 cursor-pointer rounded border px-2 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--fl-surface)',
                          borderColor: 'var(--fl-border)',
                          color: 'var(--fl-text-secondary)',
                        }}
                      >
                        Set
                      </button>
                    </form>
                  </div>
                </div>

                {/* Live Used Today Progress Meter */}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span
                      className="tabular-nums font-mono"
                      style={{ color: 'var(--fl-text-muted)' }}
                    >
                      Used today:{' '}
                      <strong style={{ color: 'var(--fl-text-secondary)' }}>
                        {formatMinutesLabel(limit.usedSecondsToday)}
                      </strong>{' '}
                      / {limit.dailyLimitMinutes}m
                    </span>
                    <span
                      className="tabular-nums font-mono"
                      style={{
                        color: limit.enabled ? barColor : 'var(--fl-text-muted)',
                      }}
                    >
                      {limit.enabled ? `${pct}%` : 'Limit off'}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label={`${PLATFORM_DISPLAY_NAMES[pid]} daily usage`}
                    aria-valuemin={0}
                    aria-valuemax={limit.dailyLimitMinutes}
                    aria-valuenow={Math.min(
                      Math.floor(limit.usedSecondsToday / 60),
                      limit.dailyLimitMinutes,
                    )}
                    className="h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--fl-border)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${limit.enabled ? pct : 0}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export default SchedulesLimitsTab;
