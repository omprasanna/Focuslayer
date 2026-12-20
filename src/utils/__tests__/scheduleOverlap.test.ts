import { describe, expect, it } from 'vitest';
import type { FocusSchedule } from '../../types/index.ts';
import { findOverlappingSchedule } from '../scheduleOverlap.ts';

function makeSchedule(overrides: Partial<FocusSchedule>): FocusSchedule {
  return {
    id: overrides.id ?? 'sched-a',
    name: overrides.name ?? 'Block A',
    profileId: overrides.profileId ?? 'user-mode',
    daysOfWeek: overrides.daysOfWeek ?? [1, 2, 3, 4, 5],
    startTime: overrides.startTime ?? '09:00',
    endTime: overrides.endTime ?? '12:00',
    enabled: overrides.enabled ?? true,
  };
}

describe('findOverlappingSchedule', () => {
  it('detects same-day overlaps and allows touching boundaries', () => {
    const existing = [
      makeSchedule({
        id: 'morning',
        name: 'Morning',
        daysOfWeek: [1, 2, 3],
        startTime: '09:00',
        endTime: '12:00',
      }),
    ];

    // Touching boundary (12:00 -> 15:00) must NOT overlap
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'afternoon',
          daysOfWeek: [1],
          startTime: '12:00',
          endTime: '15:00',
        }),
        existing,
      ),
    ).toBeNull();

    // Overlapping by 1 minute (11:59 -> 15:00) MUST conflict
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'overlap',
          daysOfWeek: [2],
          startTime: '11:59',
          endTime: '15:00',
        }),
        existing,
      )?.id,
    ).toBe('morning');
  });

  it('handles overnight wrap-around blocks crossing midnight and week boundary', () => {
    const existing = [
      makeSchedule({
        id: 'sunday-night',
        name: 'Sunday Night',
        daysOfWeek: [6], // Saturday 22:00 -> Sunday 06:00
        startTime: '22:00',
        endTime: '06:00',
      }),
    ];

    // Sunday 05:00 -> 08:00 collides with Saturday overnight tail
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'sun-early',
          daysOfWeek: [0],
          startTime: '05:00',
          endTime: '08:00',
        }),
        existing,
      )?.id,
    ).toBe('sunday-night');

    // Sunday 06:00 -> 08:00 touches cleanly and does NOT overlap
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'sun-touch',
          daysOfWeek: [0],
          startTime: '06:00',
          endTime: '08:00',
        }),
        existing,
      ),
    ).toBeNull();
  });

  it('handles full 24-hour blocks, excludes self ID, and ignores disabled schedules', () => {
    const existing = [
      makeSchedule({
        id: 'full-day',
        name: 'All Day Focus',
        daysOfWeek: [3],
        startTime: '00:00',
        endTime: '00:00',
        enabled: true,
      }),
      makeSchedule({
        id: 'disabled-block',
        name: 'Disabled',
        daysOfWeek: [4],
        startTime: '09:00',
        endTime: '17:00',
        enabled: false,
      }),
    ];

    // Any block on day 3 collides with 24h block
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'wed-short',
          daysOfWeek: [3],
          startTime: '14:00',
          endTime: '14:30',
        }),
        existing,
      )?.id,
    ).toBe('full-day');

    // Editing self ID does not collide with itself
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'full-day',
          daysOfWeek: [3],
          startTime: '00:00',
          endTime: '00:00',
        }),
        existing,
      ),
    ).toBeNull();

    // Disabled existing schedule does not conflict
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'thu-new',
          daysOfWeek: [4],
          startTime: '10:00',
          endTime: '11:00',
        }),
        existing,
      ),
    ).toBeNull();

    // Disabled candidate does not conflict
    expect(
      findOverlappingSchedule(
        makeSchedule({
          id: 'wed-disabled',
          daysOfWeek: [3],
          startTime: '10:00',
          endTime: '11:00',
          enabled: false,
        }),
        existing,
      ),
    ).toBeNull();
  });
});
