import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStorageStore } from '../../storage/store.ts';
import type { PomodoroRuntimeState } from '../../types/index.ts';
import {
  ALARM_POMODORO_BADGE_TICK,
  ALARM_POMODORO_PHASE_END,
} from '../constants.ts';
import {
  createPomodoroEngine,
  type PomodoroActionApiLike,
  type PomodoroAlarmsApiLike,
} from '../pomodoro.ts';

describe('pomodoroEngine', () => {
  let store: ReturnType<typeof createStorageStore>;
  let clockMs: number;
  let alarmsApi: PomodoroAlarmsApiLike;
  let actionApi: PomodoroActionApiLike;
  let onStateChanged: (state: PomodoroRuntimeState) => Promise<void>;

  beforeEach(async () => {
    fakeBrowser.reset();
    clockMs = new Date(2026, 11, 20, 9, 0, 0).getTime();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(clockMs));

    alarmsApi = {
      create: vi.fn(async () => undefined),
      clear: vi.fn(async () => true),
    };
    actionApi = {
      setBadgeText: vi.fn(async () => undefined),
      setBadgeBackgroundColor: vi.fn(async () => undefined),
    };
    onStateChanged = vi.fn(async (_state: PomodoroRuntimeState) => undefined);
  });

  function makeEngine() {
    return createPomodoroEngine({
      store,
      storageArea: fakeBrowser.storage.local,
      alarmsApi,
      actionApi,
      now: () => new Date(clockMs),
      onStateChanged,
    });
  }

  it('runs start -> pause -> resume -> WORK end -> SHORT_BREAK -> WORK -> LONG_BREAK cycle with badge and alarm updates', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      pomodoro: {
        workMinutes: 25,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        cyclesBeforeLongBreak: 2,
        autoStartBreaks: true,
        autoStartWork: true,
        focusProfileId: null,
        strictBlockDuringFocus: false,
        pauseBlockingOnBreak: false,
      },
    });

    const engine = makeEngine();

    // Start 25m focus session
    const started = await engine.startWork();
    expect(started.phase).toBe('WORK');
    expect(started.status).toBe('RUNNING');
    expect(started.remainingSeconds).toBe(25 * 60);
    expect(alarmsApi.create).toHaveBeenCalledWith(ALARM_POMODORO_PHASE_END, {
      when: clockMs + 25 * 60_000,
    });
    expect(alarmsApi.create).toHaveBeenCalledWith(ALARM_POMODORO_BADGE_TICK, {
      periodInMinutes: 1,
    });
    expect(actionApi.setBadgeText).toHaveBeenCalledWith({ text: '25m' });

    // Advance 10m and pause
    clockMs += 10 * 60_000;
    const paused = await engine.pause();
    expect(paused.status).toBe('PAUSED');
    expect(paused.remainingSeconds).toBe(15 * 60);
    expect(paused.totalFocusSecondsToday).toBe(10 * 60);
    expect(alarmsApi.clear).toHaveBeenCalledWith(ALARM_POMODORO_PHASE_END);
    expect(actionApi.setBadgeText).toHaveBeenCalledWith({ text: 'II' });

    // Resume and let remaining 15m finish -> SHORT_BREAK auto-starts
    const resumed = await engine.resume();
    expect(resumed.status).toBe('RUNNING');
    clockMs += 15 * 60_000;
    const afterWork1 = await engine.handlePhaseEndAlarm();
    expect(afterWork1.phase).toBe('SHORT_BREAK');
    expect(afterWork1.status).toBe('RUNNING');
    expect(afterWork1.completedCycles).toBe(1);
    expect(afterWork1.totalFocusSecondsToday).toBe(25 * 60);

    // Finish short break -> WORK #2 auto-starts
    clockMs += 5 * 60_000;
    const work2 = await engine.handlePhaseEndAlarm();
    expect(work2.phase).toBe('WORK');
    expect(work2.status).toBe('RUNNING');

    // Finish WORK #2 -> LONG_BREAK on cycle 2
    clockMs += 25 * 60_000;
    const longBreak = await engine.handlePhaseEndAlarm();
    expect(longBreak.phase).toBe('LONG_BREAK');
    expect(longBreak.completedCycles).toBe(2);
    expect(longBreak.remainingSeconds).toBe(15 * 60);
    expect(onStateChanged).toHaveBeenCalled();
  });

  it('respects autoStartBreaks=false and autoStartWork=false, skipPhase, stop, and midnight rollover', async () => {
    const settings = await store.getSettings();
    await store.saveSettings({
      ...settings,
      pomodoro: {
        workMinutes: 10,
        shortBreakMinutes: 3,
        longBreakMinutes: 10,
        cyclesBeforeLongBreak: 4,
        autoStartBreaks: false,
        autoStartWork: false,
        focusProfileId: null,
        strictBlockDuringFocus: false,
        pauseBlockingOnBreak: false,
      },
    });

    const engine = makeEngine();
    await engine.startWork();

    // Advance 4m then skip WORK -> credits 4m, lands PAUSED on SHORT_BREAK
    clockMs += 4 * 60_000;
    const skippedToBreak = await engine.skipPhase();
    expect(skippedToBreak.phase).toBe('SHORT_BREAK');
    expect(skippedToBreak.status).toBe('PAUSED');
    expect(skippedToBreak.completedCycles).toBe(1);
    expect(skippedToBreak.totalFocusSecondsToday).toBe(4 * 60);

    // Skip from break -> starts WORK immediately
    const backToWork = await engine.skipPhase();
    expect(backToWork.phase).toBe('WORK');
    expect(backToWork.status).toBe('RUNNING');

    // Finish WORK -> paused break; resume & finish break -> returns to IDLE
    clockMs += 10 * 60_000;
    const breakPaused = await engine.handlePhaseEndAlarm();
    expect(breakPaused.status).toBe('PAUSED');
    await engine.resume();
    clockMs += 3 * 60_000;
    const idleAfterBreak = await engine.handlePhaseEndAlarm();
    expect(idleAfterBreak.phase).toBe('IDLE');
    expect(idleAfterBreak.status).toBe('IDLE');
    expect(actionApi.setBadgeText).toHaveBeenLastCalledWith({ text: '' });

    // Midnight rollover resets totalFocusSecondsToday while keeping IDLE
    clockMs += 24 * 60 * 60_000;
    const rolled = await engine.resetMidnight();
    expect(rolled.totalFocusSecondsToday).toBe(0);

    // Stop mid-WORK credits elapsed focus seconds, clears completed cycles, and resets clock
    await engine.startWork();
    clockMs += 3 * 60_000;
    const stopped = await engine.stop();
    expect(stopped.phase).toBe('IDLE');
    expect(stopped.completedCycles).toBe(0);
    expect(stopped.remainingSeconds).toBe(10 * 60);
    expect(stopped.totalFocusSecondsToday).toBe(3 * 60);
  });
});
