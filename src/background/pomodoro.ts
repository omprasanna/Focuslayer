import { browser, type Browser } from 'wxt/browser';
import {
  createDefaultPomodoroConfig,
  createDefaultPomodoroRuntimeState,
  getLocalDateKey,
} from '../storage/defaults.ts';
import type { StorageAreaLike, StorageStore } from '../storage/store.ts';
import {
  PomodoroRuntimeStateSchema,
  type PomodoroConfig,
  type PomodoroPhase,
  type PomodoroRuntimeState,
} from '../types/index.ts';
import { createSerialQueue } from '../utils/serialQueue.ts';
import {
  ALARM_POMODORO_BADGE_TICK,
  ALARM_POMODORO_PHASE_END,
  BG_POMODORO_STATE_KEY,
} from './constants.ts';

export interface PomodoroAlarmsApiLike {
  create(
    name: string,
    alarmInfo: Browser.alarms.AlarmCreateInfo,
  ): Promise<void> | void;
  clear(name?: string): Promise<boolean> | boolean;
}

export interface PomodoroActionApiLike {
  setBadgeText(details: { text?: string }): Promise<void> | void;
  setBadgeBackgroundColor(details: {
    color: string;
  }): Promise<void> | void;
}

export interface PomodoroEngineOptions {
  store: StorageStore;
  storageArea?: StorageAreaLike;
  alarmsApi?: PomodoroAlarmsApiLike | null;
  actionApi?: PomodoroActionApiLike | null;
  now?: () => Date;
  onStateChanged?: (state: PomodoroRuntimeState) => Promise<void>;
}

const BADGE_COLOR_WORK = '#10b981';
const BADGE_COLOR_BREAK = '#0ea5e9';
const BADGE_COLOR_PAUSED = '#f59e0b';

function resolveDefaultAlarmsApi(): PomodoroAlarmsApiLike | null {
  try {
    const api = browser.alarms;
    if (
      api &&
      typeof api.create === 'function' &&
      typeof api.clear === 'function'
    ) {
      return api;
    }
  } catch {
    // Unavailable in non-extension test environments.
  }
  return null;
}

function resolveDefaultActionApi(): PomodoroActionApiLike | null {
  try {
    const api = browser.action;
    if (
      api &&
      typeof api.setBadgeText === 'function' &&
      typeof api.setBadgeBackgroundColor === 'function'
    ) {
      return api;
    }
  } catch {
    // Unavailable in non-extension test environments.
  }
  return null;
}

function withLiveRemainingSeconds(
  state: PomodoroRuntimeState,
  nowMs: number,
): PomodoroRuntimeState {
  if (state.status !== 'RUNNING' || state.endsAt === null) {
    return state;
  }
  return {
    ...state,
    remainingSeconds: Math.max(0, Math.ceil((state.endsAt - nowMs) / 1000)),
  };
}

function rollMidnightIfNeeded(
  state: PomodoroRuntimeState,
  todayKey: string,
): { state: PomodoroRuntimeState; changed: boolean } {
  if (state.lastResetDate === todayKey) {
    return { state, changed: false };
  }
  return {
    state: {
      ...state,
      totalFocusSecondsToday: 0,
      lastResetDate: todayKey,
    },
    changed: true,
  };
}

function advanceExpiredPhase(
  state: PomodoroRuntimeState,
  config: PomodoroConfig,
  nowMs: number,
): { state: PomodoroRuntimeState; transitioned: boolean } {
  if (state.status !== 'RUNNING' || state.endsAt === null || nowMs < state.endsAt) {
    return { state, transitioned: false };
  }

  if (state.phase === 'WORK') {
    const elapsedSeconds = Math.max(
      0,
      Math.round((state.endsAt - (state.startedAt ?? state.endsAt)) / 1000),
    );
    const completedCycles = state.completedCycles + 1;
    const nextPhase: PomodoroPhase =
      completedCycles % config.cyclesBeforeLongBreak === 0
        ? 'LONG_BREAK'
        : 'SHORT_BREAK';
    const nextDurationSec =
      (nextPhase === 'LONG_BREAK'
        ? config.longBreakMinutes
        : config.shortBreakMinutes) * 60;

    return {
      transitioned: true,
      state: {
        ...state,
        phase: nextPhase,
        status: config.autoStartBreaks ? 'RUNNING' : 'PAUSED',
        startedAt: config.autoStartBreaks ? nowMs : null,
        endsAt: config.autoStartBreaks ? nowMs + nextDurationSec * 1000 : null,
        remainingSeconds: nextDurationSec,
        completedCycles,
        totalFocusSecondsToday: state.totalFocusSecondsToday + elapsedSeconds,
      },
    };
  }

  if (state.phase === 'SHORT_BREAK' || state.phase === 'LONG_BREAK') {
    const workSec = config.workMinutes * 60;
    if (config.autoStartWork) {
      return {
        transitioned: true,
        state: {
          ...state,
          phase: 'WORK',
          status: 'RUNNING',
          startedAt: nowMs,
          endsAt: nowMs + workSec * 1000,
          remainingSeconds: workSec,
        },
      };
    }

    return {
      transitioned: true,
      state: {
        ...state,
        phase: 'IDLE',
        status: 'IDLE',
        startedAt: null,
        endsAt: null,
        remainingSeconds: workSec,
      },
    };
  }

  return { state, transitioned: false };
}

/**
 * MV3-resilient Pomodoro Focus Timer engine backed by `storage.local`,
 * `browser.alarms`, and toolbar action badge updates.
 */
export function createPomodoroEngine(options: PomodoroEngineOptions) {
  const { store } = options;
  const storageArea = options.storageArea ?? browser.storage.local;
  const alarmsApi =
    options.alarmsApi === undefined
      ? resolveDefaultAlarmsApi()
      : options.alarmsApi;
  const actionApi =
    options.actionApi === undefined
      ? resolveDefaultActionApi()
      : options.actionApi;
  const now = options.now ?? (() => new Date());
  const enqueue = createSerialQueue();

  async function readConfig(): Promise<PomodoroConfig> {
    const settings = await store.getSettings();
    return settings.pomodoro ?? createDefaultPomodoroConfig();
  }

  async function readRawState(
    config: PomodoroConfig,
    todayKey: string,
  ): Promise<PomodoroRuntimeState> {
    const raw = await storageArea.get(BG_POMODORO_STATE_KEY);
    const parsed = PomodoroRuntimeStateSchema.safeParse(
      raw[BG_POMODORO_STATE_KEY],
    );
    if (parsed.success) {
      return parsed.data;
    }
    return createDefaultPomodoroRuntimeState(config.workMinutes, todayKey);
  }

  async function writeState(state: PomodoroRuntimeState): Promise<void> {
    await storageArea.set({ [BG_POMODORO_STATE_KEY]: state });
  }

  async function updateBadge(
    state: PomodoroRuntimeState,
    nowMs: number,
  ): Promise<void> {
    if (!actionApi) return;
    try {
      const live = withLiveRemainingSeconds(state, nowMs);
      if (live.status === 'RUNNING') {
        const mins = Math.max(1, Math.ceil(live.remainingSeconds / 60));
        await actionApi.setBadgeText({ text: `${mins}m` });
        await actionApi.setBadgeBackgroundColor({
          color:
            live.phase === 'WORK' ? BADGE_COLOR_WORK : BADGE_COLOR_BREAK,
        });
      } else if (live.status === 'PAUSED') {
        await actionApi.setBadgeText({ text: 'II' });
        await actionApi.setBadgeBackgroundColor({ color: BADGE_COLOR_PAUSED });
      } else {
        await actionApi.setBadgeText({ text: '' });
      }
    } catch {
      // Ignore badge failures in restricted environments.
    }
  }

  async function syncAlarms(
    state: PomodoroRuntimeState,
    nowMs: number,
  ): Promise<void> {
    if (!alarmsApi) return;
    try {
      if (state.status === 'RUNNING' && state.endsAt !== null) {
        await alarmsApi.create(ALARM_POMODORO_PHASE_END, {
          when: Math.max(nowMs + 1000, state.endsAt),
        });
        await alarmsApi.create(ALARM_POMODORO_BADGE_TICK, {
          periodInMinutes: 1,
        });
      } else {
        await alarmsApi.clear(ALARM_POMODORO_PHASE_END);
        await alarmsApi.clear(ALARM_POMODORO_BADGE_TICK);
      }
    } catch {
      // Ignore alarm scheduling failures in restricted environments.
    }
  }

  async function finalize(
    state: PomodoroRuntimeState,
    nowMs: number,
    notify: boolean,
  ): Promise<PomodoroRuntimeState> {
    const live = withLiveRemainingSeconds(state, nowMs);
    await writeState(live);
    await syncAlarms(live, nowMs);
    await updateBadge(live, nowMs);
    if (notify && options.onStateChanged) {
      await options.onStateChanged(live);
    }
    return live;
  }

  const getState = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const advanced = advanceExpiredPhase(rolled.state, config, nowMs);

      if (rolled.changed || advanced.transitioned) {
        return finalize(advanced.state, nowMs, advanced.transitioned);
      }

      return withLiveRemainingSeconds(advanced.state, nowMs);
    },
  );

  const startWork = enqueue(
    async (
      nowDate: Date = now(),
      overrideWorkMinutes?: number,
    ): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const workSec = (overrideWorkMinutes ?? config.workMinutes) * 60;

      const next: PomodoroRuntimeState = {
        ...rolled.state,
        phase: 'WORK',
        status: 'RUNNING',
        startedAt: nowMs,
        endsAt: nowMs + workSec * 1000,
        remainingSeconds: workSec,
      };
      return finalize(next, nowMs, true);
    },
  );

  const pause = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);

      if (rolled.state.status !== 'RUNNING') {
        return withLiveRemainingSeconds(rolled.state, nowMs);
      }

      const elapsedSeconds =
        rolled.state.phase === 'WORK' && rolled.state.startedAt !== null
          ? Math.max(0, Math.round((nowMs - rolled.state.startedAt) / 1000))
          : 0;
      const remainingSeconds =
        rolled.state.endsAt !== null
          ? Math.max(1, Math.ceil((rolled.state.endsAt - nowMs) / 1000))
          : rolled.state.remainingSeconds;

      const next: PomodoroRuntimeState = {
        ...rolled.state,
        status: 'PAUSED',
        startedAt: null,
        endsAt: null,
        remainingSeconds,
        totalFocusSecondsToday:
          rolled.state.totalFocusSecondsToday + elapsedSeconds,
      };
      return finalize(next, nowMs, true);
    },
  );

  const resume = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);

      if (rolled.state.status !== 'PAUSED' || rolled.state.phase === 'IDLE') {
        return withLiveRemainingSeconds(rolled.state, nowMs);
      }

      const durationSec = Math.max(1, rolled.state.remainingSeconds);
      const next: PomodoroRuntimeState = {
        ...rolled.state,
        status: 'RUNNING',
        startedAt: nowMs,
        endsAt: nowMs + durationSec * 1000,
        remainingSeconds: durationSec,
      };
      return finalize(next, nowMs, true);
    },
  );

  const skipPhase = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const curr = rolled.state;

      if (curr.phase === 'WORK') {
        const elapsedSeconds =
          curr.status === 'RUNNING' && curr.startedAt !== null
            ? Math.max(0, Math.round((nowMs - curr.startedAt) / 1000))
            : 0;
        const completedCycles = curr.completedCycles + 1;
        const nextPhase: PomodoroPhase =
          completedCycles % config.cyclesBeforeLongBreak === 0
            ? 'LONG_BREAK'
            : 'SHORT_BREAK';
        const nextDurationSec =
          (nextPhase === 'LONG_BREAK'
            ? config.longBreakMinutes
            : config.shortBreakMinutes) * 60;

        const next: PomodoroRuntimeState = {
          ...curr,
          phase: nextPhase,
          status: config.autoStartBreaks ? 'RUNNING' : 'PAUSED',
          startedAt: config.autoStartBreaks ? nowMs : null,
          endsAt: config.autoStartBreaks
            ? nowMs + nextDurationSec * 1000
            : null,
          remainingSeconds: nextDurationSec,
          completedCycles,
          totalFocusSecondsToday: curr.totalFocusSecondsToday + elapsedSeconds,
        };
        return finalize(next, nowMs, true);
      }

      const workSec = config.workMinutes * 60;
      const next: PomodoroRuntimeState = {
        ...curr,
        phase: 'WORK',
        status: 'RUNNING',
        startedAt: nowMs,
        endsAt: nowMs + workSec * 1000,
        remainingSeconds: workSec,
      };
      return finalize(next, nowMs, true);
    },
  );

  const stop = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const elapsedSeconds =
        rolled.state.status === 'RUNNING' &&
        rolled.state.phase === 'WORK' &&
        rolled.state.startedAt !== null
          ? Math.max(0, Math.round((nowMs - rolled.state.startedAt) / 1000))
          : 0;

      const next: PomodoroRuntimeState = {
        ...createDefaultPomodoroRuntimeState(config.workMinutes, todayKey),
        totalFocusSecondsToday:
          rolled.state.totalFocusSecondsToday + elapsedSeconds,
        lastResetDate: todayKey,
      };
      return finalize(next, nowMs, true);
    },
  );

  const handlePhaseEndAlarm = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const advanced = advanceExpiredPhase(rolled.state, config, nowMs);

      if (advanced.transitioned) {
        return finalize(advanced.state, nowMs, true);
      }

      await updateBadge(rolled.state, nowMs);
      await syncAlarms(rolled.state, nowMs);
      return withLiveRemainingSeconds(rolled.state, nowMs);
    },
  );

  const handleBadgeTickAlarm = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const advanced = advanceExpiredPhase(rolled.state, config, nowMs);

      if (advanced.transitioned) {
        return finalize(advanced.state, nowMs, true);
      }

      await updateBadge(rolled.state, nowMs);
      return withLiveRemainingSeconds(rolled.state, nowMs);
    },
  );

  const resetMidnight = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      if (rolled.changed) {
        await writeState(rolled.state);
      }
      return withLiveRemainingSeconds(rolled.state, nowMs);
    },
  );

  const syncRuntime = enqueue(
    async (nowDate: Date = now()): Promise<PomodoroRuntimeState> => {
      const nowMs = nowDate.getTime();
      const todayKey = getLocalDateKey(nowDate);
      const config = await readConfig();
      const initial = await readRawState(config, todayKey);
      const rolled = rollMidnightIfNeeded(initial, todayKey);
      const advanced = advanceExpiredPhase(rolled.state, config, nowMs);

      if (rolled.changed || advanced.transitioned) {
        return finalize(advanced.state, nowMs, advanced.transitioned);
      }

      await syncAlarms(rolled.state, nowMs);
      await updateBadge(rolled.state, nowMs);
      return withLiveRemainingSeconds(rolled.state, nowMs);
    },
  );

  return {
    getState,
    startWork,
    pause,
    resume,
    skipPhase,
    stop,
    handlePhaseEndAlarm,
    handleBadgeTickAlarm,
    resetMidnight,
    syncRuntime,
  };
}

export type PomodoroEngine = ReturnType<typeof createPomodoroEngine>;
