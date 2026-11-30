// src/lib/algorithms/__tests__/schedule.test.ts
import { describe, it, expect } from 'vitest';
import { didScheduleExpand, validateCompletionDate } from '../schedule';

describe('validateCompletionDate (Anti-Backdate & Anti-Future Server Guard)', () => {
  it('accepts today in the user timezone (Asia/Jakarta)', () => {
    // 2026-11-30 13:00 UTC = 2026-11-30 20:00 WIB
    const now = new Date('2026-11-30T13:00:00Z');
    const res = validateCompletionDate('2026-11-30', now, 'Asia/Jakarta');

    expect(res.valid).toBe(true);
    expect(res.normalizedDate).toBe('2026-11-30');
  });

  it('defaults to server today when requestedDateStr is omitted', () => {
    // 2026-11-30 18:00 UTC = 2026-12-01 01:00 WIB
    const now = new Date('2026-11-30T18:00:00Z');
    const res = validateCompletionDate(undefined, now, 'Asia/Jakarta');

    expect(res.valid).toBe(true);
    expect(res.normalizedDate).toBe('2026-12-01');
  });

  it('rejects backdated yesterday completion after the 5-minute midnight grace window', () => {
    // 2026-11-30 17:10 UTC = 2026-12-01 00:10 WIB (past 00:04 grace)
    const now = new Date('2026-11-30T17:10:00Z');
    const res = validateCompletionDate('2026-11-30', now, 'Asia/Jakarta');

    expect(res.valid).toBe(false);
    expect(res.reason).toContain('sudah lewat');
  });

  it('allows yesterday within the narrow 5-minute midnight rollover grace window (00:00-00:04)', () => {
    // 2026-11-30 17:02 UTC = 2026-12-01 00:02 WIB (within 00:00-00:04 grace)
    const now = new Date('2026-11-30T17:02:00Z');
    const res = validateCompletionDate('2026-11-30', now, 'Asia/Jakarta');

    expect(res.valid).toBe(true);
    expect(res.normalizedDate).toBe('2026-11-30');
  });

  it('rejects multi-day backdate attempts even during the midnight grace window', () => {
    // 2026-11-30 17:02 UTC = 2026-12-01 00:02 WIB
    const now = new Date('2026-11-30T17:02:00Z');
    const res = validateCompletionDate('2026-11-28', now, 'Asia/Jakarta');

    expect(res.valid).toBe(false);
    expect(res.reason).toContain('sudah lewat');
  });

  it('rejects future dates strictly', () => {
    // 2026-11-30 13:00 UTC = 2026-11-30 20:00 WIB
    const now = new Date('2026-11-30T13:00:00Z');
    const res = validateCompletionDate('2026-12-01', now, 'Asia/Jakarta');

    expect(res.valid).toBe(false);
    expect(res.reason).toContain('masa depan');
  });

  it('rejects malformed date strings', () => {
    const now = new Date('2026-11-30T13:00:00Z');
    const res = validateCompletionDate('30-11-2026', now, 'Asia/Jakarta');

    expect(res.valid).toBe(false);
    expect(res.reason).toContain('Format tanggal');
  });

  it('respects user timezone differences (e.g. Asia/Makassar WITA vs Asia/Jakarta WIB)', () => {
    // 2026-11-30 16:30 UTC = 2026-11-30 23:30 WIB, but already 2026-12-01 00:30 WITA
    const now = new Date('2026-11-30T16:30:00Z');
    const wibRes = validateCompletionDate('2026-11-30', now, 'Asia/Jakarta');
    const witaRes = validateCompletionDate('2026-12-01', now, 'Asia/Makassar');

    expect(wibRes.valid).toBe(true);
    expect(witaRes.valid).toBe(true);
  });
});

describe('didScheduleExpand', () => {
  it('returns true when expanding SELECTED_DAYS to DAILY or adding new weekdays', () => {
    expect(didScheduleExpand('SELECTED_DAYS', [1, 3, 5], 'DAILY', [])).toBe(true);
    expect(didScheduleExpand('SELECTED_DAYS', [1, 3], 'SELECTED_DAYS', [1, 3, 5])).toBe(true);
  });

  it('returns false when narrowing DAILY to SELECTED_DAYS or keeping same days', () => {
    expect(didScheduleExpand('DAILY', [], 'SELECTED_DAYS', [1, 3, 5])).toBe(false);
    expect(didScheduleExpand('SELECTED_DAYS', [1, 3, 5], 'SELECTED_DAYS', [1, 3])).toBe(false);
  });
});
