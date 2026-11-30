import { describe, it, expect } from 'vitest';
import { calculateGlobalDailyStreak, evaluateAutoStreakFreeze } from '../streak';

describe('calculateGlobalDailyStreak (Non-Zero Day Principle)', () => {
  it('returns 0 streak and null lastActiveDate for empty completion history', () => {
    const activeDates = new Set<string>();
    const evalDate = new Date('2026-09-23T12:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(0);
    expect(res.longestStreak).toBe(0);
    expect(res.lastActiveDate).toBeNull();
  });

  it('yields 1 day streak when at least 1 habit is completed today', () => {
    const activeDates = new Set(['2026-09-23']);
    const evalDate = new Date('2026-09-23T12:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(1);
    expect(res.longestStreak).toBe(1);
    expect(res.lastActiveDate).toBe('2026-09-23');
  });

  it('keeps streak alive across consecutive days as long as at least 1 habit was completed each day', () => {
    // Completed at least one habit on Sep 21, Sep 22, Sep 23
    const activeDates = new Set(['2026-09-21', '2026-09-22', '2026-09-23']);
    const evalDate = new Date('2026-09-23T18:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(3);
    expect(res.longestStreak).toBe(3);
    expect(res.lastActiveDate).toBe('2026-09-23');
  });

  it('preserves active streak if today has 0 completions yet (in progress / grace period)', () => {
    // Completed yesterday (Sep 22) and 2 days ago (Sep 21). Today is Sep 23 morning.
    const activeDates = new Set(['2026-09-21', '2026-09-22']);
    const evalDate = new Date('2026-09-23T08:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(2);
    expect(res.longestStreak).toBe(2);
    expect(res.lastActiveDate).toBe('2026-09-22');
  });

  it('resets global streak to 0 if yesterday had zero completions', () => {
    // Completed Sep 20, Sep 21. Sep 22 had 0 completions. Today is Sep 23.
    const activeDates = new Set(['2026-09-20', '2026-09-21']);
    const evalDate = new Date('2026-09-23T12:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(0);
    expect(res.longestStreak).toBe(2);
  });

  it('calculates longest consecutive days streak accurately across gaps and multiple streaks', () => {
    // Historical streak: Sep 1 to Sep 5 (5 days)
    // Gap: Sep 6 to Sep 9 (0 completions)
    // Recent streak: Sep 10 to Sep 12 (3 days)
    const activeDates = new Set([
      '2026-09-01',
      '2026-09-02',
      '2026-09-03',
      '2026-09-04',
      '2026-09-05',
      '2026-09-10',
      '2026-09-11',
      '2026-09-12',
    ]);
    const evalDate = new Date('2026-09-12T20:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(3);
    expect(res.longestStreak).toBe(5);
    expect(res.lastActiveDate).toBe('2026-09-12');
  });

  it('treats single completion per day identically to multiple completions on the same day', () => {
    // In Non-Zero Day, sets of dates naturally deduplicate multiple completions per day
    const activeDates = new Set(['2026-09-01', '2026-09-02']);
    const evalDate = new Date('2026-09-02T15:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate);

    expect(res.currentStreak).toBe(2);
  });

  it('preserves streak at exact count without adding +1 when yesterday was frozen', () => {
    // Active: Sep 20, 21, 22 (3-day streak). Missed & frozen: Sep 23. Today: Sep 24 morning.
    const activeDates = new Set(['2026-09-20', '2026-09-21', '2026-09-22']);
    const frozenDates = new Set(['2026-09-23']);
    const evalDate = new Date('2026-09-24T09:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate, frozenDates);

    expect(res.currentStreak).toBe(3);
    expect(res.longestStreak).toBe(3);
    expect(res.isFrozenYesterday).toBe(true);
    expect(res.lastActiveDate).toBe('2026-09-22');
  });

  it('increments streak from 3 to 4 when user completes today after a frozen yesterday', () => {
    // Active: Sep 20, 21, 22, and today Sep 24. Frozen: Sep 23.
    const activeDates = new Set(['2026-09-20', '2026-09-21', '2026-09-22', '2026-09-24']);
    const frozenDates = new Set(['2026-09-23']);
    const evalDate = new Date('2026-09-24T14:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate, frozenDates);

    expect(res.currentStreak).toBe(4);
    expect(res.longestStreak).toBe(4);
    expect(res.isFrozenYesterday).toBe(false);
    expect(res.lastActiveDate).toBe('2026-09-24');
  });

  it('bridges longestStreak across frozen days without counting frozen days as active completions', () => {
    // Sep 1, 2 (2 days) + Frozen Sep 3 + Sep 4, 5 (2 days) => longestStreak = 4
    const activeDates = new Set(['2026-09-01', '2026-09-02', '2026-09-04', '2026-09-05']);
    const frozenDates = new Set(['2026-09-03']);
    const evalDate = new Date('2026-09-10T12:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate, frozenDates);

    expect(res.currentStreak).toBe(0);
    expect(res.longestStreak).toBe(4);
    expect(res.isFrozenYesterday).toBe(false);
  });

  it('breaks streak to 0 if an unprotected missed day occurs after a frozen day', () => {
    // Active Sep 20-21, Frozen Sep 22, Unprotected miss Sep 23, Today Sep 24
    const activeDates = new Set(['2026-09-20', '2026-09-21']);
    const frozenDates = new Set(['2026-09-22']);
    const evalDate = new Date('2026-09-24T10:00:00');
    const res = calculateGlobalDailyStreak(activeDates, evalDate, frozenDates);

    expect(res.currentStreak).toBe(0);
    expect(res.longestStreak).toBe(2);
    expect(res.isFrozenYesterday).toBe(false);
  });
});

describe('evaluateAutoStreakFreeze (Duolingo Option 2 Strict Mode)', () => {
  it('NEVER activates or consumes shields when previousCurrentStreak is 0', () => {
    const activeDates = new Set(['2026-09-20']);
    const evalDate = new Date('2026-09-22T10:00:00');
    const res = evaluateAutoStreakFreeze(activeDates, new Set(), 3, 0, evalDate);

    expect(res.newlyFrozenDates).toEqual([]);
    expect(res.remainingFreezes).toBe(3);
  });

  it('NEVER activates when user has no shields available', () => {
    const activeDates = new Set(['2026-09-20', '2026-09-21', '2026-09-22']);
    const evalDate = new Date('2026-09-24T10:00:00');
    const res = evaluateAutoStreakFreeze(activeDates, new Set(), 0, 3, evalDate);

    expect(res.newlyFrozenDates).toEqual([]);
    expect(res.remainingFreezes).toBe(0);
  });

  it('automatically consumes 1 shield when 1 day is missed on a running streak', () => {
    // Streak 3 on Sep 20, 21, 22; missed Sep 23; returned Sep 24 with 2 shields
    const activeDates = new Set(['2026-09-20', '2026-09-21', '2026-09-22']);
    const evalDate = new Date('2026-09-24T10:00:00');
    const auto = evaluateAutoStreakFreeze(activeDates, new Set(), 2, 3, evalDate);

    expect(auto.newlyFrozenDates).toEqual(['2026-09-23']);
    expect(auto.remainingFreezes).toBe(1);

    // Combined with calculateGlobalDailyStreak: streak remains 3 & isFrozenYesterday = true
    const streak = calculateGlobalDailyStreak(activeDates, evalDate, new Set(auto.newlyFrozenDates));
    expect(streak.currentStreak).toBe(3);
    expect(streak.isFrozenYesterday).toBe(true);
  });

  it('Option 2 Strict Mode: consumes 1 shield on the earliest missed day even if user missed 3 consecutive days, then breaks streak', () => {
    // Active Sep 17, 18, 19 (streak 3); missed Sep 20, 21, 22; returned Sep 23 with 1 shield
    const activeDates = new Set(['2026-09-17', '2026-09-18', '2026-09-19']);
    const evalDate = new Date('2026-09-23T10:00:00');
    const auto = evaluateAutoStreakFreeze(activeDates, new Set(), 1, 3, evalDate);

    expect(auto.newlyFrozenDates).toEqual(['2026-09-20']);
    expect(auto.remainingFreezes).toBe(0);

    // Because Sep 21 & 22 were unprotected, streak resets to 0
    const streak = calculateGlobalDailyStreak(activeDates, evalDate, new Set(auto.newlyFrozenDates));
    expect(streak.currentStreak).toBe(0);
    expect(streak.isFrozenYesterday).toBe(false);
  });

  it('consumes 2 shields across 2 consecutive missed days and saves the streak', () => {
    // Active Sep 18, 19, 20 (streak 3); missed Sep 21 & 22; returned Sep 23 with 3 shields
    const activeDates = new Set(['2026-09-18', '2026-09-19', '2026-09-20']);
    const evalDate = new Date('2026-09-23T10:00:00');
    const auto = evaluateAutoStreakFreeze(activeDates, new Set(), 3, 3, evalDate);

    expect(auto.newlyFrozenDates).toEqual(['2026-09-21', '2026-09-22']);
    expect(auto.remainingFreezes).toBe(1);

    const streak = calculateGlobalDailyStreak(activeDates, evalDate, new Set(auto.newlyFrozenDates));
    expect(streak.currentStreak).toBe(3);
    expect(streak.isFrozenYesterday).toBe(true);
  });

  it('is idempotent and does not re-consume a shield for an already frozen date', () => {
    const activeDates = new Set(['2026-09-20', '2026-09-21', '2026-09-22']);
    const existingFrozen = new Set(['2026-09-23']);
    const evalDate = new Date('2026-09-24T12:00:00');
    const auto = evaluateAutoStreakFreeze(activeDates, existingFrozen, 2, 3, evalDate);

    expect(auto.newlyFrozenDates).toEqual([]);
    expect(auto.remainingFreezes).toBe(2);
  });
});
