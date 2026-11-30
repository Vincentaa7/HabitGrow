-- 007_gamification_security_hardening.sql
-- Hardens Row Level Security on all 7 server-managed gamification & audit tables:
--   1. user_levels       (level, total_xp, points)
--   2. user_streaks      (current_streak, longest_streak, freeze_count, last_frozen_date)
--   3. user_trees        (stage, health, consistency_score)
--   4. user_achievements (unlocked trophies)
--   5. xp_transactions   (XP ledger)
--   6. habit_completions (daily completion proofs)
--   7. activity_logs     (audit trail including STREAK_FROZEN & STARTER_FREEZE_GRANTED)
--
-- Authenticated clients retain SELECT-only access to their own rows.
-- All INSERT/UPDATE/DELETE mutations must pass through HabitGrow's authenticated Next.js API
-- routes using SUPABASE_SERVICE_ROLE_KEY (service_role) or internal DB triggers (handle_new_user).
-- Strictly preserves the 13-table 3NF database schema.

-- 1. Replace permissive client write policies with strict SELECT-only policies
DROP POLICY IF EXISTS "Users can manage their own completions" ON public.habit_completions;
DROP POLICY IF EXISTS "Users can view their own completions" ON public.habit_completions;
CREATE POLICY "Users can view their own completions" ON public.habit_completions
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own XP transactions" ON public.xp_transactions;

DROP POLICY IF EXISTS "Users can update their own level" ON public.user_levels;
DROP POLICY IF EXISTS "Users can insert their own level" ON public.user_levels;

DROP POLICY IF EXISTS "Users can manage their own streaks" ON public.user_streaks;
DROP POLICY IF EXISTS "Users can view their own streaks" ON public.user_streaks;
CREATE POLICY "Users can view their own streaks" ON public.user_streaks
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own tree" ON public.user_trees;
DROP POLICY IF EXISTS "Users can insert their own tree" ON public.user_trees;

DROP POLICY IF EXISTS "Users can insert their own unlocked achievements" ON public.user_achievements;

DROP POLICY IF EXISTS "Users can insert their own activity logs" ON public.activity_logs;

-- 2. Defense-in-depth trigger blocking direct authenticated/anon PostgREST INSERT/UPDATE calls
CREATE OR REPLACE FUNCTION public.block_direct_client_gamification_write()
RETURNS TRIGGER AS $$
BEGIN
    IF COALESCE(current_setting('request.jwt.claim.role', true), '') IN ('authenticated', 'anon')
       AND pg_trigger_depth() = 1 THEN
        RAISE EXCEPTION 'Forbidden: gamification data can only be modified by the HabitGrow server';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_guard_user_levels ON public.user_levels;
CREATE TRIGGER trg_guard_user_levels
    BEFORE INSERT OR UPDATE ON public.user_levels
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_user_streaks ON public.user_streaks;
CREATE TRIGGER trg_guard_user_streaks
    BEFORE INSERT OR UPDATE ON public.user_streaks
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_user_trees ON public.user_trees;
CREATE TRIGGER trg_guard_user_trees
    BEFORE INSERT OR UPDATE ON public.user_trees
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_user_achievements ON public.user_achievements;
CREATE TRIGGER trg_guard_user_achievements
    BEFORE INSERT OR UPDATE ON public.user_achievements
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_xp_transactions ON public.xp_transactions;
CREATE TRIGGER trg_guard_xp_transactions
    BEFORE INSERT OR UPDATE ON public.xp_transactions
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_habit_completions ON public.habit_completions;
CREATE TRIGGER trg_guard_habit_completions
    BEFORE INSERT OR UPDATE ON public.habit_completions
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();

DROP TRIGGER IF EXISTS trg_guard_activity_logs ON public.activity_logs;
CREATE TRIGGER trg_guard_activity_logs
    BEFORE INSERT OR UPDATE ON public.activity_logs
    FOR EACH ROW EXECUTE FUNCTION public.block_direct_client_gamification_write();
