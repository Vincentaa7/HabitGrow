// src/lib/algorithms/__tests__/prediction.test.ts
import { describe, it, expect } from 'vitest';
import {
  predictHabitFailureRisk,
  isHabitEligibleForPrediction,
  MAX_DAILY_WORKLOAD_POINTS,
  C5_NO_COMPLETION_FALLBACK,
  SAW_WEIGHTS,
  getMaturityFragilityScore,
  getLateHourPenaltyScore,
} from '../prediction';
import { Habit, HabitSchedule } from '@/types/database';
import { didScheduleExpand, toDateString } from '../schedule';

describe('predictHabitFailureRisk', () => {
  const baseHabit: Habit = {
    id: 'habit-1',
    user_id: 'user-1',
    category_id: null,
    name: 'Push-up 20x',
    description: null,
    icon: 'dumbbell',
    color: '#10b981',
    difficulty: 'MEDIUM',
    frequency_type: 'DAILY',
    target_value: 20,
    target_unit: 'kali',
    start_date: '2026-08-01',
    end_date: null,
    reminder_time: '20:00:00',
    is_active: true,
    is_archived: false,
    created_at: '2026-08-01T00:00:00Z',
    updated_at: '2026-08-01T00:00:00Z',
  };

  const schedules: HabitSchedule[] = [];

  it('predicts low failure probability for a well-maintained, consistent habit', () => {
    // 21 days of perfect completions done in the afternoon
    const evalDate = new Date(2026, 8, 24); // Sept 24, 2026
    const completions = [];
    for (let i = 1; i <= 21; i++) {
      const d = new Date(evalDate);
      d.setDate(d.getDate() - i);
      const dateStr = toDateString(d);
      completions.push({
        habit_id: 'habit-1',
        date: dateStr,
        completed_at: `${dateStr}T14:30:00+07:00`,
        value: 20,
      });
    }

    const prediction = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions,
      evaluationDate: evalDate,
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 5,
    });

    expect(prediction.failure_probability).toBeLessThan(35);
    expect(prediction.risk_level).toBe('MODERATE');
  });

  it('predicts high failure probability when recent 14-day miss rate is high and done late at night', () => {
    const evalDate = new Date(2026, 8, 24); // Sept 24, 2026
    // Only 2 completions in last 14 days, and both done at 23:30 WIB (near midnight)
    const completions = [
      {
        habit_id: 'habit-1',
        date: '2026-09-20',
        completed_at: '2026-09-20T23:30:00+07:00',
        value: 20,
      },
      {
        habit_id: 'habit-1',
        date: '2026-09-15',
        completed_at: '2026-09-15T23:45:00+07:00',
        value: 20,
      },
    ];

    const prediction = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions,
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 7,
      totalDifficultyPointsToday: 14, // high workload
    });

    expect(prediction.factor_breakdown.late_hour_score).toBe(100);
    expect(prediction.failure_probability).toBeGreaterThanOrEqual(65);
    expect(prediction.suggested_action.type).toBe('LOWER_TARGET');
    expect(prediction.suggested_action.suggested_target_value).toBe(10);
  });

  it('suggests CHECKLIST_2MIN (2-Minute Rule) for habit with target_value of 1', () => {
    const evalDate = new Date(2026, 8, 24);
    const habitSingle: Habit = {
      ...baseHabit,
      id: 'habit-reading',
      name: 'Membaca Buku',
      target_value: 1,
      target_unit: 'sesi',
      created_at: '2026-09-08T00:00:00Z', // 16 days old (in 14-21 day early post-baseline window)
    };

    const prediction = predictHabitFailureRisk({
      habit: habitSingle,
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 8,
      totalDifficultyPointsToday: 15,
    });

    expect(prediction.suggested_action.type).toBe('CHECKLIST_2MIN');
    expect(prediction.suggested_action.message).toContain('prinsip 2 menit');
    expect(prediction.primary_factor).toBeDefined();
  });

  it('converts 1 jam to 30 menit for LOWER_TARGET action', () => {
    const evalDate = new Date(2026, 8, 24);
    const habitHour: Habit = {
      ...baseHabit,
      id: 'habit-study',
      name: 'Belajar Koding',
      target_value: 1,
      target_unit: 'jam',
      created_at: '2026-08-01T00:00:00Z',
    };

    const prediction = predictHabitFailureRisk({
      habit: habitHour,
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 6,
      totalDifficultyPointsToday: 12,
    });

    expect(prediction.suggested_action.type).toBe('LOWER_TARGET');
    expect(prediction.suggested_action.suggested_target_value).toBe(30);
    expect(prediction.suggested_action.suggested_target_unit).toBe('menit');
    expect(prediction.suggested_action.message).toContain('30 menit');
  });

  it('converts 1 liter to 500 ml for LOWER_TARGET action', () => {
    const evalDate = new Date(2026, 8, 24);
    const habitWater: Habit = {
      ...baseHabit,
      id: 'habit-water',
      name: 'Minum Air',
      target_value: 1,
      target_unit: 'liter',
      created_at: '2026-08-01T00:00:00Z',
    };

    const prediction = predictHabitFailureRisk({
      habit: habitWater,
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 5,
      totalDifficultyPointsToday: 10,
    });

    expect(prediction.suggested_action.type).toBe('LOWER_TARGET');
    expect(prediction.suggested_action.suggested_target_value).toBe(500);
    expect(prediction.suggested_action.suggested_target_unit).toBe('ml');
    expect(prediction.suggested_action.message).toContain('500 ml');
  });

  it('assigns C4 maturity score across all 4 normalized ordinal tiers (14-21d, 22-30d, 31-59d, >=60d)', () => {
    const evalDate = new Date(2026, 8, 25); // Sept 25, 2026

    // Boundary check via pure helper (including < 14 days internal consistency)
    expect(getMaturityFragilityScore(5)).toBe(1.0);
    expect(getMaturityFragilityScore(14)).toBe(1.0);
    expect(getMaturityFragilityScore(21)).toBe(1.0);
    expect(getMaturityFragilityScore(22)).toBe(0.75);
    expect(getMaturityFragilityScore(30)).toBe(0.75);
    expect(getMaturityFragilityScore(31)).toBe(0.5);
    expect(getMaturityFragilityScore(59)).toBe(0.5);
    expect(getMaturityFragilityScore(60)).toBe(0.25);

    // Tier 1: 15 days old (14-21 days) -> ordinal 4/4 = 1.00 (100%)
    const tier1 = predictHabitFailureRisk({
      habit: { ...baseHabit, created_at: '2026-09-10T00:00:00Z' },
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(tier1.factor_breakdown.maturity_score).toBe(100);

    // Tier 2: 24 days old (22-30 days) -> ordinal 3/4 = 0.75 (75%)
    const tier2 = predictHabitFailureRisk({
      habit: { ...baseHabit, created_at: '2026-09-01T00:00:00Z' },
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(tier2.factor_breakdown.maturity_score).toBe(75);

    // Tier 3: 40 days old (31-59 days) -> ordinal 2/4 = 0.50 (50%)
    const tier3 = predictHabitFailureRisk({
      habit: { ...baseHabit, created_at: '2026-08-16T00:00:00Z' },
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(tier3.factor_breakdown.maturity_score).toBe(50);

    // Tier 4: 65 days old (>= 60 days) -> ordinal 1/4 = 0.25 (25%)
    const tier4 = predictHabitFailureRisk({
      habit: { ...baseHabit, created_at: '2026-07-22T00:00:00Z' },
      schedules,
      completions: [],
      evaluationDate: evalDate,
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(tier4.factor_breakdown.maturity_score).toBe(25);
  });

  it('accurately evaluates C5 late_hour_score across all 5 ordinal categories using Indonesian timezone (WIB)', () => {
    const evalDate = new Date(2026, 8, 25); // Sept 25, 2026

    // Pure helper check across all 5 ordinal buckets (0/4 .. 4/4)
    expect(getLateHourPenaltyScore(0)).toBe(0.0);
    expect(getLateHourPenaltyScore(11)).toBe(0.0);
    expect(getLateHourPenaltyScore(12)).toBe(0.25);
    expect(getLateHourPenaltyScore(15)).toBe(0.25);
    expect(getLateHourPenaltyScore(16)).toBe(0.5);
    expect(getLateHourPenaltyScore(19)).toBe(0.5);
    expect(getLateHourPenaltyScore(20)).toBe(0.75);
    expect(getLateHourPenaltyScore(21)).toBe(0.75);
    expect(getLateHourPenaltyScore(22)).toBe(1.0);
    expect(getLateHourPenaltyScore(23)).toBe(1.0);

    // Case A: User completes at 22:30 WIB -> stored in DB as 15:30:00.000Z (UTC)
    // Should be detected as 22:30 Larut Malam (ordinal 4/4 -> score 100), NOT 15:30 Siang (25)
    const lateNightWib = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: [
        {
          habit_id: 'habit-1',
          date: '2026-09-24',
          completed_at: '2026-09-24T15:30:00.000Z',
          value: 20,
        },
      ],
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(lateNightWib.factor_breakdown.late_hour_score).toBe(100);

    // Case B: User completes at 06:00 morning WIB -> stored in DB as 23:00:00.000Z previous day (UTC)
    // Should be detected as 06:00 Pagi (ordinal 0/4 -> score 0), NOT 23:00 Larut Malam (100)
    const earlyMorningWib = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: [
        {
          habit_id: 'habit-1',
          date: '2026-09-24',
          completed_at: '2026-09-23T23:00:00.000Z',
          value: 20,
        },
      ],
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(earlyMorningWib.factor_breakdown.late_hour_score).toBe(0);

    // Case C: User completes the NEW day's habit right after midnight (00:35 WIB, date = new day)
    // Deadline is 23:59 that day, so 00:35 is Pagi (< 12:00 -> ordinal 0/4 = 0)
    const justAfterMidnightWib = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: [
        {
          habit_id: 'habit-1',
          date: '2026-09-24',
          completed_at: '2026-09-24T00:35:00+07:00',
          value: 20,
        },
      ],
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(justAfterMidnightWib.factor_breakdown.late_hour_score).toBe(0);

    // Case D: Zero completions in 14-day window falls back to neutral midpoint (ordinal 2/4 = 0.50 -> 50)
    const noCompletionsFallback = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: [],
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(C5_NO_COMPLETION_FALLBACK).toBe(0.5);
    expect(noCompletionsFallback.factor_breakdown.late_hour_score).toBe(50);
  });

  it('preserves zero false-alarm invariant: C1=0 and C2=0 under extreme C3=1, C4=1, C5=1 yields V_i = 0.45 (< 50%)', () => {
    const evalDate = new Date(2026, 8, 25); // Sept 25, 2026
    // Habit is 16 days old (14-21 day tier -> C4 = 1.00) and completed all 14 past days at 23:30 WIB (C5 = 1.00)
    const extremeConsistentHabit: Habit = {
      ...baseHabit,
      start_date: '2026-09-09',
      created_at: '2026-09-09T00:00:00Z',
    };
    const completions = [];
    for (let i = 1; i <= 14; i++) {
      const d = new Date(evalDate);
      d.setDate(d.getDate() - i);
      const dateStr = toDateString(d);
      completions.push({
        habit_id: 'habit-1',
        date: dateStr,
        completed_at: `${dateStr}T23:30:00+07:00`,
        value: 20,
      });
    }

    const prediction = predictHabitFailureRisk({
      habit: extremeConsistentHabit,
      schedules,
      completions,
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 8,
      totalDifficultyPointsToday: MAX_DAILY_WORKLOAD_POINTS, // C3 = 16/16 = 1.00
    });

    expect(SAW_WEIGHTS.WORKLOAD + SAW_WEIGHTS.MATURITY + SAW_WEIGHTS.LATE_HOUR).toBeCloseTo(0.45, 5);
    expect(prediction.factor_breakdown.miss_rate_score).toBe(0);
    expect(prediction.factor_breakdown.weekday_vulnerability_score).toBe(0);
    expect(prediction.factor_breakdown.workload_score).toBe(100);
    expect(prediction.factor_breakdown.maturity_score).toBe(100);
    expect(prediction.factor_breakdown.late_hour_score).toBe(100);
    expect(prediction.failure_probability).toBe(45);
    expect(prediction.failure_probability).toBeLessThan(50);
  });

  it('guarantees zero morning penalty: completions consistently before 12:00 yield C5 = 0.00', () => {
    const evalDate = new Date(2026, 8, 25);
    const morningCompletions = [
      { habit_id: 'habit-1', date: '2026-09-24', completed_at: '2026-09-24T06:15:00+07:00', value: 20 },
      { habit_id: 'habit-1', date: '2026-09-23', completed_at: '2026-09-23T08:45:00+07:00', value: 20 },
      { habit_id: 'habit-1', date: '2026-09-22', completed_at: '2026-09-22T11:59:00+07:00', value: 20 },
    ];

    const prediction = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: morningCompletions,
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });

    expect(prediction.factor_breakdown.late_hour_score).toBe(0);
  });

  it('computes C5 via per-event averaging: 07:00 (0.00) and 23:00 (1.00) yields 0.50 (not 15:00 -> 0.25)', () => {
    const evalDate = new Date(2026, 8, 25);
    const mixedCompletions = [
      { habit_id: 'habit-1', date: '2026-09-24', completed_at: '2026-09-24T07:00:00+07:00', value: 20 },
      { habit_id: 'habit-1', date: '2026-09-23', completed_at: '2026-09-23T23:00:00+07:00', value: 20 },
    ];

    const prediction = predictHabitFailureRisk({
      habit: baseHabit,
      schedules,
      completions: mixedCompletions,
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });

    // (0.00 + 1.00) / 2 = 0.50 (50%), NOT average raw hour 15:00 which would be 0.25 (25%)
    expect(prediction.factor_breakdown.late_hour_score).toBe(50);
  });
});

describe('isHabitEligibleForPrediction', () => {
  const evalDate = new Date(2026, 8, 25); // Sept 25, 2026

  it('returns false for habits created on the same day (0 days old)', () => {
    const habit = {
      created_at: '2026-09-25T10:00:00Z',
      start_date: '2026-09-25',
    };
    expect(isHabitEligibleForPrediction(habit, evalDate)).toBe(false);
  });

  it('returns false for habits younger than 14 days (e.g. 3, 7, and 13 days old)', () => {
    const habit3Days = {
      created_at: '2026-09-22T08:00:00Z',
      start_date: '2026-09-22',
    };
    const habit7Days = {
      created_at: '2026-09-18T14:00:00Z',
      start_date: '2026-09-18',
    };
    const habit13Days = {
      created_at: '2026-09-12T14:00:00Z',
      start_date: '2026-09-12',
    };
    expect(isHabitEligibleForPrediction(habit3Days, evalDate)).toBe(false);
    expect(isHabitEligibleForPrediction(habit7Days, evalDate)).toBe(false);
    expect(isHabitEligibleForPrediction(habit13Days, evalDate)).toBe(false);
  });

  it('returns true for habits created exactly 14 days ago', () => {
    const habit14Days = {
      created_at: '2026-09-11T00:00:00Z',
      start_date: '2026-09-11',
    };
    expect(isHabitEligibleForPrediction(habit14Days, evalDate)).toBe(true);
  });

  it('returns true for mature habits (> 14 days old)', () => {
    const habitMature = {
      created_at: '2026-08-01T00:00:00Z',
      start_date: '2026-08-01',
    };
    expect(isHabitEligibleForPrediction(habitMature, evalDate)).toBe(true);
  });

  it('correctly uses start_date fallback when created_at is null', () => {
    const habitNoCreatedAt = {
      created_at: null as any,
      start_date: '2026-09-20', // 5 days old (< 14 days)
    };
    expect(isHabitEligibleForPrediction(habitNoCreatedAt, evalDate)).toBe(false);

    const habitOldStartDate = {
      created_at: null as any,
      start_date: '2026-09-01', // 24 days old (>= 14 days)
    };
    expect(isHabitEligibleForPrediction(habitOldStartDate, evalDate)).toBe(true);
  });

  it('re-engages 14-day cold-start guard when schedule_updated_at is within 14 days (schedule expansion)', () => {
    const expandedRecently = {
      created_at: '2026-08-01T00:00:00Z', // 55 days old
      start_date: '2026-08-01',
      schedule_updated_at: '2026-09-20', // expanded 5 days ago
    };
    expect(isHabitEligibleForPrediction(expandedRecently, evalDate)).toBe(false);

    const expanded14DaysAgo = {
      created_at: '2026-08-01T00:00:00Z',
      start_date: '2026-08-01',
      schedule_updated_at: '2026-09-11', // exactly 14 days ago
    };
    expect(isHabitEligibleForPrediction(expanded14DaysAgo, evalDate)).toBe(true);
  });

  it('prevents retroactive phantom misses in C1/C2 after schedule expansion and detects expansion accurately', () => {
    // Narrowing never expands
    expect(didScheduleExpand('DAILY', [], 'SELECTED_DAYS', [1, 3, 5])).toBe(false);
    expect(didScheduleExpand('SELECTED_DAYS', [1, 3, 5], 'SELECTED_DAYS', [1, 5])).toBe(false);
    // Expanding SELECTED_DAYS -> DAILY or adding new weekdays expands
    expect(didScheduleExpand('SELECTED_DAYS', [6], 'DAILY', [])).toBe(true);
    expect(didScheduleExpand('SELECTED_DAYS', [6], 'SELECTED_DAYS', [1, 3, 5, 6])).toBe(true);

    // Saturday-only habit expanded to DAILY on Sept 25 should have 0% C1/C2 phantom misses
    const expandedHabit: Habit = {
      id: 'habit-sched-expand',
      user_id: 'user-1',
      category_id: null,
      name: 'Beres-beres kamar',
      description: null,
      icon: 'sparkles',
      color: '#10b981',
      difficulty: 'MEDIUM',
      frequency_type: 'DAILY',
      target_value: 1,
      target_unit: 'kali',
      start_date: '2026-08-01',
      end_date: null,
      schedule_updated_at: '2026-09-25',
      reminder_time: null,
      is_active: true,
      is_archived: false,
      created_at: '2026-08-01T00:00:00Z',
      updated_at: '2026-09-25T00:00:00Z',
    };

    const pred = predictHabitFailureRisk({
      habit: expandedHabit,
      schedules: [],
      completions: [],
      evaluationDate: evalDate,
      timezone: 'Asia/Jakarta',
      totalScheduledToday: 3,
      totalDifficultyPointsToday: 4,
    });
    expect(pred.factor_breakdown.miss_rate_score).toBe(0);
    expect(pred.factor_breakdown.weekday_vulnerability_score).toBe(0);
  });
});

