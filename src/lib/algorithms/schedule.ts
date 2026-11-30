// src/lib/algorithms/schedule.ts
import { Habit, HabitSchedule } from '@/types/database';

export function toDateString(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDateString(str: string): Date {
  const parts = str.split('T')[0].split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

/**
 * Determines if a habit is scheduled to be performed on a specific date.
 * Strictly respects habit frequency:
 * - DAILY: Always scheduled if within start_date and end_date.
 * - SELECTED_DAYS: Scheduled if the date's day of week matches one of the habit_schedules entries.
 */
export function isHabitScheduledOnDate(
  habit: Pick<Habit, 'frequency_type' | 'start_date' | 'end_date' | 'is_active' | 'is_archived'>,
  schedules: HabitSchedule[],
  date: Date | string
): boolean {
  if (!habit.is_active || habit.is_archived) return false;

  const targetDate = typeof date === 'string' ? parseDateString(date) : new Date(date);
  targetDate.setHours(0, 0, 0, 0);

  const startDate = parseDateString(habit.start_date);
  startDate.setHours(0, 0, 0, 0);
  if (targetDate < startDate) return false;

  if (habit.end_date) {
    const endDate = parseDateString(habit.end_date);
    endDate.setHours(23, 59, 59, 999);
    if (targetDate > endDate) return false;
  }

  if (habit.frequency_type === 'DAILY') {
    return true;
  }

  if (habit.frequency_type === 'SELECTED_DAYS') {
    const dayOfWeek = targetDate.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    return schedules.some((s) => s.day_of_week === dayOfWeek);
  }

  return false;
}

/**
 * Returns all scheduled dates for a habit within a date range [startDate, endDate].
 */
export function getScheduledDatesInRange(
  habit: Pick<Habit, 'frequency_type' | 'start_date' | 'end_date' | 'is_active' | 'is_archived'>,
  schedules: HabitSchedule[],
  rangeStart: Date,
  rangeEnd: Date
): string[] {
  const result: string[] = [];
  const current = new Date(rangeStart);
  current.setHours(0, 0, 0, 0);

  const end = new Date(rangeEnd);
  end.setHours(0, 0, 0, 0);

  while (current <= end) {
    if (isHabitScheduledOnDate(habit, schedules, current)) {
      result.push(toDateString(current));
    }
    current.setDate(current.getDate() + 1);
  }

  return result;
}

/**
 * Determines whether updating a habit's schedule introduces new weekdays
 * that were NOT previously scheduled (e.g. SELECTED_DAYS -> DAILY or adding new days
 * to SELECTED_DAYS). Narrowing DAILY -> SELECTED_DAYS returns false because all chosen
 * days already have genuine historical data.
 */
export function didScheduleExpand(
  oldFrequency: 'DAILY' | 'SELECTED_DAYS',
  oldDays: number[],
  newFrequency: 'DAILY' | 'SELECTED_DAYS',
  newDays: number[]
): boolean {
  if (oldFrequency === 'DAILY') {
    return false;
  }

  if (newFrequency === 'DAILY') {
    const oldSet = new Set(oldDays);
    return oldSet.size < 7;
  }

  const oldSet = new Set(oldDays);
  return newDays.some((day) => !oldSet.has(day));
}

export interface CompletionDateValidation {
  valid: boolean;
  normalizedDate: string;
  reason?: string;
}

/**
 * Strictly validates that a habit completion request targets TODAY in the user's server-stored timezone.
 * - Blocks ALL future dates (> today).
 * - Blocks ALL backdated past dates (< today), with a narrow 5-minute midnight rollover grace window
 *   (00:00-00:04 local time) so honest clicks right at 23:59:59 with network latency aren't unfairly rejected.
 */
export function validateCompletionDate(
  requestedDateStr: string | undefined,
  now: Date = new Date(),
  userTimezone: string = 'Asia/Jakarta'
): CompletionDateValidation {
  const effectiveTz = userTimezone && userTimezone !== 'UTC' ? userTimezone : 'Asia/Jakarta';

  let year = '';
  let month = '';
  let day = '';
  let hour = 0;
  let minute = 0;

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: effectiveTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    year = parts.find((p) => p.type === 'year')?.value || '';
    month = parts.find((p) => p.type === 'month')?.value || '';
    day = parts.find((p) => p.type === 'day')?.value || '';
    const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    hour = rawHour === 24 ? 0 : rawHour;
    minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  } catch {
    // Fallback to Jakarta if an invalid IANA timezone string was stored
    const jakartaParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    year = jakartaParts.find((p) => p.type === 'year')?.value || '';
    month = jakartaParts.find((p) => p.type === 'month')?.value || '';
    day = jakartaParts.find((p) => p.type === 'day')?.value || '';
    const rawHour = Number(jakartaParts.find((p) => p.type === 'hour')?.value ?? 0);
    hour = rawHour === 24 ? 0 : rawHour;
    minute = Number(jakartaParts.find((p) => p.type === 'minute')?.value ?? 0);
  }

  const serverTodayStr = `${year}-${month}-${day}`;
  if (!requestedDateStr) {
    return { valid: true, normalizedDate: serverTodayStr };
  }

  const trimmed = requestedDateStr.trim().split('T')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      valid: false,
      normalizedDate: serverTodayStr,
      reason: 'Format tanggal tidak valid (gunakan YYYY-MM-DD).',
    };
  }

  if (trimmed === serverTodayStr) {
    return { valid: true, normalizedDate: trimmed };
  }

  if (trimmed > serverTodayStr) {
    return {
      valid: false,
      normalizedDate: serverTodayStr,
      reason: 'Tidak dapat menyelesaikan kebiasaan untuk tanggal di masa depan.',
    };
  }

  // Check narrow 5-minute midnight rollover grace window for yesterday (00:00 - 00:04 local time)
  const yesterdayObj = parseDateString(serverTodayStr);
  yesterdayObj.setDate(yesterdayObj.getDate() - 1);
  const serverYesterdayStr = toDateString(yesterdayObj);
  const minutesSinceMidnight = hour * 60 + minute;

  if (trimmed === serverYesterdayStr && minutesSinceMidnight < 5) {
    return { valid: true, normalizedDate: trimmed };
  }

  return {
    valid: false,
    normalizedDate: serverTodayStr,
    reason: 'Tidak dapat menyelesaikan kebiasaan untuk tanggal yang sudah lewat (backdate tidak diizinkan).',
  };
}
