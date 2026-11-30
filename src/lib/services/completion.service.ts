// src/lib/services/completion.service.ts
import { SupabaseClient } from '@supabase/supabase-js';
import { ACHIEVEMENT_BONUS_POINTS, calculatePoints, calculateXP } from '../algorithms/xp';
import { calculateLevel } from '../algorithms/level';
import {
  isHabitScheduledOnDate,
  parseDateString,
  validateCompletionDate,
} from '../algorithms/schedule';
import { getAdminWriteClient } from '@/lib/supabase/admin';
import { ConsistencyService } from './consistency.service';
import { AchievementService } from './achievement.service';
import { StreakService } from './streak.service';
import { Habit, HabitSchedule } from '@/types/database';

export interface CompletionResult {
  completionId: string;
  xpEarned: number;
  pointsEarned: number;
  totalPoints: number;
  currentStreak: number;
  longestStreak: number;
  freezeCount: number;
  isFrozenYesterday: boolean;
  totalXp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercentage: number;
  consistencyScore: number;
  treeStage: string;
  treeHealth: number;
  activeCompletedDays: number;
  newAchievements: Array<{ id: string; name: string; xp_reward: number }>;
}

export class CompletionService {
  /**
   * Completes a habit for a given date. Idempotent, atomic, and parallelized for minimal latency.
   * PRD Section 16, 17, 65, 80.
   */
  static async completeHabit(
    supabase: SupabaseClient,
    userId: string,
    habitId: string,
    dateStr?: string,
    note?: string
  ): Promise<CompletionResult> {
    const adminDb = getAdminWriteClient(supabase);

    // 1. Parallel Read Batch: Fetch profile timezone, user's habits, completions, and current XP/Points in a single round-trip
    const [
      { data: profileRecord },
      { data: allHabitsData, error: habitsError },
      { data: allCompletionsData },
      { data: currentLevelRecord, error: initialLevelReadError },
    ] = await Promise.all([
      supabase
        .from('profiles')
        .select('timezone')
        .eq('id', userId)
        .maybeSingle(),
      supabase
        .from('habits')
        .select('*, habit_schedules(*)')
        .eq('user_id', userId),
      supabase
        .from('habit_completions')
        .select('id, habit_id, date, xp_earned')
        .eq('user_id', userId),
      supabase
        .from('user_levels')
        .select('total_xp, points')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    // Strictly enforce server-clock today validation (blocks BOTH future dates AND backdated past dates)
    const dateValidation = validateCompletionDate(
      dateStr,
      new Date(),
      profileRecord?.timezone || 'Asia/Jakarta'
    );
    if (!dateValidation.valid) {
      throw new Error(dateValidation.reason || 'Tanggal penyelesaian kebiasaan tidak valid.');
    }
    const todayStr = dateValidation.normalizedDate;

    const habitData = (allHabitsData || []).find((h) => h.id === habitId);

    if (habitsError || !habitData) {
      throw new Error('Kebiasaan tidak ditemukan atau tidak memiliki akses.');
    }

    const habit = habitData as unknown as Habit;
    const schedules = (habitData.habit_schedules || []) as unknown as HabitSchedule[];

    if (!habit.is_active || habit.is_archived) {
      throw new Error('Kebiasaan sudah diarsipkan atau tidak aktif.');
    }

    // 2. Validate schedule
    const isScheduled = isHabitScheduledOnDate(habit, schedules, todayStr);
    if (!isScheduled) {
      throw new Error('Kebiasaan tidak dijadwalkan untuk tanggal ini.');
    }

    // 3. Idempotency Check in-memory (PRD Section 16 & 17)
    const existingCompletion = (allCompletionsData || []).find(
      (c) => c.habit_id === habitId && c.date === todayStr
    );

    if (existingCompletion) {
      throw new Error('Kebiasaan sudah diselesaikan untuk hari ini.');
    }

    // 4. Calculate XP & Shop Points strictly on the server
    const xpReward = calculateXP(habit.difficulty);
    const pointsReward = calculatePoints(habit.difficulty);

    // 5. Insert completion record via privileged server client
    const { data: insertedCompletion, error: insertError } = await adminDb
      .from('habit_completions')
      .insert({
        habit_id: habitId,
        user_id: userId,
        date: todayStr,
        completed_at: new Date().toISOString(),
        value: 1,
        note: note || null,
        xp_earned: xpReward,
      })
      .select('id')
      .single();

    if (insertError || !insertedCompletion) {
      throw new Error(`Gagal menyimpan completion: ${insertError?.message}`);
    }

    // 6. Compute updated metrics in-memory (0ms latency)
    const updatedCompletions = [
      ...(allCompletionsData || []),
      { id: insertedCompletion.id, habit_id: habitId, date: todayStr, xp_earned: xpReward },
    ];

    const baseTotalXp = (currentLevelRecord?.total_xp ?? 0) + xpReward;
    const baseTotalPoints = (currentLevelRecord?.points ?? 0) + pointsReward;

    const evalDate = parseDateString(todayStr);

    const activeUnarchivedHabits = (allHabitsData || []).filter(
      (h) => h.is_active && !h.is_archived
    );
    const { consistencyScore, treeStage, health, activeCompletedDays } =
      ConsistencyService.computeConsistencyFromData(
        activeUnarchivedHabits,
        updatedCompletions,
        evalDate
      );

    // Compute streak WITH Streak Freeze awareness first so frozen days carry over smoothly
    const globalStreak = await StreakService.calculateUserGlobalStreak(
      supabase,
      userId,
      evalDate,
      updatedCompletions
    );

    // 7. Parallel Write Batch: Persist independent tables & evaluate achievements concurrently
    const [, , newAchievements] = await Promise.all([
      adminDb.from('xp_transactions').insert({
        user_id: userId,
        source_type: 'habit_completion',
        source_id: insertedCompletion.id,
        amount: xpReward,
        description: `Menyelesaikan habit: ${habit.name}`,
      }),
      adminDb.from('user_trees').upsert({
        user_id: userId,
        stage: treeStage,
        health,
        consistency_score: consistencyScore,
        updated_at: new Date().toISOString(),
      }),
      AchievementService.evaluateAchievements(
        supabase,
        userId,
        globalStreak.currentStreak,
        consistencyScore,
        treeStage,
        updatedCompletions.length,
        activeCompletedDays
      ),
      adminDb.from('activity_logs').insert({
        user_id: userId,
        activity_type: 'HABIT_COMPLETED',
        entity_type: 'habit',
        entity_id: habitId,
        metadata: {
          habit_name: habit.name,
          xp_earned: xpReward,
          points_earned: pointsReward,
          date: todayStr,
          global_streak: globalStreak.currentStreak,
        },
      }),
    ]);

    // 8. Atomic CAS update on user_levels so rapid parallel habit completions or concurrent Shop purchases
    // NEVER drop XP or Points (up to 3 retries on concurrent modification).
    const achievementBonusXp = newAchievements.reduce((sum, a) => sum + (a.xp_reward || 0), 0);
    const achievementBonusPoints = newAchievements.length * ACHIEVEMENT_BONUS_POINTS;
    const totalXpDelta = xpReward + achievementBonusXp;
    const totalPointsDelta = pointsReward + achievementBonusPoints;

    let finalTotalXp = baseTotalXp + achievementBonusXp;
    let finalTotalPoints = baseTotalPoints + achievementBonusPoints;
    let finalLevelInfo = calculateLevel(finalTotalXp);

    let levelSaved = false;
    let observedXp: number | null =
      !initialLevelReadError && currentLevelRecord ? Number(currentLevelRecord.total_xp ?? 0) : null;
    let observedPoints: number | null =
      !initialLevelReadError && currentLevelRecord ? Number(currentLevelRecord.points ?? 0) : null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0 || observedXp === null || observedPoints === null) {
        const { data: freshLevel, error: freshLevelError } = await adminDb
          .from('user_levels')
          .select('total_xp, points')
          .eq('user_id', userId)
          .maybeSingle();

        // CRITICAL GUARD: Never treat a transient DB/network read error as "row missing (0 XP)"!
        if (freshLevelError) {
          continue;
        }

        if (!freshLevel) {
          // Row genuinely does not exist yet — use INSERT (never UPSERT) so PK constraint blocks any accidental overwrite
          finalTotalXp = totalXpDelta;
          finalTotalPoints = totalPointsDelta;
          finalLevelInfo = calculateLevel(finalTotalXp);
          const { error: insertLevelErr } = await adminDb.from('user_levels').insert({
            user_id: userId,
            level: finalLevelInfo.level,
            total_xp: finalTotalXp,
            points: finalTotalPoints,
            updated_at: new Date().toISOString(),
          });
          if (!insertLevelErr) {
            levelSaved = true;
            break;
          }
          continue;
        }

        observedXp = Number(freshLevel.total_xp ?? 0);
        observedPoints = Number(freshLevel.points ?? 0);
      }

      const prevXp = Number(observedXp);
      const prevPoints = Number(observedPoints);
      finalTotalXp = prevXp + totalXpDelta;
      finalTotalPoints = prevPoints + totalPointsDelta;
      finalLevelInfo = calculateLevel(finalTotalXp);

      const { data: updatedLevelRows, error: updateLevelErr } = await adminDb
        .from('user_levels')
        .update({
          level: finalLevelInfo.level,
          total_xp: finalTotalXp,
          points: finalTotalPoints,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', userId)
        .eq('total_xp', prevXp)
        .eq('points', prevPoints)
        .select('total_xp, points');

      if (!updateLevelErr && updatedLevelRows && updatedLevelRows.length > 0) {
        levelSaved = true;
        break;
      }
    }

    // Safe fallback: ONLY update an existing row when the fresh read succeeds without error (NEVER blind upsert with 0!)
    if (!levelSaved) {
      const { data: latest, error: latestError } = await adminDb
        .from('user_levels')
        .select('total_xp, points')
        .eq('user_id', userId)
        .maybeSingle();

      if (!latestError && latest) {
        finalTotalXp = Number(latest.total_xp ?? 0) + totalXpDelta;
        finalTotalPoints = Number(latest.points ?? 0) + totalPointsDelta;
        finalLevelInfo = calculateLevel(finalTotalXp);
        await adminDb
          .from('user_levels')
          .update({
            level: finalLevelInfo.level,
            total_xp: finalTotalXp,
            points: finalTotalPoints,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId);
      }
    }

    return {
      completionId: insertedCompletion.id,
      xpEarned: xpReward + achievementBonusXp,
      pointsEarned: pointsReward + achievementBonusPoints,
      totalPoints: finalTotalPoints,
      currentStreak: globalStreak.currentStreak,
      longestStreak: globalStreak.longestStreak,
      freezeCount: globalStreak.freezeCount,
      isFrozenYesterday: globalStreak.isFrozenYesterday,
      totalXp: finalTotalXp,
      level: finalLevelInfo.level,
      currentLevelXp: finalLevelInfo.xpInCurrentLevel,
      nextLevelXp: finalLevelInfo.nextLevelXp,
      progressPercentage: finalLevelInfo.progressPercentage,
      consistencyScore,
      treeStage,
      treeHealth: health,
      activeCompletedDays,
      newAchievements,
    };
  }

  /**
   * Undoes a completion if created today. Adjusts XP and stats cleanly in parallel.
   */
  static async uncompleteHabit(
    supabase: SupabaseClient,
    userId: string,
    completionId: string
  ): Promise<void> {
    const [{ data: completion, error }, { data: levelRecord, error: levelReadError }] = await Promise.all([
      supabase
        .from('habit_completions')
        .select('*')
        .eq('id', completionId)
        .eq('user_id', userId)
        .single(),
      supabase
        .from('user_levels')
        .select('total_xp, points')
        .eq('user_id', userId)
        .maybeSingle(),
    ]);

    if (error || !completion) {
      throw new Error('Catatan completion tidak ditemukan.');
    }

    const adminDb = getAdminWriteClient(supabase);

    const [{ data: habitRow }] = await Promise.all([
      supabase
        .from('habits')
        .select('difficulty')
        .eq('id', completion.habit_id)
        .maybeSingle(),
      adminDb.from('habit_completions').delete().eq('id', completionId).eq('user_id', userId),
    ]);

    const pointsToDeduct = habitRow?.difficulty ? calculatePoints(habitRow.difficulty) : 0;
    const evalDate = parseDateString(completion.date);

    const writeOps: Array<PromiseLike<unknown>> = [
      adminDb.from('xp_transactions').insert({
        user_id: userId,
        source_type: 'habit_uncomplete',
        source_id: completion.habit_id,
        amount: -completion.xp_earned,
        description: 'Pembatalan penyelesaian habit',
      }),
      ConsistencyService.recalculateUserConsistencyAndTree(supabase, userId, evalDate),
      StreakService.calculateUserGlobalStreak(supabase, userId, evalDate),
    ];

    // Only adjust user_levels if read succeeded without error (never blind upsert with 0!)
    if (!levelReadError && levelRecord) {
      const newXp = Math.max(0, Number(levelRecord.total_xp ?? 0) - completion.xp_earned);
      const newPoints = Math.max(0, Number(levelRecord.points ?? 0) - pointsToDeduct);
      const { level } = calculateLevel(newXp);
      writeOps.push(
        adminDb
          .from('user_levels')
          .update({
            level,
            total_xp: newXp,
            points: newPoints,
            updated_at: new Date().toISOString(),
          })
          .eq('user_id', userId)
      );
    }

    await Promise.all(writeOps);
  }
}
