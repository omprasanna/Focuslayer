import type { FocusSchedule } from '../types/index.ts';

const MINUTES_PER_DAY = 1440;

/**
 * Converts a 24-hour `HH:mm` string into minutes since midnight `[0, 1439]`.
 */
export function parseTimeToMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  const hours = Number(parts[0] ?? '0');
  const minutes = Number(parts[1] ?? '0');
  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return 0;
  }
  return hours * 60 + minutes;
}

/**
 * Expands a recurring weekly FocusSchedule onto the 7-day minute circle `[0, 10080)`:
 * - `start === end`: full 24h on each scheduled day.
 * - `start < end`: same-day interval `[d*1440 + start, d*1440 + end)`.
 * - `start > end`: overnight wrap split across day `d` and `(d + 1) % 7`.
 */
export function expandScheduleToWeeklyIntervals(
  schedule: FocusSchedule,
): Array<[number, number]> {
  const start = parseTimeToMinutes(schedule.startTime);
  const end = parseTimeToMinutes(schedule.endTime);
  const intervals: Array<[number, number]> = [];

  for (const day of schedule.daysOfWeek) {
    const dayStart = day * MINUTES_PER_DAY;
    const dayEnd = (day + 1) * MINUTES_PER_DAY;

    if (start === end) {
      intervals.push([dayStart, dayEnd]);
    } else if (start < end) {
      intervals.push([dayStart + start, dayStart + end]);
    } else {
      intervals.push([dayStart + start, dayEnd]);
      if (end > 0) {
        const nextDayStart = ((day + 1) % 7) * MINUTES_PER_DAY;
        intervals.push([nextDayStart, nextDayStart + end]);
      }
    }
  }

  return intervals;
}

/**
 * Finds the first enabled schedule in `existingSchedules` whose weekly time
 * intervals overlap with `candidate`. Touching boundaries (e.g. `09:00–12:00`
 * and `12:00–17:00`) do NOT overlap. Disabled candidates or disabled existing
 * schedules never conflict, and a schedule never conflicts with itself (`id`).
 */
export function findOverlappingSchedule(
  candidate: FocusSchedule,
  existingSchedules: readonly FocusSchedule[],
): FocusSchedule | null {
  if (!candidate.enabled) return null;

  const candidateIntervals = expandScheduleToWeeklyIntervals(candidate);
  if (candidateIntervals.length === 0) return null;

  for (const other of existingSchedules) {
    if (!other.enabled || other.id === candidate.id) continue;
    const otherIntervals = expandScheduleToWeeklyIntervals(other);

    for (const [a1, a2] of candidateIntervals) {
      for (const [b1, b2] of otherIntervals) {
        if (a1 < b2 && b1 < a2) {
          return other;
        }
      }
    }
  }

  return null;
}
