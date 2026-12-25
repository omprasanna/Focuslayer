import { browser } from 'wxt/browser';
import { broadcastEvent } from '../messaging/bus.ts';
import { BUILT_IN_PROFILE_IDS } from '../storage/defaults.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import {
  storageStore as defaultStorageStore,
  type StorageAreaLike,
  type StorageStore,
} from '../storage/store.ts';
import type {
  AppMode,
  ContextProfile,
  EffectiveState,
  FocusSchedule,
} from '../types/index.ts';
import {
  ALARM_SCHEDULE_BOUNDARY,
  BG_SCHEDULER_STATE_KEY,
} from './constants.ts';

export interface SchedulerState {
  activeScheduleId: string | null;
  activeScheduleName: string | null;
  activeScheduleProfileId: string | null;
  priorProfileId: string | null;
  priorMode: AppMode | null;
}

export interface ScheduleTransitionEvent {
  activeScheduleName: string | null;
  profileId: string;
  effectiveState: EffectiveState;
}

export interface FocusSchedulerOptions {
  store?: StorageStore;
  storageArea?: StorageAreaLike;
  onScheduleChanged?: (event: ScheduleTransitionEvent) => Promise<void>;
  onSyncBlocklist?: () => Promise<void>;
}

const DEFAULT_SCHEDULER_STATE: SchedulerState = {
  activeScheduleId: null,
  activeScheduleName: null,
  activeScheduleProfileId: null,
  priorProfileId: null,
  priorMode: null,
};

function parseTimeToMinutes(hhmm: string): number {
  const [hoursStr = '0', minsStr = '0'] = hhmm.split(':');
  return Number(hoursStr) * 60 + Number(minsStr);
}

function getOwn<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;
}

function parseSchedulerState(raw: unknown): SchedulerState {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_SCHEDULER_STATE };
  }
  const obj = raw as Record<string, unknown>;
  const priorMode =
    obj['priorMode'] === 'USER' || obj['priorMode'] === 'CREATOR'
      ? obj['priorMode']
      : null;

  return {
    activeScheduleId:
      typeof obj['activeScheduleId'] === 'string'
        ? obj['activeScheduleId']
        : null,
    activeScheduleName:
      typeof obj['activeScheduleName'] === 'string'
        ? obj['activeScheduleName']
        : null,
    activeScheduleProfileId:
      typeof obj['activeScheduleProfileId'] === 'string'
        ? obj['activeScheduleProfileId']
        : null,
    priorProfileId:
      typeof obj['priorProfileId'] === 'string' ? obj['priorProfileId'] : null,
    priorMode,
  };
}

// ---------------------------------------------------------------------------
// Pure Schedule Evaluation Helpers
// ---------------------------------------------------------------------------

export function isScheduleActiveAt(schedule: FocusSchedule, now: Date): boolean {
  if (!schedule.enabled) return false;

  const currentDay = now.getDay();
  const prevDay = (currentDay + 6) % 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = parseTimeToMinutes(schedule.startTime);
  const endMinutes = parseTimeToMinutes(schedule.endTime);

  if (startMinutes === endMinutes) {
    return schedule.daysOfWeek.includes(currentDay);
  }

  if (startMinutes < endMinutes) {
    return (
      schedule.daysOfWeek.includes(currentDay) &&
      nowMinutes >= startMinutes &&
      nowMinutes < endMinutes
    );
  }

  // Overnight window (e.g., 22:00 -> 06:00)
  return (
    (schedule.daysOfWeek.includes(currentDay) && nowMinutes >= startMinutes) ||
    (schedule.daysOfWeek.includes(prevDay) && nowMinutes < endMinutes)
  );
}

export function findActiveSchedule(
  schedules: readonly FocusSchedule[],
  profiles: Record<string, ContextProfile>,
  now: Date,
): FocusSchedule | undefined {
  return schedules.find(
    (schedule) =>
      isScheduleActiveAt(schedule, now) &&
      getOwn(profiles, schedule.profileId) !== undefined,
  );
}

/**
 * Computes the earliest strictly-future schedule boundary timestamp (start or
 * end of any enabled weekly schedule block), or `null` if no schedules exist.
 */
export function computeNextScheduleBoundaryMs(
  schedules: readonly FocusSchedule[],
  now: Date = new Date(),
): number | null {
  const nowMs = now.getTime();
  let earliest: number | null = null;

  for (const schedule of schedules) {
    if (!schedule.enabled || schedule.daysOfWeek.length === 0) continue;

    const startMinutes = parseTimeToMinutes(schedule.startTime);
    const endMinutes = parseTimeToMinutes(schedule.endTime);
    const startH = Math.floor(startMinutes / 60);
    const startM = startMinutes % 60;
    const endH = Math.floor(endMinutes / 60);
    const endM = endMinutes % 60;
    const endDayOffset = endMinutes <= startMinutes ? 1 : 0;

    // Look back 1 day to catch overnight end boundaries, and forward 7 days.
    for (let dayDelta = -1; dayDelta <= 7; dayDelta += 1) {
      const baseDate = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + dayDelta,
        0,
        0,
        0,
        0,
      );
      if (!schedule.daysOfWeek.includes(baseDate.getDay())) continue;

      const startCandidate = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate(),
        startH,
        startM,
        0,
        0,
      ).getTime();

      const endCandidate = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate() + endDayOffset,
        endH,
        endM,
        0,
        0,
      ).getTime();

      if (startCandidate > nowMs && (earliest === null || startCandidate < earliest)) {
        earliest = startCandidate;
      }
      if (endCandidate > nowMs && (earliest === null || endCandidate < earliest)) {
        earliest = endCandidate;
      }
    }
  }

  return earliest;
}

// ---------------------------------------------------------------------------
// Focus Schedule Runner
// ---------------------------------------------------------------------------

/**
 * Evaluates recurring weekly Focus Schedules via `browser.alarms`, activates
 * the bound Context Profile when a block starts, preserves the user's prior
 * profile/mode across transitions (including back-to-back blocks), and cleanly
 * restores the prior state when the schedule ends.
 */
export function createFocusScheduler(options: FocusSchedulerOptions = {}) {
  const store = options.store ?? defaultStorageStore;
  const storageArea = options.storageArea ?? browser.storage.local;
  const exclusive = createSerialQueue();

  const emitScheduleChange =
    options.onScheduleChanged ??
    (async ({ activeScheduleName, profileId, effectiveState }) => {
      await Promise.all([
        broadcastEvent('SCHEDULE_STATE_CHANGED', {
          activeScheduleName,
          profileId,
        }),
        broadcastEvent('STATE_UPDATED', { effectiveState }),
      ]);
    });

  async function readSchedulerState(): Promise<SchedulerState> {
    const raw = await storageArea.get(BG_SCHEDULER_STATE_KEY);
    return parseSchedulerState(raw[BG_SCHEDULER_STATE_KEY]);
  }

  async function writeSchedulerState(state: SchedulerState): Promise<void> {
    await storageArea.set({ [BG_SCHEDULER_STATE_KEY]: state });
  }

  async function rescheduleAlarm(now: Date = new Date()): Promise<number | null> {
    const schedules = await store.getSchedules();
    const nextBoundary = computeNextScheduleBoundaryMs(schedules, now);

    if (nextBoundary !== null) {
      await browser.alarms.create(ALARM_SCHEDULE_BOUNDARY, {
        when: nextBoundary,
      });
    } else {
      await browser.alarms.clear(ALARM_SCHEDULE_BOUNDARY);
    }

    return nextBoundary;
  }

  async function evaluateSchedules(
    now: Date = new Date(),
  ): Promise<{
    transitioned: boolean;
    activeScheduleName: string | null;
    profileId: string;
    nextBoundaryMs: number | null;
  }> {
    const [settings, profiles, schedules, prevState] = await Promise.all([
      store.getSettings(),
      store.getProfiles(),
      store.getSchedules(),
      readSchedulerState(),
    ]);

    const matching = findActiveSchedule(schedules, profiles, now);
    let transitioned = false;
    let finalProfileId =
      settings.activeProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT;

    if (matching) {
      const targetProfile = getOwn(profiles, matching.profileId);
      const isSameActiveSchedule =
        prevState.activeScheduleId === matching.id &&
        prevState.activeScheduleProfileId === matching.profileId;

      if (!isSameActiveSchedule && targetProfile) {
        finalProfileId = targetProfile.id;
        const nextSchedulerState: SchedulerState = {
          activeScheduleId: matching.id,
          activeScheduleName: matching.name,
          activeScheduleProfileId: matching.profileId,
          // Preserve original user state if transitioning directly from Schedule A -> B
          priorProfileId:
            prevState.activeScheduleId !== null
              ? prevState.priorProfileId
              : settings.activeProfileId,
          priorMode:
            prevState.activeScheduleId !== null
              ? prevState.priorMode
              : settings.activeMode,
        };

        await writeSchedulerState(nextSchedulerState);
        await store.saveSettings({
          ...settings,
          activeProfileId: targetProfile.id,
          activeMode: targetProfile.baseMode,
          updatedAt: now.toISOString(),
        });

        const effectiveState = await store.getEffectiveState({ now });
        await emitScheduleChange({
          activeScheduleName: matching.name,
          profileId: targetProfile.id,
          effectiveState,
        });
        transitioned = true;
      }
    } else if (prevState.activeScheduleId !== null) {
      const userManuallySwitched =
        settings.activeProfileId !== prevState.activeScheduleProfileId;

      if (userManuallySwitched) {
        // User changed profiles manually during the block; keep their choice.
        await writeSchedulerState({ ...DEFAULT_SCHEDULER_STATE });
        finalProfileId =
          settings.activeProfileId ?? BUILT_IN_PROFILE_IDS.DEFAULT;
        const effectiveState = await store.getEffectiveState({ now });
        await emitScheduleChange({
          activeScheduleName: null,
          profileId: finalProfileId,
          effectiveState,
        });
        transitioned = true;
      } else {
        // Schedule ended: cleanly restore the user's prior profile/mode
        const candidateProfileId = prevState.priorProfileId;
        const restoredProfileId =
          candidateProfileId && getOwn(profiles, candidateProfileId)
            ? candidateProfileId
            : BUILT_IN_PROFILE_IDS.DEFAULT;
        const restoredMode: AppMode = prevState.priorMode ?? 'USER';
        finalProfileId = restoredProfileId;

        await writeSchedulerState({ ...DEFAULT_SCHEDULER_STATE });
        await store.saveSettings({
          ...settings,
          activeProfileId: restoredProfileId,
          activeMode: restoredMode,
          updatedAt: now.toISOString(),
        });

        const effectiveState = await store.getEffectiveState({ now });
        await emitScheduleChange({
          activeScheduleName: null,
          profileId: restoredProfileId,
          effectiveState,
        });
        transitioned = true;
      }
    }

    if (transitioned && options.onSyncBlocklist) {
      await options.onSyncBlocklist();
    }

    const nextBoundaryMs = await rescheduleAlarm(now);

    return {
      transitioned,
      activeScheduleName: matching?.name ?? null,
      profileId: finalProfileId,
      nextBoundaryMs,
    };
  }

  return {
    readSchedulerState,
    evaluateSchedules: exclusive(evaluateSchedules),
    rescheduleAlarm: exclusive(rescheduleAlarm),
  };
}

export type FocusScheduler = ReturnType<typeof createFocusScheduler>;
