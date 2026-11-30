// src/lib/supabase/admin.ts
import { createClient as createSupabaseClient, SupabaseClient } from '@supabase/supabase-js';

export function hasServiceRoleKey(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.NEXT_PUBLIC_SUPABASE_URL);
}

// Server-only Supabase client with elevated service role privileges
export function createAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
  const serviceRoleKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    'placeholder-service-key';

  return createSupabaseClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Returns a server-only service_role Supabase client for privileged gamification writes
 * (user_levels, user_streaks, user_trees, user_achievements, xp_transactions, habit_completions, activity_logs)
 * after the caller has already verified `supabase.auth.getUser()`.
 * Falls back cleanly to the provided client only if SUPABASE_SERVICE_ROLE_KEY is absent in a local dev sandbox.
 */
export function getAdminWriteClient(fallbackClient: SupabaseClient): SupabaseClient {
  if (hasServiceRoleKey()) {
    return createAdminClient();
  }
  return fallbackClient;
}
