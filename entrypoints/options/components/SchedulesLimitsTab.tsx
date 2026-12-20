import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Clock,
  Hourglass,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { Switch } from '../../../src/components/Switch.tsx';
import { BUILT_IN_PROFILE_IDS } from '../../../src/storage/defaults.ts';
import {
  PLATFORM_IDS,
  type ContextProfile,
  type DailySiteLimitsMap,
  type FocusSchedule,
  type PlatformId,
} from '../../../src/types/index.ts';
import { findOverlappingSchedule } from '../../../src/utils/scheduleOverlap.ts';
import { PLATFORM_DISPLAY_NAMES } from '../tabs.ts';

export interface SchedulesLimitsTabProps {
  schedules: FocusSchedule[];
  profiles: Record<string, ContextProfile>;
  limits: DailySiteLimitsMap;
  isFrictionLocked: boolean;
  onUpsertSchedule: (schedule: FocusSchedule) => Promise<boolean>;
  onDeleteSchedule: (scheduleId: string) => Promise<boolean>;
  onUpdateSiteLimit: (
    platform: PlatformId,
    dailyLimitMinutes: number,
    enabled: boolean,
  ) => Promise<boolean>;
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
  onUpsertSchedule,
  onDeleteSchedule,
  onUpdateSiteLimit,
}: SchedulesLimitsTabProps) {
  const nameInputId = useId();
  const profileSelectId = useId();
  const startTimeId = useId();
  const endTimeId = useId();
  const overlapErrorId = useId();

  const defaultProfileId =
    profiles[BUILT_IN_PROFILE_IDS.USER_MODE]?.id ??
    profiles[BUILT_IN_PROFILE_IDS.DEFAULT]?.id ??
    Object.keys(profiles)[0] ??
    BUILT_IN_PROFILE_IDS.DEFAULT;

  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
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
    setDraft(createEmptyDraft(defaultProfileId));
  };

  const openEditEditor = (schedule: FocusSchedule) => {
    setFormError(null);
    setListError(null);
    setDraft({
      id: schedule.id,
      name: schedule.name,
      profileId: schedule.profileId,
      daysOfWeek: [...schedule.daysOfWeek],
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      enabled: schedule.enabled,
      isNew: false,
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

    setFormError(null);
    const ok = await onUpsertSchedule({
      ...draftCandidate,
      name: trimmedName,
    });
    if (ok) {
      setDraft(null);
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
            Automatically activate focus profiles during recurring hours and cap
            daily browsing time per platform.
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
                Switch modes or custom profiles automatically on a weekly cadence.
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
