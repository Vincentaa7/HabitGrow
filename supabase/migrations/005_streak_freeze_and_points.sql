-- 005_streak_freeze_and_points.sql
-- Adds Streak Freeze (Perisai Beku) and Shop Points (Poin) support
-- while keeping the database strictly at 13 tables in 3NF (zero new tables!).
--
-- Atomic scalar columns added to existing tables:
-- 1. user_levels.points           -> spendable currency earned from completing habits (separate from XP so Level never drops)
-- 2. user_streaks.freeze_count    -> stored Streak Freeze shields (max 5)
-- 3. user_streaks.last_frozen_date -> most recent calendar date automatically protected by a Streak Freeze
--
-- Per-day freeze history and shop purchase logs are stored as atomic rows (1 row = 1 event)
-- in existing `activity_logs` ('STREAK_FROZEN', 'SHOP_PURCHASE') and `notifications` ('STREAK_FROZEN').

ALTER TABLE public.user_levels
    ADD COLUMN IF NOT EXISTS points INTEGER NOT NULL DEFAULT 0 CHECK (points >= 0);

ALTER TABLE public.user_streaks
    ADD COLUMN IF NOT EXISTS freeze_count INTEGER NOT NULL DEFAULT 0 CHECK (freeze_count BETWEEN 0 AND 5);

ALTER TABLE public.user_streaks
    ADD COLUMN IF NOT EXISTS last_frozen_date DATE;

-- PostgreSQL UNIQUE(user_id, habit_id) allows multiple NULL habit_id rows by default.
-- Deduplicate any duplicate global streak rows (keeping the row with highest streak/freeze)
-- and enforce strictly 1 global streak row per user via a partial unique index.
DELETE FROM public.user_streaks a
USING public.user_streaks b
WHERE a.user_id = b.user_id
  AND a.habit_id IS NULL
  AND b.habit_id IS NULL
  AND (
    a.freeze_count < b.freeze_count
    OR (a.freeze_count = b.freeze_count AND a.updated_at < b.updated_at)
    OR (a.freeze_count = b.freeze_count AND a.updated_at = b.updated_at AND a.ctid < b.ctid)
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_global_streak_per_user
    ON public.user_streaks (user_id)
    WHERE habit_id IS NULL;
