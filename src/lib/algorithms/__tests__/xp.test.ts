// src/lib/algorithms/__tests__/xp.test.ts
import { describe, it, expect } from 'vitest';
import {
  ACHIEVEMENT_BONUS_POINTS,
  MAX_STREAK_FREEZES,
  STARTER_STREAK_FREEZES,
  STREAK_FREEZE_PRICE,
  calculatePoints,
  calculateXP,
} from '../xp';

describe('calculateXP Algorithm', () => {
  it('awards 10 XP for EASY habits', () => {
    expect(calculateXP('EASY')).toBe(10);
  });

  it('awards 15 XP for MEDIUM habits', () => {
    expect(calculateXP('MEDIUM')).toBe(15);
  });

  it('awards 20 XP for HARD habits', () => {
    expect(calculateXP('HARD')).toBe(20);
  });

  it('defaults to 10 XP if undefined difficulty', () => {
    // @ts-ignore testing undefined fallback
    expect(calculateXP(undefined)).toBe(10);
  });
});

describe('calculatePoints & Shop Economy Constants', () => {
  it('awards 5, 10, and 15 Points for EASY, MEDIUM, and HARD habits', () => {
    expect(calculatePoints('EASY')).toBe(5);
    expect(calculatePoints('MEDIUM')).toBe(10);
    expect(calculatePoints('HARD')).toBe(15);
  });

  it('defaults to 5 Points if difficulty is undefined', () => {
    // @ts-ignore testing undefined fallback
    expect(calculatePoints(undefined)).toBe(5);
  });

  it('enforces balanced Shop economy limits (100 Points per shield, max 5 shields, 1 starter gift, +25 achievement bonus)', () => {
    expect(STREAK_FREEZE_PRICE).toBe(100);
    expect(MAX_STREAK_FREEZES).toBe(5);
    expect(STARTER_STREAK_FREEZES).toBe(1);
    expect(ACHIEVEMENT_BONUS_POINTS).toBe(25);
  });
});
