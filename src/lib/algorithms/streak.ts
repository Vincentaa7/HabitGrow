// src/lib/algorithms/streak.ts
import { parseDateString, toDateString } from './schedule';

export interface GlobalStreakResult {
  currentStreak: number;
  longestStreak: number;
  lastActiveDate: string | null;
  isFrozenYesterday?: boolean;
}

export interface AutoFreezeEvaluationResult {
  newlyFrozenDates: string[];
  remainingFreezes: number;
}

/**
 * Evaluates automatic Duolingo-style Streak Freeze consumption (Strict Mode / Option 2):
 * - NEVER activates if the user has no running streak (`previousCurrentStreak <= 0`) or 0 shields.
 * - Walks forward day-by-day across missed dates strictly between the last covered date
 *   (last completed or already-frozen date before today) and yesterday.
 * - Consumes 1 shield per missed day until either all missed days are covered OR shields run out.
 *   (If the user missed more consecutive days than their shields, shields are still consumed
 *   on the earliest missed days before the streak breaks on the unprotected day.)
 */
export function evaluateAutoStreakFreeze(
  activeDatesSet: Set<string>,
  existingFrozenDatesSet: Set<string>,
  availableFreezes: number,
  previousCurrentStreak: number,
  evaluationDate: Date = new Date()
): AutoFreezeEvaluationResult {
  const safeFreezes = Math.max(0, Math.floor(Number(availableFreezes) || 0));
  if (safeFreezes <= 0 || previousCurrentStreak <= 0 || !activeDatesSet || activeDatesSet.size === 0) {
    return { newlyFrozenDates: [], remainingFreezes: safeFreezes };
  }

  const evalDate = new Date(evaluationDate);
  evalDate.setHours(0, 0, 0, 0);
  const evalDateStr = toDateString(evalDate);

  // Find the most recent active or already-frozen date strictly before today
  const coveredBeforeToday = new Set<string>();
  activeDatesSet.forEach((d) => {
    if (d < evalDateStr) coveredBeforeToday.add(d);
  });
  existingFrozenDatesSet.forEach((d) => {
    if (d < evalDateStr) coveredBeforeToday.add(d);
  });

  if (coveredBeforeToday.size === 0) {
    return { newlyFrozenDates: [], remainingFreezes: safeFreezes };
  }

  const sortedCovered = Array.from(coveredBeforeToday).sort();
  const lastCoveredStr = sortedCovered[sortedCovered.length - 1];
  const lastCoveredDate = parseDateString(lastCoveredStr);
  lastCoveredDate.setHours(0, 0, 0, 0);

  const yesterday = new Date(evalDate);
  yesterday.setDate(yesterday.getDate() - 1);

  // If last covered date is yesterday (or later), no missed day occurred
  if (lastCoveredDate >= yesterday) {
    return { newlyFrozenDates: [], remainingFreezes: safeFreezes };
  }

  const newlyFrozenDates: string[] = [];
  let remainingFreezes = safeFreezes;

  const cursor = new Date(lastCoveredDate);
  cursor.setDate(cursor.getDate() + 1);

  while (cursor <= yesterday && remainingFreezes > 0) {
    const curStr = toDateString(cursor);
    if (!activeDatesSet.has(curStr) && !existingFrozenDatesSet.has(curStr)) {
      newlyFrozenDates.push(curStr);
      remainingFreezes -= 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return { newlyFrozenDates, remainingFreezes };
}

/**
 * Calculates user's Global Daily Streak based on the "Non-Zero Day" principle + Streak Freeze:
 * - Each consecutive day with >= 1 habit completed increments the global streak (+1).
 * - A frozen day (in `frozenDatesSet`) preserves the consecutive chain without breaking it,
 *   without incrementing the streak count (+0).
 * - If today has 0 completions yet, today is considered in-progress (streak is carried over
 *   from yesterday if yesterday was completed OR frozen).
 * - If yesterday was neither completed nor frozen, the streak resets to 0.
 */
export function calculateGlobalDailyStreak(
  activeDatesSet: Set<string>, // Set of 'YYYY-MM-DD' dates where at least 1 habit was completed
  evaluationDate: Date = new Date(),
  frozenDatesSet: Set<string> = new Set()
): GlobalStreakResult {
  if (!activeDatesSet || activeDatesSet.size === 0) {
    return { currentStreak: 0, longestStreak: 0, lastActiveDate: null, isFrozenYesterday: false };
  }

  const evalDate = new Date(evaluationDate);
  evalDate.setHours(0, 0, 0, 0);
  const evalDateStr = toDateString(evalDate);

  const sortedActiveDates = Array.from(activeDatesSet).sort();
  const lastActiveDate = sortedActiveDates[sortedActiveDates.length - 1];

  // Combine active + frozen dates chronologically to compute longest streak (frozen bridges chain, +0 count)
  const allCoveredDates = Array.from(new Set([...activeDatesSet, ...frozenDatesSet])).sort();

  let longestStreak = 0;
  let runningStreak = 0;
  let prevDateObj: Date | null = null;

  for (const dateStr of allCoveredDates) {
    const curDateObj = parseDateString(dateStr);
    curDateObj.setHours(0, 0, 0, 0);
    const isActive = activeDatesSet.has(dateStr);

    if (!prevDateObj) {
      runningStreak = isActive ? 1 : 0;
    } else {
      const diffDays = Math.round((curDateObj.getTime() - prevDateObj.getTime()) / (1000 * 3600 * 24));
      if (diffDays === 1) {
        if (isActive) {
          runningStreak += 1;
        }
      } else if (diffDays > 1) {
        runningStreak = isActive ? 1 : 0;
      }
    }

    if (runningStreak > longestStreak) {
      longestStreak = runningStreak;
    }
    prevDateObj = curDateObj;
  }

  // Calculate current streak relative to evalDate (today)
  const completedToday = activeDatesSet.has(evalDateStr);

  const yesterday = new Date(evalDate);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = toDateString(yesterday);
  const completedYesterday = activeDatesSet.has(yesterdayStr);
  const frozenYesterday = !completedYesterday && frozenDatesSet.has(yesterdayStr);

  // If user did not complete any habit today AND yesterday was neither completed nor frozen -> streak is 0
  if (!completedToday && !completedYesterday && !frozenYesterday) {
    return { currentStreak: 0, longestStreak, lastActiveDate, isFrozenYesterday: false };
  }

  // Walk backwards from today (if completed today) or from yesterday
  let currentStreak = 0;
  const walkDate = new Date(completedToday ? evalDate : yesterday);

  while (true) {
    const dateStr = toDateString(walkDate);
    if (activeDatesSet.has(dateStr)) {
      currentStreak += 1;
      walkDate.setDate(walkDate.getDate() - 1);
    } else if (frozenDatesSet.has(dateStr)) {
      // Frozen day bridges the chain without adding +1 to the streak count
      walkDate.setDate(walkDate.getDate() - 1);
    } else {
      break;
    }
  }

  return {
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    lastActiveDate,
    isFrozenYesterday: !completedToday && frozenYesterday && currentStreak > 0,
  };
}
