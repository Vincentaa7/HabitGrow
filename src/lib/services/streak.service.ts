// src/lib/services/streak.service.ts
import { SupabaseClient } from '@supabase/supabase-js';
import {
  calculateGlobalDailyStreak,
  evaluateAutoStreakFreeze,
  GlobalStreakResult,
} from '@/lib/algorithms/streak';
import { MAX_STREAK_FREEZES, STARTER_STREAK_FREEZES } from '@/lib/algorithms/xp';
import { getAdminWriteClient } from '@/lib/supabase/admin';

export interface FullGlobalStreakState extends GlobalStreakResult {
  freezeCount: number;
  maxFreezes: number;
  lastFrozenDate: string | null;
  isFrozenYesterday: boolean;
  newlyFrozenDates: string[];
}

function formatDateIndonesianShort(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${parts[2]} ${months[(parts[1] || 1) - 1] || ''} ${parts[0]}`;
}

export class StreakService {
  /**
   * Synchronizes the calculated Global Streak (and freeze inventory) to the `user_streaks` table.
   */
  static async syncGlobalStreakToDb(
    supabase: SupabaseClient,
    userId: string,
    result: GlobalStreakResult,
    freezeUpdate?: { freezeCount: number; lastFrozenDate: string | null }
  ): Promise<void> {
    try {
      const adminDb = getAdminWriteClient(supabase);
      const { data: existing } = await adminDb
        .from('user_streaks')
        .select('id')
        .eq('user_id', userId)
        .is('habit_id', null)
        .limit(1)
        .maybeSingle();

      const payload: Record<string, unknown> = {
        current_streak: result.currentStreak,
        longest_streak: result.longestStreak,
        last_completed_date: result.lastActiveDate,
        updated_at: new Date().toISOString(),
      };

      if (freezeUpdate) {
        payload.freeze_count = Math.max(0, Math.min(MAX_STREAK_FREEZES, freezeUpdate.freezeCount));
        payload.last_frozen_date = freezeUpdate.lastFrozenDate;
      }

      if (existing?.id) {
        await adminDb.from('user_streaks').update(payload).eq('id', existing.id);
      } else {
        await adminDb.from('user_streaks').insert({
          user_id: userId,
          habit_id: null,
          freeze_count: STARTER_STREAK_FREEZES,
          ...payload,
        });
      }
    } catch (e) {
      console.warn('Sync user_streaks error:', e);
    }
  }

  /**
   * Calculates user's Global Daily Streak with automatic Duolingo-style Streak Freeze (Option 2 Strict Mode):
   * - Fetches current freeze inventory (`user_streaks.freeze_count`) and historical frozen dates (`activity_logs`).
   * - If the user had a running streak (`current_streak > 0`) and missed one or more days before today,
   *   automatically consumes 1 freeze shield per missed day until shields run out.
   * - Records each frozen date atomically in `activity_logs` ('STREAK_FROZEN') and creates a user-facing
   *   in-app notification in `notifications` ('STREAK_FROZEN').
   * - NEVER consumes shields when `current_streak === 0`.
   */
  static async calculateUserGlobalStreak(
    supabase: SupabaseClient,
    userId: string,
    evalDate: Date = new Date(),
    prefetchedCompletions?: Array<{ date: string }>
  ): Promise<FullGlobalStreakState> {
    const [completionsRes, streakRowRes, frozenLogsRes] = await Promise.all([
      prefetchedCompletions
        ? Promise.resolve({ data: prefetchedCompletions })
        : supabase.from('habit_completions').select('date').eq('user_id', userId),
      supabase
        .from('user_streaks')
        .select('id, current_streak, longest_streak, freeze_count, last_frozen_date')
        .eq('user_id', userId)
        .is('habit_id', null)
        .limit(1)
        .maybeSingle(),
      supabase
        .from('activity_logs')
        .select('metadata')
        .eq('user_id', userId)
        .eq('activity_type', 'STREAK_FROZEN'),
    ]);

    const completions = completionsRes.data || [];
    const streakRow = streakRowRes.data;
    const activeDatesSet = new Set<string>(completions.map((c) => c.date));

    const frozenDatesSet = new Set<string>();
    (frozenLogsRes.data || []).forEach((row) => {
      const meta = row.metadata as { frozen_date?: string } | null;
      if (meta?.frozen_date) {
        frozenDatesSet.add(meta.frozen_date);
      }
    });

    // If user has no global streak row yet, they start with STARTER_STREAK_FREEZES (1 free starter shield)
    const initialFreezeCount = streakRow
      ? Math.max(0, Number(streakRow.freeze_count ?? 0))
      : STARTER_STREAK_FREEZES;
    let freezeCount = initialFreezeCount;
    let lastFrozenDate: string | null = streakRow?.last_frozen_date ?? null;
    const previousCurrentStreak = Number(streakRow?.current_streak ?? 0);

    // 1. Evaluate automatic freeze consumption on missed gap days (strictly only when streak > 0)
    const autoFreeze = evaluateAutoStreakFreeze(
      activeDatesSet,
      frozenDatesSet,
      freezeCount,
      previousCurrentStreak,
      evalDate
    );

    if (autoFreeze.newlyFrozenDates.length > 0) {
      freezeCount = autoFreeze.remainingFreezes;
      lastFrozenDate = autoFreeze.newlyFrozenDates[autoFreeze.newlyFrozenDates.length - 1];
      autoFreeze.newlyFrozenDates.forEach((d) => frozenDatesSet.add(d));
    }

    // 2. Compute authoritative streak using activeDatesSet + all frozenDatesSet
    const result = calculateGlobalDailyStreak(activeDatesSet, evalDate, frozenDatesSet);

    // 3. Persist streak safely via privileged server client without clobbering concurrent Shop purchases or duplicating freeze logs
    if (autoFreeze.newlyFrozenDates.length > 0 && streakRow?.id) {
      const adminDb = getAdminWriteClient(supabase);
      // Atomic Compare-And-Swap (CAS) guard: only the winning concurrent request records freeze logs & notification
      const { data: claimedRows, error: claimError } = await adminDb
        .from('user_streaks')
        .update({
          current_streak: result.currentStreak,
          longest_streak: result.longestStreak,
          last_completed_date: result.lastActiveDate,
          freeze_count: Math.max(0, Math.min(MAX_STREAK_FREEZES, freezeCount)),
          last_frozen_date: lastFrozenDate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', streakRow.id)
        .eq('freeze_count', initialFreezeCount)
        .select('id');

      if (!claimError && claimedRows && claimedRows.length > 0) {
        const logRows = autoFreeze.newlyFrozenDates.map((frozenDate) => ({
          user_id: userId,
          activity_type: 'STREAK_FROZEN',
          entity_type: 'streak',
          metadata: {
            frozen_date: frozenDate,
            streak_preserved: result.currentStreak,
            remaining_freezes: freezeCount,
          },
        }));

        const formattedDates = autoFreeze.newlyFrozenDates.map(formatDateIndonesianShort).join(', ');
        const streakSurvived = result.currentStreak > 0;
        const notifTitle = streakSurvived
          ? `Perisai Beku Aktif! Streak ${result.currentStreak} Hari Terselamatkan ❄️`
          : 'Perisai Beku Terpakai, Namun Streak Terputus ❄️';
        const notifMessage = streakSurvived
          ? `${autoFreeze.newlyFrozenDates.length} Perisai Beku otomatis membekukan hari yang terlewat (${formattedDates}) sehingga streak ${result.currentStreak} harimu tetap aman! Selesaikan minimal 1 kebiasaan hari ini untuk melanjutkan streak. (Sisa perisai: ${freezeCount}/${MAX_STREAK_FREEZES})`
          : `${autoFreeze.newlyFrozenDates.length} Perisai Beku sempat membekukan tanggal ${formattedDates}, tetapi karena hari berikutnya juga terlewat dan stok perisai habis, streak kembali ke 0. Mulai lagi hari ini dan kumpulkan Poin di Toko!`;

        await Promise.all([
          adminDb.from('activity_logs').insert(logRows),
          adminDb.from('notifications').insert({
            user_id: userId,
            type: 'STREAK_FROZEN',
            title: notifTitle,
            message: notifMessage,
            status: 'SENT',
            sent_at: new Date().toISOString(),
          }),
        ]);
      } else {
        // Another concurrent request already updated freeze_count; re-read authoritative freeze state without duplicating logs
        const { data: latestStreak } = await adminDb
          .from('user_streaks')
          .select('freeze_count, last_frozen_date')
          .eq('id', streakRow.id)
          .maybeSingle();

        if (latestStreak) {
          freezeCount = Math.max(0, Number(latestStreak.freeze_count ?? freezeCount));
          lastFrozenDate = latestStreak.last_frozen_date ?? lastFrozenDate;
        }
      }
    } else {
      // No freeze consumed -> sync ONLY streak metrics (never overwrite freeze_count from a stale read!)
      await this.syncGlobalStreakToDb(supabase, userId, result);
    }

    return {
      ...result,
      freezeCount,
      maxFreezes: MAX_STREAK_FREEZES,
      lastFrozenDate,
      isFrozenYesterday: Boolean(result.isFrozenYesterday),
      newlyFrozenDates: autoFreeze.newlyFrozenDates,
    };
  }
}
