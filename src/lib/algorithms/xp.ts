// src/lib/algorithms/xp.ts
import { HabitDifficulty } from '@/types/database';

export const XP_REWARDS: Record<HabitDifficulty, number> = {
  EASY: 10,
  MEDIUM: 15,
  HARD: 20,
};

export const POINTS_REWARDS: Record<HabitDifficulty, number> = {
  EASY: 5,
  MEDIUM: 10,
  HARD: 15,
};

export const ACHIEVEMENT_BONUS_POINTS = 25;
export const STREAK_FREEZE_PRICE = 100;
export const MAX_STREAK_FREEZES = 5;
export const STARTER_STREAK_FREEZES = 1;

/**
 * Calculates XP earned based on habit difficulty.
 * Difficulty multipliers are strictly enforced on server-side.
 * PRD Section 23: Easy = 10, Medium = 15, Hard = 20.
 */
export function calculateXP(difficulty: HabitDifficulty = 'EASY'): number {
  return XP_REWARDS[difficulty] ?? 10;
}

/**
 * Calculates spendable Shop Points earned based on habit difficulty.
 * Kept strictly separate from XP so spending points in the Shop never lowers user Level.
 * Easy = 5, Medium = 10, Hard = 15.
 */
export function calculatePoints(difficulty: HabitDifficulty = 'EASY'): number {
  return POINTS_REWARDS[difficulty] ?? 5;
}
