import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BUILT_IN_PROFILE_IDS } from '../../storage/defaults.ts';
import { createStorageStore } from '../../storage/store.ts';
import { ALARM_SCHEDULE_BOUNDARY } from '../constants.ts';
import {
  computeNextScheduleBoundaryMs,
  createFocusScheduler,
} from '../scheduler.ts';

describe('focusScheduler', () => {
  let store: ReturnType<typeof createStorageStore>;

  beforeEach(async () => {
    fakeBrowser.reset();
    store = createStorageStore(fakeBrowser.storage.local);
    await store.initializeStorage(new Date(2026, 11, 20, 8, 0, 0)); // Sunday
  });

  it('computes exact next start/end boundaries for same-day and overnight schedules', () => {
    const sunday8am = new Date(2026, 11, 20, 8, 0, 0); // Day 0
    const nextStart = computeNextScheduleBoundaryMs(
      [
        {
          id: 'morning',
          name: 'Morning Focus',
          profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
          daysOfWeek: [0],
          startTime: '09:00',
          endTime: '12:00',
          enabled: true,
        },
      ],
      sunday8am,
    );
    expect(nextStart).toBe(new Date(2026, 11, 20, 9, 0, 0).getTime());

    // Inside overnight block (Saturday 22:00 -> Sunday 06:00) at Sunday 02:00
    const sunday2am = new Date(2026, 11, 20, 2, 0, 0);
    const nextEnd = computeNextScheduleBoundaryMs(
      [
        {
          id: 'overnight',
          name: 'Overnight Lock',
          profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
          daysOfWeek: [6], // Saturday
          startTime: '22:00',
          endTime: '06:00',
          enabled: true,
        },
      ],
      sunday2am,
    );
    expect(nextEnd).toBe(new Date(2026, 11, 20, 6, 0, 0).getTime());
  });

  it('activates bound profile at start, preserves prior state across back-to-back blocks, and restores on end', async () => {
    const transitions: Array<{ activeScheduleName: string | null; profileId: string }> = [];
    const onScheduleChanged = vi.fn(async (event) => {
      transitions.push({
        activeScheduleName: event.activeScheduleName,
        profileId: event.profileId,
      });
    });

    // User starts in Creator Mode
    await store.activateProfile(BUILT_IN_PROFILE_IDS.CREATOR_MODE);

    await store.upsertSchedule({
      id: 'block-1',
      name: 'Deep Work',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0],
      startTime: '09:00',
      endTime: '11:00',
      enabled: true,
    });
    await store.upsertSchedule({
      id: 'block-2',
      name: 'Calm Reading',
      profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
      daysOfWeek: [0],
      startTime: '11:00',
      endTime: '12:00',
      enabled: true,
    });

    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
      onScheduleChanged,
    });

    // 08:30 -> idle, alarm scheduled for 09:00
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 8, 30, 0));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );
    expect((await fakeBrowser.alarms.get(ALARM_SCHEDULE_BOUNDARY))?.scheduledTime).toBe(
      new Date(2026, 11, 20, 9, 0, 0).getTime(),
    );

    // 09:00 -> enters Deep Work (USER_MODE)
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 9, 0, 0));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.USER_MODE,
    );
    expect((await store.getSettings()).activeMode).toBe('USER');

    // 11:00 -> transitions directly to Calm Reading (NO_NUMBERS) while keeping CREATOR_MODE as prior
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 11, 0, 0));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.NO_NUMBERS,
    );
    expect((await scheduler.readSchedulerState()).priorProfileId).toBe(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );

    // 12:00 -> exits all schedules and cleanly restores Creator Mode!
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 12, 0, 0));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.CREATOR_MODE,
    );
    expect((await store.getSettings()).activeMode).toBe('CREATOR');

    expect(transitions).toEqual([
      { activeScheduleName: 'Deep Work', profileId: BUILT_IN_PROFILE_IDS.USER_MODE },
      { activeScheduleName: 'Calm Reading', profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS },
      { activeScheduleName: null, profileId: BUILT_IN_PROFILE_IDS.CREATOR_MODE },
    ]);
  });

  it('clears the boundary alarm when no enabled schedules exist', async () => {
    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
    });

    await fakeBrowser.alarms.create(ALARM_SCHEDULE_BOUNDARY, {
      when: Date.now() + 60_000,
    });
    const res = await scheduler.evaluateSchedules(new Date(2026, 11, 20, 9, 0, 0));
    expect(res.nextBoundaryMs).toBeNull();
    expect(await fakeBrowser.alarms.get(ALARM_SCHEDULE_BOUNDARY)).toBeUndefined();
  });

  it('preserves a manual profile switch when the active schedule ends', async () => {
    const onScheduleChanged = vi.fn(async () => {});
    await store.activateProfile(BUILT_IN_PROFILE_IDS.CREATOR_MODE);

    await store.upsertSchedule({
      id: 'focus-block',
      name: 'Morning Focus',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0],
      startTime: '09:00',
      endTime: '11:00',
      enabled: true,
    });

    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
      onScheduleChanged,
    });

    // 09:00 -> schedule activates USER_MODE
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 9, 0, 0));
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.USER_MODE,
    );

    // User manually switches to NO_NUMBERS while schedule is running
    await store.activateProfile(BUILT_IN_PROFILE_IDS.NO_NUMBERS);

    // 10:00 -> re-evaluating mid-schedule returns the user's manual profile
    const midResult = await scheduler.evaluateSchedules(
      new Date(2026, 11, 20, 10, 0, 0),
    );
    expect(midResult.transitioned).toBe(false);
    expect(midResult.profileId).toBe(BUILT_IN_PROFILE_IDS.NO_NUMBERS);

    // 11:00 -> schedule ends; user's manual switch must be preserved
    const endResult = await scheduler.evaluateSchedules(
      new Date(2026, 11, 20, 11, 0, 0),
    );
    expect(endResult.transitioned).toBe(true);
    expect(endResult.profileId).toBe(BUILT_IN_PROFILE_IDS.NO_NUMBERS);
    expect((await store.getSettings()).activeProfileId).toBe(
      BUILT_IN_PROFILE_IDS.NO_NUMBERS,
    );
    expect((await scheduler.readSchedulerState()).activeScheduleId).toBeNull();
    expect(onScheduleChanged).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activeScheduleName: null,
        profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
      }),
    );
  });

  it('invokes onSyncBlocklist whenever a schedule starts, switches, or ends', async () => {
    const onSyncBlocklist = vi.fn(async () => {});
    await store.upsertSchedule({
      id: 'bw-1',
      name: 'Block A',
      profileId: BUILT_IN_PROFILE_IDS.USER_MODE,
      daysOfWeek: [0],
      startTime: '09:00',
      endTime: '10:00',
      enabled: true,
      blockedDomains: [{ domain: 'espn.com', matchSubdomains: true }],
    });
    await store.upsertSchedule({
      id: 'bw-2',
      name: 'Block B',
      profileId: BUILT_IN_PROFILE_IDS.NO_NUMBERS,
      daysOfWeek: [0],
      startTime: '10:00',
      endTime: '11:00',
      enabled: true,
      enableWhitelistOnly: true,
    });

    const scheduler = createFocusScheduler({
      store,
      storageArea: fakeBrowser.storage.local,
      onSyncBlocklist,
    });

    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 8, 30, 0));
    expect(onSyncBlocklist).toHaveBeenCalledTimes(0);

    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 9, 0, 0));
    expect(onSyncBlocklist).toHaveBeenCalledTimes(1);

    // No transition mid-block
    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 9, 30, 0));
    expect(onSyncBlocklist).toHaveBeenCalledTimes(1);

    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 10, 0, 0));
    expect(onSyncBlocklist).toHaveBeenCalledTimes(2);

    await scheduler.evaluateSchedules(new Date(2026, 11, 20, 11, 0, 0));
    expect(onSyncBlocklist).toHaveBeenCalledTimes(3);
  });
});
