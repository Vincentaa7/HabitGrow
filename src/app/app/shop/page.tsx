// src/app/app/shop/page.tsx
'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import confetti from 'canvas-confetti';
import { DashboardSummary } from '@/types';
import { toDateString } from '@/lib/algorithms/schedule';
import { cn } from '@/lib/utils';
import { PointIcon } from '@/components/ui/PointIcon';
import {
  Store,
  Snowflake,
  Shield,
  ShoppingBag,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Trophy,
  Info,
  Flame,
  ArrowRight,
  History,
  Loader2,
  Gift,
} from 'lucide-react';

interface ShopHistoryItem {
  id: string;
  type: 'SHOP_PURCHASE' | 'STREAK_FROZEN' | string;
  metadata: {
    item?: string;
    item_name?: string;
    price?: number;
    new_freeze_count?: number;
    remaining_points?: number;
    frozen_date?: string;
    streak_preserved?: number;
    remaining_freezes?: number;
  };
  created_at: string;
}

interface ShopData {
  points: number;
  freeze_count: number;
  max_freezes: number;
  freeze_price: number;
  current_streak: number;
  last_frozen_date: string | null;
  earning_rules: {
    easy: number;
    medium: number;
    hard: number;
    achievement: number;
  };
  history: ShopHistoryItem[];
}

function formatDateTimeId(isoString: string): string {
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoString;
  }
}

function formatShortDateId(dateStr?: string): string {
  if (!dateStr) return '-';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return dateStr;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${parts[2]} ${months[(parts[1] || 1) - 1] || ''} ${parts[0]}`;
}

export default function ShopPage() {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const { data: shop, isLoading, error } = useQuery<ShopData>({
    queryKey: ['shop'],
    queryFn: async () => {
      const localDate = toDateString(new Date());
      const res = await fetch(`/api/shop?date=${localDate}`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Gagal memuat data toko');
      return json.data;
    },
    staleTime: 1000 * 60,
  });

  const buyFreezeMutation = useMutation({
    mutationFn: async () => {
      const localDate = toDateString(new Date());
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: 'STREAK_FREEZE', date: localDate }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Gagal membeli Perisai Beku');
      return json;
    },
    onSuccess: (json) => {
      confetti({
        particleCount: 70,
        spread: 65,
        origin: { y: 0.7 },
        colors: ['#38bdf8', '#06b6d4', '#10b981', '#f59e0b'],
      });

      setFeedback({
        type: 'success',
        message: json.message || 'Berhasil membeli 1 Perisai Beku!',
      });

      // Immediately update Navbar / Dashboard cache so Points and Freeze count reflect in 0ms
      const prevSummary = queryClient.getQueryData<DashboardSummary>(['dashboard-summary']);
      if (prevSummary && json.data) {
        queryClient.setQueryData<DashboardSummary>(['dashboard-summary'], {
          ...prevSummary,
          user_level: {
            ...prevSummary.user_level,
            points: json.data.points,
          },
          streak: {
            ...prevSummary.streak,
            freeze_count: json.data.freeze_count,
            max_freezes: json.data.max_freezes,
          },
        });
      }

      queryClient.invalidateQueries({ queryKey: ['shop'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });

      setTimeout(() => {
        setFeedback((curr) => (curr?.type === 'success' ? null : curr));
      }, 5000);
    },
    onError: (err: unknown) => {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal membeli Perisai Beku.',
      });
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-32 rounded-3xl bg-slate-200 dark:bg-[#1e293b]" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 rounded-3xl bg-slate-200 dark:bg-[#1e293b]" />
          <div className="lg:col-span-5 h-80 rounded-3xl bg-slate-200 dark:bg-[#1e293b]" />
        </div>
      </div>
    );
  }

  if (error || !shop) {
    return (
      <div className="p-8 text-center rounded-3xl bg-white dark:bg-[#0f172a] border border-red-200 dark:border-red-900/50 space-y-3">
        <p className="text-sm font-semibold text-red-600 dark:text-red-400">
          {error instanceof Error ? error.message : 'Gagal memuat halaman Toko'}
        </p>
        <button
          onClick={() => queryClient.invalidateQueries({ queryKey: ['shop'] })}
          className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-[#1e293b] text-white text-xs font-semibold hover:bg-slate-800 transition cursor-pointer"
        >
          Muat Ulang
        </button>
      </div>
    );
  }

  const hasShield = shop.freeze_count > 0;
  const wasUsedUp = !hasShield && Boolean(shop.last_frozen_date);
  const isMaxed = shop.freeze_count >= shop.max_freezes;
  const canAfford = shop.points >= shop.freeze_price;
  const pointsNeeded = Math.max(0, shop.freeze_price - shop.points);

  return (
    <div className="space-y-6">
      {/* 1. Header & Points Wallet Banner */}
      <section className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/90 dark:border-[#1e293b] p-5 sm:p-7 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
              <Store className="w-4 h-4" />
              <span>Toko HabitGrow</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 dark:text-white tracking-tight">
              Lindungi Streak dengan Poinmu
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 max-w-xl">
              Tukar Poin hasil konsistensi harianmu menjadi Perisai Beku. Membelanjakan Poin tidak akan mengurangi XP maupun Level kamu.
            </p>
          </div>

          {/* Wallet Pill */}
          <div className="flex items-center gap-3 p-4 rounded-2xl bg-gradient-to-br from-amber-50 to-yellow-50/80 dark:from-amber-950/45 dark:to-yellow-950/25 border border-amber-300/70 dark:border-amber-700/60 shrink-0 self-start sm:self-auto">
            <div className="w-11 h-11 rounded-2xl bg-amber-100/80 dark:bg-amber-900/40 border border-amber-300/60 dark:border-amber-700/50 flex items-center justify-center shadow-xs">
              <PointIcon className="w-7 h-7" />
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-700/80 dark:text-amber-400/80 block">
                Saldo Poin Kamu
              </span>
              <span className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {shop.points.toLocaleString('id-ID')}{' '}
                <span className="text-xs font-bold text-amber-600 dark:text-amber-400">Poin</span>
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Feedback Toast Banner */}
      {feedback && (
        <div
          className={cn(
            'p-4 rounded-2xl border flex items-center gap-3 text-xs sm:text-sm font-semibold animate-in fade-in slide-in-from-top-2 duration-200',
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300'
          )}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertCircle className="w-5 h-5 shrink-0 text-red-600 dark:text-red-400" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* 2. Main Grid: Featured Item (Perisai Beku) + Earning Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT (7 cols): Perisai Beku Showcase */}
        <div className="lg:col-span-7 space-y-6">
          <div
            className={cn(
              'relative overflow-hidden rounded-3xl bg-white dark:bg-[#0f172a] border p-5 sm:p-7 shadow-sm space-y-6 transition-colors duration-300',
              hasShield
                ? 'border-cyan-200/90 dark:border-cyan-900/60'
                : 'border-slate-200/90 dark:border-[#1e293b]'
            )}
          >
            {/* Subtle top accent: icy blue when shield active, slate gray when used/empty */}
            <div
              className={cn(
                'absolute inset-x-0 top-0 h-1.5 transition-all duration-300',
                hasShield
                  ? 'bg-gradient-to-r from-cyan-400 via-sky-500 to-blue-500'
                  : 'bg-gradient-to-r from-slate-300 via-slate-400 to-slate-300 dark:from-slate-700 dark:via-slate-600 dark:to-slate-700'
              )}
            />

            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pt-1">
              <div className="flex items-start gap-4">
                <div
                  className={cn(
                    'relative w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 transition-all duration-300',
                    hasShield
                      ? 'bg-gradient-to-br from-cyan-400 to-sky-600 text-white shadow-lg shadow-cyan-500/25'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 border border-slate-300/80 dark:border-slate-700'
                  )}
                  title={
                    hasShield
                      ? `Perisai Beku Siaga (${shop.freeze_count}/${shop.max_freezes})`
                      : wasUsedUp
                      ? 'Perisai Beku sudah terpakai / habis'
                      : 'Belum memiliki Perisai Beku'
                  }
                >
                  <Shield className="w-9 h-9 stroke-[1.8]" />
                  <Snowflake
                    className={cn(
                      'w-4 h-4 absolute',
                      hasShield ? 'text-white' : 'text-slate-400 dark:text-slate-500'
                    )}
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg sm:text-xl font-black text-slate-900 dark:text-white">
                      Perisai Beku (Streak Freeze)
                    </h2>
                    <span
                      className={cn(
                        'text-[11px] font-bold px-2 py-0.5 rounded-full border transition-colors',
                        hasShield
                          ? 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                      )}
                    >
                      {hasShield
                        ? 'Siaga Melindungi'
                        : wasUsedUp
                        ? 'Terpakai · Habis'
                        : 'Stok Kosong'}
                    </span>
                  </div>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {hasShield
                      ? 'Membekukan streak secara otomatis jika kamu terlewat 1 hari, sehingga rantai streak tidak jatuh ke 0.'
                      : wasUsedUp
                      ? 'Perisai Beku kamu sudah terpakai dan habis. Beli lagi di bawah agar streak tetap terlindungi!'
                      : 'Belum ada Perisai Beku terpasang. Beli dengan Poin agar streakmu aman saat berhalangan.'}
                  </p>
                </div>
              </div>

              {/* Price Badge */}
              <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-950/45 dark:to-yellow-950/25 border border-amber-300/80 dark:border-amber-700/60 text-amber-700 dark:text-amber-300 font-black text-sm shrink-0 self-start">
                <PointIcon className="w-4.5 h-4.5" />
                <span>{shop.freeze_price} Poin</span>
              </div>
            </div>

            {/* 5-Slot Inventory Visualizer */}
            <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-[#020617]/60 border border-slate-200/80 dark:border-[#1e293b] space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Shield className={cn('w-4 h-4', hasShield ? 'text-cyan-500' : 'text-slate-400')} />
                  <span>Stok Perisai Beku Aktif</span>
                </span>
                <span
                  className={cn(
                    'font-black',
                    hasShield ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400 dark:text-slate-500'
                  )}
                >
                  {shop.freeze_count} / {shop.max_freezes} {hasShield ? 'Terpasang' : '(Habis)'}
                </span>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {Array.from({ length: shop.max_freezes }).map((_, idx) => {
                  const isFilled = idx < shop.freeze_count;
                  const showSpentLabel = !hasShield && wasUsedUp && idx === 0;
                  return (
                    <div
                      key={idx}
                      className={cn(
                        'h-14 sm:h-16 rounded-2xl flex flex-col items-center justify-center gap-1 border transition-all duration-300',
                        isFilled
                          ? 'bg-gradient-to-b from-cyan-50 to-sky-100/80 dark:from-cyan-950/60 dark:to-sky-950/70 border-cyan-300 dark:border-cyan-700 text-cyan-600 dark:text-cyan-300 shadow-xs'
                          : showSpentLabel
                          ? 'bg-slate-100 dark:bg-slate-800/80 border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                          : 'bg-white/70 dark:bg-[#0f172a]/70 border-dashed border-slate-300 dark:border-slate-700 text-slate-300 dark:text-slate-600'
                      )}
                      title={
                        isFilled
                          ? `Slot #${idx + 1}: Siaga`
                          : showSpentLabel
                          ? 'Perisai sudah terpakai'
                          : `Slot #${idx + 1}: Kosong`
                      }
                    >
                      <Shield className={cn('w-5 h-5', isFilled && 'fill-cyan-400/25 drop-shadow-xs')} />
                      <span className="text-[10px] font-bold">
                        {isFilled ? 'Siaga' : showSpentLabel ? 'Terpakai' : 'Kosong'}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                <span className="inline-flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-orange-500" />
                  Streak saat ini: <strong className="text-slate-800 dark:text-slate-200">{shop.current_streak} hari</strong>
                </span>
                {shop.last_frozen_date && (
                  <span>Terakhir dibekukan: {formatShortDateId(shop.last_frozen_date)}</span>
                )}
              </div>
            </div>

            {/* Purchase Action Button */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <button
                type="button"
                disabled={isMaxed || !canAfford || buyFreezeMutation.isPending}
                onClick={() => buyFreezeMutation.mutate()}
                className={cn(
                  'flex-1 inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl font-extrabold text-sm transition-all cursor-pointer active:scale-[0.99]',
                  isMaxed
                    ? 'bg-cyan-100 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-800 cursor-not-allowed'
                    : canAfford
                    ? 'bg-gradient-to-r from-cyan-500 to-sky-600 hover:from-cyan-400 hover:to-sky-500 text-white shadow-md shadow-cyan-500/25'
                    : 'bg-slate-100 dark:bg-[#1e293b] text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 cursor-not-allowed'
                )}
              >
                {buyFreezeMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memproses Pembelian...</span>
                  </>
                ) : isMaxed ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Stok Perisai Penuh ({shop.freeze_count}/{shop.max_freezes})</span>
                  </>
                ) : !canAfford ? (
                  <>
                    <PointIcon className="w-4 h-4 opacity-70" />
                    <span>Butuh {pointsNeeded} Poin Lagi</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-4 h-4" />
                    <span>Beli 1 Perisai Beku &middot; {shop.freeze_price} Poin</span>
                  </>
                )}
              </button>

              <Link
                href="/app/dashboard"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3.5 rounded-2xl border border-slate-200 dark:border-[#1e293b] text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1e293b] transition"
              >
                <span>Kumpulkan Poin</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {/* Clear Mechanics Info Box */}
            <div className="p-4 rounded-2xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200/70 dark:border-sky-900/50 space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <div className="flex items-center gap-1.5 font-bold text-sky-800 dark:text-sky-300">
                <Info className="w-4 h-4 shrink-0" />
                <span>Cara Kerja Perisai Beku</span>
              </div>
              <ul className="space-y-1.5 list-disc pl-4 text-[11px] sm:text-xs leading-relaxed">
                <li>
                  <strong>Hanya aktif jika streak sedang berjalan (&gt; 0):</strong> Bila streak masih 0 atau kamu belum memulai kebiasaan, perisai tidak akan terpakai.
                </li>
                <li>
                  <strong>Otomatis membekukan hari bolos:</strong> Jika kamu lupa mencentang 1 hari penuh, 1 Perisai Beku otomatis terpakai sehingga streak tetap bertahan di angka terakhir (tidak tambah dan tidak reset ke 0).
                </li>
                <li>
                  <strong>Mode Perlindungan Berurutan:</strong> Jika kamu bolos beberapa hari berturut-turut, perisai akan otomatis melindungi hari-hari awal sesuai stok yang dimiliki sebelum streak terputus.
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* RIGHT (5 cols): How to Earn Points + Activity History */}
        <div className="lg:col-span-5 space-y-6">
          {/* Earning Rules Card */}
          <div className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/90 dark:border-[#1e293b] p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                  Cara Mendapatkan Poin
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Otomatis masuk saat menyelesaikan kebiasaan &amp; trofi
                </p>
              </div>
            </div>

            <div className="space-y-2">
              {[
                {
                  label: 'Kebiasaan Mudah',
                  sub: 'Tingkat kesulitan Easy',
                  reward: `+${shop.earning_rules.easy} Poin`,
                  badgeClass: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60',
                },
                {
                  label: 'Kebiasaan Sedang',
                  sub: 'Tingkat kesulitan Medium',
                  reward: `+${shop.earning_rules.medium} Poin`,
                  badgeClass: 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60',
                },
                {
                  label: 'Kebiasaan Sulit',
                  sub: 'Tingkat kesulitan Hard',
                  reward: `+${shop.earning_rules.hard} Poin`,
                  badgeClass: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60',
                },
                {
                  label: 'Buka Trofi Pencapaian',
                  sub: 'Bonus setiap achievement baru',
                  reward: `+${shop.earning_rules.achievement} Poin`,
                  badgeClass: 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800/60',
                  icon: Trophy,
                },
              ].map((row) => (
                <div
                  key={row.label}
                  className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50/70 dark:bg-[#1e293b]/40 border border-slate-100 dark:border-[#1e293b]"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">{row.label}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{row.sub}</p>
                  </div>
                  <span
                    className={cn(
                      'text-xs font-extrabold px-2.5 py-1 rounded-xl border shrink-0',
                      row.badgeClass
                    )}
                  >
                    {row.reward}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Transaction & Freeze History Card */}
          <div className="rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200/90 dark:border-[#1e293b] p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <History className="w-4 h-4 text-slate-400" />
                <span>Riwayat Toko &amp; Perisai</span>
              </h3>
              <span className="text-[11px] font-semibold text-slate-400">
                {shop.history.length} catatan
              </span>
            </div>

            {shop.history.length === 0 ? (
              <div className="py-6 text-center rounded-2xl bg-slate-50 dark:bg-[#1e293b]/40 border border-dashed border-slate-200 dark:border-[#1e293b] px-4">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Belum ada riwayat pembelian atau aktivasi Perisai Beku.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {shop.history.map((item) => {
                  const isFreezeActivation = item.type === 'STREAK_FROZEN';
                  const isStarterGift = item.type === 'STARTER_FREEZE_GRANTED';
                  return (
                    <div
                      key={item.id}
                      className="flex items-start gap-3 p-3 rounded-2xl bg-slate-50/70 dark:bg-[#1e293b]/40 border border-slate-100 dark:border-[#1e293b]"
                    >
                      <div
                        className={cn(
                          'w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
                          isFreezeActivation
                            ? 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-600 dark:text-cyan-400'
                            : isStarterGift
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
                            : 'bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
                        )}
                      >
                        {isFreezeActivation ? (
                          <Snowflake className="w-4 h-4" />
                        ) : isStarterGift ? (
                          <Gift className="w-4 h-4" />
                        ) : (
                          <ShoppingBag className="w-4 h-4" />
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                          {isFreezeActivation
                            ? `Streak Dibekukan (${formatShortDateId(item.metadata.frozen_date)})`
                            : isStarterGift
                            ? 'Hadiah Perisai Beku Gratis'
                            : 'Beli Perisai Beku'}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {isFreezeActivation
                            ? `Streak terselamatkan: ${item.metadata.streak_preserved ?? 0} hari · Sisa perisai: ${item.metadata.remaining_freezes ?? 0}`
                            : isStarterGift
                            ? `+1 Perisai Beku (Starter Gift) · Stok menjadi ${item.metadata.new_freeze_count ?? 1}/${shop.max_freezes}`
                            : `-${item.metadata.price ?? shop.freeze_price} Poin · Stok menjadi ${item.metadata.new_freeze_count ?? 1}/${shop.max_freezes}`}
                        </p>
                        <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                          {formatDateTimeId(item.created_at)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
