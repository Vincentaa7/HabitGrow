// src/app/api/dashboard/summary/route.ts
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { HabitService } from '@/lib/services/habit.service';
import { calculateLevel } from '@/lib/algorithms/level';
import { ConsistencyService } from '@/lib/services/consistency.service';
import { StreakService } from '@/lib/services/streak.service';
import { PredictionService } from '@/lib/services/prediction.service';
import { parseDateString, toDateString } from '@/lib/algorithms/schedule';
import { hasAdminOrTestAccess, parseAllowedEmails } from '@/lib/auth/access';
import { DashboardSummary, UserRole } from '@/types';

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

    // Support client local date & timezone query params (?date=YYYY-MM-DD&tz=Asia/Jakarta) to resolve client-server timezone difference
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    const tzParam = searchParams.get('tz') || 'Asia/Jakarta';
    const evalDate = dateParam ? parseDateString(dateParam) : new Date();
    const todayStr = dateParam || toDateString(evalDate);

    // Fetch all dashboard components concurrently in parallel (Zero Sequential Blocking)
    const [
      { data: profile },
      todayHabits,
      { data: levelData },
      treeData,
      globalStreak,
      { data: recentAchievements },
      atRiskHabits,
    ] = await Promise.all([
      supabase.from('profiles').select('display_name, avatar_url, role, timezone').eq('id', user.id).maybeSingle(),
      HabitService.getTodayHabits(supabase, user.id, todayStr),
      supabase.from('user_levels').select('level, total_xp, points').eq('user_id', user.id).maybeSingle(),
      ConsistencyService.recalculateUserConsistencyAndTree(supabase, user.id, evalDate),
      StreakService.calculateUserGlobalStreak(supabase, user.id, evalDate),
      supabase
        .from('user_achievements')
        .select('unlocked_at, achievement:achievements(id, name, description, icon)')
        .eq('user_id', user.id)
        .order('unlocked_at', { ascending: false })
        .limit(3),
      PredictionService.getAtRiskHabitsToday(supabase, user.id, evalDate, tzParam),
    ]);

    const completedCount = todayHabits.filter((h) => h.is_completed_today).length;
    const totalScheduled = todayHabits.length;
    const completionPercentage = totalScheduled > 0 ? Math.round((completedCount / totalScheduled) * 100) : 0;

    const totalXp = levelData?.total_xp ?? 0;
    const totalPoints = Number(levelData?.points ?? 0);
    const levelInfo = calculateLevel(totalXp);

    const currentStreak = globalStreak.currentStreak;
    const longestStreak = globalStreak.longestStreak;

    const formattedAchievements = (recentAchievements || [])
      .filter((a) => a.achievement)
      .map((a) => {
        const item = a.achievement as unknown as { id: string; name: string; description: string; icon: string };
        return {
          id: item.id,
          name: item.name,
          description: item.description,
          icon: item.icon,
          unlocked_at: a.unlocked_at,
        };
      });

    // Fetch latest unread STREAK_FROZEN notification AFTER StreakService completes so newly-created freeze alerts appear immediately
    const [unreadFreezeNotifRes] = await Promise.all([
      supabase
        .from('notifications')
        .select('id, title, message, created_at')
        .eq('user_id', user.id)
        .eq('type', 'STREAK_FROZEN')
        .is('read_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      // Keep profile timezone in sync with the user's browser timezone so background cron reminders evaluate accurately
      tzParam && tzParam !== 'UTC' && profile && profile.timezone !== tzParam
        ? supabase
            .from('profiles')
            .update({ timezone: tzParam, updated_at: new Date().toISOString() })
            .eq('id', user.id)
        : Promise.resolve(null),
    ]);

    const freezeNotification = unreadFreezeNotifRes.data
      ? {
          id: unreadFreezeNotifRes.data.id,
          title: unreadFreezeNotifRes.data.title,
          message: unreadFreezeNotifRes.data.message,
          created_at: unreadFreezeNotifRes.data.created_at,
        }
      : null;

    const userRole: UserRole = profile?.role === 'ADMIN' ? 'ADMIN' : 'USER';
    const hasAdminToolsAccess = hasAdminOrTestAccess({
      role: userRole,
      displayName: profile?.display_name ?? null,
      email: user.email,
      allowedEmails: parseAllowedEmails(process.env.ADMIN_FEATURE_EMAILS),
    });

    const summary: DashboardSummary = {
      profile: {
        display_name: profile?.display_name || user.email?.split('@')[0] || 'Teman',
        avatar_url: profile?.avatar_url || null,
        role: userRole,
        has_admin_tools_access: hasAdminToolsAccess,
      },
      today_habits: todayHabits,
      completed_count: completedCount,
      total_scheduled_today: totalScheduled,
      completion_percentage: completionPercentage,
      user_level: {
        level: levelInfo.level,
        total_xp: totalXp,
        points: totalPoints,
        current_level_xp: levelInfo.xpInCurrentLevel,
        next_level_xp: levelInfo.nextLevelXp,
        progress_percentage: levelInfo.progressPercentage,
      },
      streak: {
        current_streak: currentStreak,
        longest_streak: longestStreak,
        freeze_count: globalStreak.freezeCount,
        max_freezes: globalStreak.maxFreezes,
        is_frozen_yesterday: globalStreak.isFrozenYesterday,
        last_frozen_date: globalStreak.lastFrozenDate,
      },
      tree: {
        stage: treeData.treeStage as any,
        health: treeData.health,
        consistency_score: treeData.consistencyScore,
        growth_points: 0,
        active_days: treeData.activeCompletedDays,
      },
      recent_achievements: formattedAchievements,
      at_risk_habits: atRiskHabits,
      freeze_notification: freezeNotification,
    };

    return NextResponse.json({ success: true, data: summary });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Gagal memuat ringkasan dashboard';
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_SERVER_ERROR', message } },
      { status: 500 }
    );
  }
}
