// src/app/api/shop/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getAdminWriteClient } from '@/lib/supabase/admin';
import { StreakService } from '@/lib/services/streak.service';
import { parseDateString } from '@/lib/algorithms/schedule';
import { getDateInTimezone } from '@/lib/algorithms/prediction';
import {
  ACHIEVEMENT_BONUS_POINTS,
  MAX_STREAK_FREEZES,
  POINTS_REWARDS,
  STREAK_FREEZE_PRICE,
} from '@/lib/algorithms/xp';

async function resolveUserEvalDate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  dateParam?: string | null
): Promise<Date> {
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return parseDateString(dateParam);
  }
  const { data: profile } = await supabase
    .from('profiles')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle();
  const tz = profile?.timezone && profile.timezone !== 'UTC' ? profile.timezone : 'Asia/Jakarta';
  return getDateInTimezone(new Date().toISOString(), tz);
}

export async function GET(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Silakan login terlebih dahulu' } },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const evalDate = await resolveUserEvalDate(supabase, user.id, searchParams.get('date'));

    // Evaluate streak & auto-freeze BEFORE returning Shop data so inventory & streak are never stale
    const globalStreak = await StreakService.calculateUserGlobalStreak(supabase, user.id, evalDate);

    const [{ data: levelData }, { data: logsData }] = await Promise.all([
      supabase.from('user_levels').select('points, total_xp, level').eq('user_id', user.id).maybeSingle(),
      supabase
        .from('activity_logs')
        .select('id, activity_type, metadata, created_at')
        .eq('user_id', user.id)
        .in('activity_type', ['SHOP_PURCHASE', 'STREAK_FROZEN', 'STARTER_FREEZE_GRANTED'])
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        points: Number(levelData?.points ?? 0),
        freeze_count: globalStreak.freezeCount,
        max_freezes: MAX_STREAK_FREEZES,
        freeze_price: STREAK_FREEZE_PRICE,
        current_streak: globalStreak.currentStreak,
        last_frozen_date: globalStreak.lastFrozenDate,
        earning_rules: {
          easy: POINTS_REWARDS.EASY,
          medium: POINTS_REWARDS.MEDIUM,
          hard: POINTS_REWARDS.HARD,
          achievement: ACHIEVEMENT_BONUS_POINTS,
        },
        history: (logsData || []).map((log) => ({
          id: log.id,
          type: log.activity_type,
          metadata: log.metadata || {},
          created_at: log.created_at,
        })),
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal memuat data toko';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message } },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'Silakan login terlebih dahulu' } },
        { status: 401 }
      );
    }

    let item = 'STREAK_FREEZE';
    let dateParam: string | null = null;
    try {
      const body = await request.json();
      if (body?.item) item = String(body.item);
      if (body?.date) dateParam = String(body.date);
    } catch {
      // default item
    }

    if (item !== 'STREAK_FREEZE') {
      return NextResponse.json(
        { success: false, error: { code: 'INVALID_ITEM', message: 'Item toko tidak dikenal.' } },
        { status: 400 }
      );
    }

    // 1. Evaluate & sync streak FIRST to prevent buying a shield retroactively after a streak already expired
    const evalDate = await resolveUserEvalDate(supabase, user.id, dateParam);
    await StreakService.calculateUserGlobalStreak(supabase, user.id, evalDate);

    // 2. Read fresh points and streak inventory row
    const [{ data: levelData }, { data: streakData }] = await Promise.all([
      supabase.from('user_levels').select('points').eq('user_id', user.id).maybeSingle(),
      supabase
        .from('user_streaks')
        .select('id, freeze_count')
        .eq('user_id', user.id)
        .is('habit_id', null)
        .limit(1)
        .maybeSingle(),
    ]);

    const currentPoints = Number(levelData?.points ?? 0);
    const currentFreezes = Number(streakData?.freeze_count ?? 0);

    if (currentFreezes >= MAX_STREAK_FREEZES) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'MAX_CAPACITY',
            message: `Stok Perisai Beku sudah penuh (maksimal ${MAX_STREAK_FREEZES}/${MAX_STREAK_FREEZES}).`,
          },
        },
        { status: 400 }
      );
    }

    if (currentPoints < STREAK_FREEZE_PRICE) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INSUFFICIENT_POINTS',
            message: `Poin belum cukup! Kamu butuh ${STREAK_FREEZE_PRICE} Poin (saldo saat ini: ${currentPoints} Poin).`,
          },
        },
        { status: 400 }
      );
    }

    const remainingPoints = currentPoints - STREAK_FREEZE_PRICE;
    const newFreezeCount = currentFreezes + 1;
    const nowIso = new Date().toISOString();
    const adminDb = getAdminWriteClient(supabase);

    // 3. Atomic CAS point deduction via privileged server client (never touches total_xp/level and prevents concurrent double-spend)
    const { data: deductedRows, error: deductError } = await adminDb
      .from('user_levels')
      .update({
        points: remainingPoints,
        updated_at: nowIso,
      })
      .eq('user_id', user.id)
      .eq('points', currentPoints)
      .select('points');

    if (deductError || !deductedRows || deductedRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'Saldo Poin berubah atau transaksi ganda terdeteksi. Silakan coba lagi.',
          },
        },
        { status: 409 }
      );
    }

    // 4. Atomic CAS increment on user_streaks.freeze_count (refunds points cleanly if race conflict occurs)
    let streakUpdated = false;
    if (streakData?.id) {
      const { data: updatedStreakRows, error: streakErr } = await adminDb
        .from('user_streaks')
        .update({
          freeze_count: newFreezeCount,
          updated_at: nowIso,
        })
        .eq('id', streakData.id)
        .eq('freeze_count', currentFreezes)
        .select('freeze_count');

      streakUpdated = !streakErr && Boolean(updatedStreakRows && updatedStreakRows.length > 0);
    } else {
      const { error: insertErr } = await adminDb.from('user_streaks').insert({
        user_id: user.id,
        habit_id: null,
        current_streak: 0,
        longest_streak: 0,
        freeze_count: newFreezeCount,
        updated_at: nowIso,
      });
      streakUpdated = !insertErr;
    }

    if (!streakUpdated) {
      // Refund points if streak update hit a concurrent conflict
      await adminDb
        .from('user_levels')
        .update({ points: currentPoints, updated_at: new Date().toISOString() })
        .eq('user_id', user.id)
        .eq('points', remainingPoints);

      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'CONFLICT',
            message: 'Stok Perisai Beku berubah bersamaan. Poin tidak terpotong, silakan coba lagi.',
          },
        },
        { status: 409 }
      );
    }

    // 5. Log atomic purchase event in activity_logs
    await adminDb.from('activity_logs').insert({
      user_id: user.id,
      activity_type: 'SHOP_PURCHASE',
      entity_type: 'shop_item',
      metadata: {
        item: 'STREAK_FREEZE',
        item_name: 'Perisai Beku (Streak Freeze)',
        price: STREAK_FREEZE_PRICE,
        new_freeze_count: newFreezeCount,
        remaining_points: remainingPoints,
      },
    });

    return NextResponse.json({
      success: true,
      message: `Berhasil membeli 1 Perisai Beku! Stok saat ini: ${newFreezeCount}/${MAX_STREAK_FREEZES}.`,
      data: {
        points: remainingPoints,
        freeze_count: newFreezeCount,
        max_freezes: MAX_STREAK_FREEZES,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal memproses pembelian';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message } },
      { status: 500 }
    );
  }
}
