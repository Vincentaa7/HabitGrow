-- 006_starter_streak_freeze.sql
-- Grants 1 free starter Streak Freeze (Perisai Beku) to all existing and new users.
-- Strictly preserves the 13-table 3NF schema (zero new tables, zero destructive DELETE statements).
-- Safe & idempotent: tracks grant in `activity_logs` ('STARTER_FREEZE_GRANTED') so re-running never double-grants.

-- 1. Set default freeze_count = 1 for any new global user_streaks row
ALTER TABLE public.user_streaks
    ALTER COLUMN freeze_count SET DEFAULT 1;

-- 2. Update new-user signup trigger so every new user starts with 1 free starter Perisai Beku
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    -- 1. Create Profile
    INSERT INTO public.profiles (id, display_name, avatar_url)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
        COALESCE(NEW.raw_user_meta_data->>'avatar_url', '')
    );

    -- 2. Create Initial Level (0 XP, 0 Points)
    INSERT INTO public.user_levels (user_id, level, total_xp, points)
    VALUES (NEW.id, 1, 0, 0);

    -- 3. Create Initial Tree State
    INSERT INTO public.user_trees (user_id, stage, health, consistency_score, growth_points)
    VALUES (NEW.id, 'Seed', 100, 0.00, 0);

    -- 4. Create Initial Global Streak with 1 Free Starter Perisai Beku
    INSERT INTO public.user_streaks (user_id, habit_id, current_streak, longest_streak, freeze_count)
    VALUES (NEW.id, NULL, 0, 0, 1)
    ON CONFLICT (user_id) WHERE habit_id IS NULL DO NOTHING;

    -- 5. Log starter gift atomically in activity_logs
    INSERT INTO public.activity_logs (user_id, activity_type, entity_type, metadata)
    VALUES (
        NEW.id,
        'STARTER_FREEZE_GRANTED',
        'streak',
        '{"amount": 1, "reason": "starter_gift", "new_freeze_count": 1}'::jsonb
    );

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 3a. Ensure every existing user in profiles has a global user_streaks row (starting at 0 before step 3b adds +1)
INSERT INTO public.user_streaks (user_id, habit_id, current_streak, longest_streak, freeze_count)
SELECT p.id, NULL, 0, 0, 0
FROM public.profiles p
WHERE NOT EXISTS (
    SELECT 1
    FROM public.user_streaks s
    WHERE s.user_id = p.id
      AND s.habit_id IS NULL
);

-- 3b. Atomically grant +1 starter Perisai Beku (capped at 5) to every existing user who hasn't received it yet
WITH eligible_users AS (
    SELECT s.id, s.user_id
    FROM public.user_streaks s
    WHERE s.habit_id IS NULL
      AND NOT EXISTS (
          SELECT 1
          FROM public.activity_logs l
          WHERE l.user_id = s.user_id
            AND l.activity_type = 'STARTER_FREEZE_GRANTED'
      )
),
granted AS (
    UPDATE public.user_streaks s
    SET freeze_count = LEAST(5, s.freeze_count + 1),
        updated_at = timezone('utc'::text, now())
    FROM eligible_users e
    WHERE s.id = e.id
    RETURNING s.user_id, s.freeze_count
)
INSERT INTO public.activity_logs (user_id, activity_type, entity_type, metadata)
SELECT
    g.user_id,
    'STARTER_FREEZE_GRANTED',
    'streak',
    jsonb_build_object('amount', 1, 'reason', 'starter_gift', 'new_freeze_count', g.freeze_count)
FROM granted g;
