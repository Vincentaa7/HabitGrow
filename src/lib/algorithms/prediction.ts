// src/lib/algorithms/prediction.ts
import { Habit, HabitSchedule } from '@/types/database';
import { HabitRiskPrediction } from '@/types';
import { isHabitScheduledOnDate, parseDateString, toDateString } from './schedule';

export interface HabitCompletionRecord {
  habit_id: string;
  date: string; // 'YYYY-MM-DD'
  completed_at: string; // ISO timestamp
  value: number;
}

export interface PredictionInput {
  habit: Pick<
    Habit,
    | 'id'
    | 'name'
    | 'icon'
    | 'color'
    | 'difficulty'
    | 'frequency_type'
    | 'target_value'
    | 'target_unit'
    | 'start_date'
    | 'end_date'
    | 'schedule_updated_at'
    | 'is_active'
    | 'is_archived'
    | 'created_at'
  >;
  schedules: HabitSchedule[];
  completions: HabitCompletionRecord[];
  evaluationDate?: Date;
  timezone?: string;
  totalScheduledToday: number;
  totalDifficultyPointsToday: number;
}

const DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

/**
 * Bobot Kriteria Metode Simple Additive Weighting (SAW) untuk SPK Retensi Kebiasaan:
 * - W1 (30%): Tingkat Terlewat 14 Hari Terakhir (Recent Miss Rate)
 * - W2 (25%): Kerentanan Historis Hari Terkait (Day-of-Week Vulnerability)
 * - W3 (15%): Beban Kognitif / Kesulitan Tugas Hari Ini (Daily Workload Fatigue)
 * - W4 (15%): Maturitas / Kerentanan Usia Kebiasaan (Habit Maturity & Fragility)
 * - W5 (15%): Pola Penundaan Larut Malam (Late Hour Procrastination)
 * Total Bobot W = 1.00 (100%).
 *
 * Catatan Kalibrasi:
 * Nilai bobot berikut merupakan parameter rancangan awal (Direct Rating 3 Tier Perilaku)
 * yang diekstrak terpusat agar siap dikalibrasi menggunakan hasil kuesioner responden.
 */
export const SAW_WEIGHTS = {
  MISS_RATE: 0.30,
  WEEKDAY: 0.25,
  WORKLOAD: 0.15,
  MATURITY: 0.15,
  LATE_HOUR: 0.15,
} as const;

/**
 * Bobot poin kesulitan kebiasaan untuk menghitung total beban kognitif harian (C3).
 */
export const HABIT_DIFFICULTY_POINTS = {
  EASY: 1,
  MEDIUM: 2,
  HARD: 3,
} as const;

/**
 * Batas atas poin kesulitan harian (C3) untuk normalisasi skala tetap [0, 1].
 * Nilai 16 poin merupakan parameter rancangan awal yang siap dikalibrasi
 * berdasarkan hasil kuesioner responden.
 */
export const MAX_DAILY_WORKLOAD_POINTS = 16;

/**
 * Skala ordinal baku (1–4, dinormalisasi rating / 4) untuk kriteria C4 (Habit Maturity & Fragility),
 * selaras dengan fase pembentukan kebiasaan pada literatur Singh et al. (2024):
 * - 14–21 hari  -> ordinal 4 -> 1.00 (fase awal pasca-observasi / minggu ke-3)
 * - 22–30 hari  -> ordinal 3 -> 0.75 (fase adaptasi bulan pertama / minggu ke-4)
 * - 31–59 hari  -> ordinal 2 -> 0.50 (fase penguatan rutinitas / bulan ke-2)
 * - >= 60 hari  -> ordinal 1 -> 0.25 (fase kebiasaan mapan / automaticity)
 */
export const C4_MATURITY_ORDINAL_MAX = 4;

/**
 * Skala ordinal baku (0–4, dinormalisasi rating / 4) untuk kriteria C5 (Late Hour Procrastination),
 * dihitung dengan penalti per kejadian penyelesaian dalam jendela 14 hari:
 * - < 12:00       (Pagi)        -> ordinal 0 -> 0.00
 * - 12:00–15:59   (Siang)       -> ordinal 1 -> 0.25
 * - 16:00–19:59   (Sore)        -> ordinal 2 -> 0.50
 * - 20:00–21:59   (Malam)       -> ordinal 3 -> 0.75
 * - >= 22:00      (Larut Malam) -> ordinal 4 -> 1.00
 */
export const C5_LATE_HOUR_ORDINAL_MAX = 4;

/**
 * Nilai fallback netral C5 (ordinal tengah 2/4 = 0.50) apabila belum terdapat log
 * penyelesaian (0 completion) dalam jendela 14 hari terakhir, sehingga tidak berasumsi
 * ekstrem sebagai pengerjaan pagi (0.00) maupun larut malam (1.00).
 */
export const C5_NO_COMPLETION_FALLBACK = 2 / C5_LATE_HOUR_ORDINAL_MAX;

/**
 * Memetakan usia kebiasaan (dalam hari) ke skor kerentanan C4 pada skala ordinal 1–4 ternormalisasi (rating / 4).
 * Usia < 14 hari tetap dipetakan pada kerentanan tertinggi (1.00) untuk konsistensi helper internal,
 * sementara aktivasi intervensi pada produksi dijaga oleh isHabitEligibleForPrediction (>= 14 hari).
 */
export function getMaturityFragilityScore(daysSinceCreation: number): number {
  if (daysSinceCreation <= 21) return 4 / C4_MATURITY_ORDINAL_MAX; // 1.00 (14–21 hari)
  if (daysSinceCreation <= 30) return 3 / C4_MATURITY_ORDINAL_MAX; // 0.75 (22–30 hari)
  if (daysSinceCreation <= 59) return 2 / C4_MATURITY_ORDINAL_MAX; // 0.50 (31–59 hari)
  return 1 / C4_MATURITY_ORDINAL_MAX; // 0.25 (>= 60 hari)
}

/**
 * Memetakan jam lokal penyelesaian (0–23) ke skor penalti penundaan C5
 * pada skala ordinal 0–4 ternormalisasi (rating / 4).
 */
export function getLateHourPenaltyScore(hour: number): number {
  if (hour >= 22) return 4 / C5_LATE_HOUR_ORDINAL_MAX; // 1.00 (Larut Malam: >= 22:00)
  if (hour >= 20) return 3 / C5_LATE_HOUR_ORDINAL_MAX; // 0.75 (Malam: 20:00–21:59)
  if (hour >= 16) return 2 / C5_LATE_HOUR_ORDINAL_MAX; // 0.50 (Sore: 16:00–19:59)
  if (hour >= 12) return 1 / C5_LATE_HOUR_ORDINAL_MAX; // 0.25 (Siang: 12:00–15:59)
  return 0 / C5_LATE_HOUR_ORDINAL_MAX; // 0.00 (Pagi: < 12:00)
}

/**
 * Mengekstrak jam lokal (0-23) dari timestamp ISO berdasarkan zona waktu pengguna.
 * Mencegah bug perbedaan zona waktu antara server cloud (UTC) dan waktu lokal pengguna (WIB/WITA/WIT).
 */
export function getHourInTimezone(isoTimestamp: string, timeZone: string = 'Asia/Jakarta'): number {
  const d = new Date(isoTimestamp);
  if (isNaN(d.getTime())) return 12;

  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const formattedHour = formatter.format(d);
    const parsed = parseInt(formattedHour, 10);
    return isNaN(parsed) ? d.getHours() : parsed % 24;
  } catch {
    return d.getHours();
  }
}

/**
 * Mengekstrak tanggal kalender lokal (00:00:00) dari timestamp ISO berdasarkan zona waktu pengguna.
 * Menjamin perhitungan usia kebiasaan (daysSinceCreation) konsisten antara server UTC dan klien WIB/WITA/WIT.
 */
export function getDateInTimezone(isoTimestamp: string, timeZone: string = 'Asia/Jakarta'): Date {
  const d = new Date(isoTimestamp);
  if (isNaN(d.getTime())) {
    const fallback = parseDateString(isoTimestamp);
    fallback.setHours(0, 0, 0, 0);
    return fallback;
  }

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(d);
    const year = Number(parts.find((p) => p.type === 'year')?.value);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    if (year && month && day) {
      return new Date(year, month - 1, day, 0, 0, 0, 0);
    }
  } catch {
    // Fallback to local Date midnight
  }

  const fallback = new Date(d);
  fallback.setHours(0, 0, 0, 0);
  return fallback;
}

export function predictHabitFailureRisk(input: PredictionInput): HabitRiskPrediction {
  const {
    habit,
    schedules,
    completions,
    evaluationDate = new Date(),
    timezone = 'Asia/Jakarta',
    totalDifficultyPointsToday,
  } = input;

  const evalDate = new Date(evaluationDate);
  evalDate.setHours(0, 0, 0, 0);
  const currentDayOfWeek = evalDate.getDay();
  const currentDayName = DAY_NAMES[currentDayOfWeek];

  const completionDatesSet = new Set(completions.map((c) => c.date));

  // --- Kriteria 1: Tingkat Terlewat dalam 14 Hari Terakhir (C1) ---
  const startDate = parseDateString(habit.start_date);
  startDate.setHours(0, 0, 0, 0);

  // If schedule was expanded (e.g., SELECTED_DAYS -> DAILY), never count days prior to schedule_updated_at as phantom misses
  let effectiveStartDate = new Date(startDate);
  if (habit.schedule_updated_at) {
    const schedUpdated = parseDateString(habit.schedule_updated_at);
    schedUpdated.setHours(0, 0, 0, 0);
    if (schedUpdated > effectiveStartDate) {
      effectiveStartDate = schedUpdated;
    }
  }

  let past14ScheduledCount = 0;
  let past14MissedCount = 0;

  for (let i = 1; i <= 14; i++) {
    const checkDate = new Date(evalDate);
    checkDate.setDate(checkDate.getDate() - i);

    if (checkDate >= effectiveStartDate && isHabitScheduledOnDate(habit, schedules, checkDate)) {
      past14ScheduledCount += 1;
      const dateStr = toDateString(checkDate);
      if (!completionDatesSet.has(dateStr)) {
        past14MissedCount += 1;
      }
    }
  }

  const c1_missRate = past14ScheduledCount > 0 ? past14MissedCount / past14ScheduledCount : 0.0;

  // --- Kriteria 2: Kerentanan Historis Hari yang Sama (C2) ---
  let sameWeekdayScheduledCount = 0;
  let sameWeekdayMissedCount = 0;

  for (let i = 1; i <= 14; i++) {
    const checkDate = new Date(evalDate);
    checkDate.setDate(checkDate.getDate() - i);

    if (
      checkDate >= effectiveStartDate &&
      checkDate.getDay() === currentDayOfWeek &&
      isHabitScheduledOnDate(habit, schedules, checkDate)
    ) {
      sameWeekdayScheduledCount += 1;
      const dateStr = toDateString(checkDate);
      if (!completionDatesSet.has(dateStr)) {
        sameWeekdayMissedCount += 1;
      }
    }
  }

  const c2_weekday =
    sameWeekdayScheduledCount > 0 ? sameWeekdayMissedCount / sameWeekdayScheduledCount : 0.0;

  // --- Kriteria 3: Beban Kognitif Harian Hari Ini (C3) ---
  // Normalisasi terhadap batas atas beban kognitif harian terpusat (MAX_DAILY_WORKLOAD_POINTS = 16)
  const c3_workload = Math.min(1.0, Math.max(0.0, totalDifficultyPointsToday / MAX_DAILY_WORKLOAD_POINTS));

  // --- Kriteria 4: Maturitas & Kerentanan Usia Kebiasaan (C4) ---
  // Skala ordinal baku 1–4 ternormalisasi (rating / 4), selaras dengan Singh et al. (2024):
  // - 14–21 hari : ordinal 4 -> 1.00 (Fase Rawan Awal Pasca-Observasi / Minggu ke-3)
  // - 22–30 hari : ordinal 3 -> 0.75 (Fase Adaptasi Bulan Pertama / Minggu ke-4)
  // - 31–59 hari : ordinal 2 -> 0.50 (Fase Penguatan Rutinitas / Bulan ke-2)
  // - >= 60 hari : ordinal 1 -> 0.25 (Fase Kebiasaan Mapan / Automaticity)
  const createdDate = habit.created_at
    ? getDateInTimezone(habit.created_at, timezone)
    : new Date(startDate);
  createdDate.setHours(0, 0, 0, 0);
  const daysSinceCreation = Math.max(
    0,
    Math.round((evalDate.getTime() - createdDate.getTime()) / (1000 * 3600 * 24))
  );

  const c4_maturity = getMaturityFragilityScore(daysSinceCreation);

  // --- Kriteria 5: Pola Penundaan Larut Malam (C5) ---
  // Metode Per-Completion Penalty pada skala ordinal baku 0–4 ternormalisasi (rating / 4):
  // setiap riwayat penyelesaian dalam 14 hari terakhir dipetakan lebih dulu ke skor penalti jam lokalnya
  // (0.00 / 0.25 / 0.50 / 0.75 / 1.00), lalu dirata-ratakan.
  // Mencegah distorsi rata-rata jam mentah (misal: jam 07:00 pagi dan 23:00 malam saling menetralkan jadi 15:00 siang).
  const recentCompletions = completions.filter((c) => {
    const cDate = parseDateString(c.date);
    const diff = Math.round((evalDate.getTime() - cDate.getTime()) / (1000 * 3600 * 24));
    return diff >= 0 && diff <= 14;
  });

  let c5_lateHour = C5_NO_COMPLETION_FALLBACK;
  if (recentCompletions.length > 0) {
    // Model tenggat (deadline) harian: setiap centang dicatat pada tanggal lokal saat diklik,
    // dengan tenggat pukul 23:59 di hari yang sama.
    // Maka jam < 12:00 (dini hari / pagi) berarti dikerjakan paling awal (penalti 0.00),
    // sedangkan >= 22:00 berarti < 2 jam sebelum tenggat (penalti 1.00).
    const penaltyScores = recentCompletions.map((c) => {
      const hour = getHourInTimezone(c.completed_at, timezone);
      return getLateHourPenaltyScore(hour);
    });
    c5_lateHour = penaltyScores.reduce((acc, s) => acc + s, 0) / penaltyScores.length;
  }

  // --- Perhitungan Matriks Penjumlahan Terbobot Metode SAW (Simple Additive Weighting) ---
  // Seluruh kriteria bertipe BENEFIT (semakin tinggi nilainya, semakin tinggi kerentanan gagal)
  // V = W1*R1 + W2*R2 + W3*R3 + W4*R4 + W5*R5
  const preferenceScore =
    SAW_WEIGHTS.MISS_RATE * c1_missRate +
    SAW_WEIGHTS.WEEKDAY * c2_weekday +
    SAW_WEIGHTS.WORKLOAD * c3_workload +
    SAW_WEIGHTS.MATURITY * c4_maturity +
    SAW_WEIGHTS.LATE_HOUR * c5_lateHour;

  const failurePercentage = Math.min(99, Math.max(1, Math.round(preferenceScore * 100)));

  // Menentukan Faktor Kriteria Dominan Penyebab Risiko
  const maturityFactorLabel =
    daysSinceCreation <= 30
      ? 'Kebiasaan masih dalam fase adaptasi pasca-observasi (≤ 30 hari)'
      : daysSinceCreation <= 59
      ? 'Kebiasaan dalam fase penguatan rutinitas (31–59 hari)'
      : 'Faktor pemeliharaan rutinitas jangka panjang';

  const weightedContributions = [
    { factor: `Tingkat terlewat cukup tinggi dalam 14 hari terakhir (${Math.round(c1_missRate * 100)}%)`, weight: SAW_WEIGHTS.MISS_RATE * c1_missRate },
    { factor: `Riwayat historis sering terlewat setiap hari ${currentDayName}`, weight: SAW_WEIGHTS.WEEKDAY * c2_weekday },
    { factor: 'Jadwal kebiasaanmu cukup padat hari ini', weight: SAW_WEIGHTS.WORKLOAD * c3_workload },
    { factor: maturityFactorLabel, weight: SAW_WEIGHTS.MATURITY * c4_maturity },
    { factor: 'Pola pengerjaan cenderung menumpuk larut malam', weight: SAW_WEIGHTS.LATE_HOUR * c5_lateHour },
  ];

  weightedContributions.sort((a, b) => b.weight - a.weight);
  const primaryFactor = weightedContributions[0].factor;

  const riskLevel: 'MODERATE' | 'HIGH' = failurePercentage >= 70 ? 'HIGH' : 'MODERATE';

  // Formulate Adaptive Action Recommendation
  const currentTarget = Number(habit.target_value) || 1;
  const currentUnit = (habit.target_unit || 'kali').trim();
  const unitLower = currentUnit.toLowerCase();
  const isHourUnit = unitLower === 'jam';
  const isLiterUnit = unitLower === 'liter' || unitLower === 'l';

  let suggestedAction: HabitRiskPrediction['suggested_action'];

  // Case 1: Quantitative habit (e.g. Push up 20x, Baca 30 Halaman, Olahraga 30 Menit, Belajar 1 Jam, Minum Air 1 Liter)
  if (currentTarget > 1 || isHourUnit || isLiterUnit) {
    let suggestedTarget: number;
    let suggestedUnit = currentUnit;

    if (isHourUnit && currentTarget === 1) {
      // Smart unit conversion: 1 Jam -> 30 Menit
      suggestedTarget = 30;
      suggestedUnit = 'menit';
    } else if (isLiterUnit && currentTarget === 1) {
      // Smart unit conversion: 1 Liter -> 500 ml
      suggestedTarget = 500;
      suggestedUnit = 'ml';
    } else {
      suggestedTarget = Math.max(1, Math.floor(currentTarget * 0.5));
    }

    suggestedAction = {
      type: 'LOWER_TARGET',
      suggested_target_value: suggestedTarget,
      suggested_target_unit: suggestedUnit,
      message: `Hari ini terasa padat? Tidak apa-apa, kamu bisa pangkas target menjadi ${suggestedTarget} ${suggestedUnit} dulu agar streak dan pohonmu tetap aman.`,
    };
  } else {
    // Case 2: Binary / Checklist habit (e.g. Siram Tanaman, Minum Vitamin)
    // Applies Atomic Habits 2-Minute Rule
    suggestedAction = {
      type: 'CHECKLIST_2MIN',
      message: 'Kamu sedang lelah? Tidak perlu dipaksakan penuh. Cukup gunakan prinsip 2 menit: cicil langkah awalnya atau lakukan versi paling ringannya selama 2 menit (misal: siapkan alatnya saja atau lakukan sebisanya) agar konsistensimu tetap terjaga hari ini!',
    };
  }

  return {
    habit_id: habit.id,
    habit_name: habit.name,
    icon: habit.icon,
    color: habit.color,
    target_value: currentTarget,
    target_unit: habit.target_unit,
    failure_probability: failurePercentage,
    risk_level: riskLevel,
    primary_factor: primaryFactor,
    factor_breakdown: {
      miss_rate_score: Math.round(c1_missRate * 100),
      weekday_vulnerability_score: Math.round(c2_weekday * 100),
      workload_score: Math.round(c3_workload * 100),
      maturity_score: Math.round(c4_maturity * 100),
      late_hour_score: Math.round(c5_lateHour * 100),
    },
    suggested_action: suggestedAction,
  };
}

/**
 * Evaluates whether a habit is mature enough for predictive churn/failure analysis.
 * New habits are granted a 14-day (2-week) baseline grace period to establish consistent behavior,
 * capture at least 2 full calendar cycles, and eliminate small sample noise before triggering
 * predictive early-warning alerts.
 */
export function isHabitEligibleForPrediction(
  habit: Pick<Habit, 'created_at' | 'start_date' | 'schedule_updated_at'>,
  evaluationDate: Date = new Date(),
  timezone: string = 'Asia/Jakarta'
): boolean {
  const evalDate = new Date(evaluationDate);
  evalDate.setHours(0, 0, 0, 0);

  const createdDay = habit.created_at
    ? getDateInTimezone(habit.created_at, timezone)
    : parseDateString(habit.start_date);
  createdDay.setHours(0, 0, 0, 0);

  const daysSinceCreation = Math.max(
    0,
    Math.round((evalDate.getTime() - createdDay.getTime()) / (1000 * 3600 * 24))
  );

  if (daysSinceCreation < 14) {
    return false;
  }

  // If schedule was expanded (e.g. SELECTED_DAYS -> DAILY), grant a fresh 14-day baseline
  // on the new schedule so newly added weekdays do not trigger false alarms.
  if (habit.schedule_updated_at) {
    const schedUpdatedDay = parseDateString(habit.schedule_updated_at);
    schedUpdatedDay.setHours(0, 0, 0, 0);
    const daysSinceScheduleUpdate = Math.max(
      0,
      Math.round((evalDate.getTime() - schedUpdatedDay.getTime()) / (1000 * 3600 * 24))
    );
    if (daysSinceScheduleUpdate < 14) {
      return false;
    }
  }

  return true;
}

