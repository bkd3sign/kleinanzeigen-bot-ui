import { describe, it, expect } from 'vitest';
import {
  formatDay, formatDateTime, formatDayMonth, formatDayMonthYear, formatDayMonthTime, formatDayMonthLongTime,
  formatWeekdayDayMonth, formatWeekdayLongDayMonth, formatWeekdayDayMonthTime, formatWeekdayShort, formatTimeDe,
  weekdayIndex,
} from '../format-date';
import { formatDurationShort, formatEuroExact, formatEuro2, formatPercent1, formatRating, formatEuroCents } from '../format-number';
import { jobStatusVariant } from '../bot/job-status-variant';

// Local-time constructor: Thursday 3 Dec 2026, 14:05:09 in whatever TZ runs (Europe/Berlin in production).
const d = new Date(2026, 11, 3, 14, 5, 9);
const iso = d.toISOString();

describe('de-DE date helpers', () => {
  it('produce the expected German strings', () => {
    expect(formatDay(d)).toBe('3.12.2026');
    expect(formatDateTime(d)).toBe('3.12.2026, 14:05:09');
    expect(formatDayMonth(d)).toBe('03.12.');
    expect(formatDayMonthYear(d)).toBe('03.12.2026');
    expect(formatDayMonthTime(d)).toBe('03.12., 14:05');
    expect(formatDayMonthLongTime(d)).toMatch(/^3\. Dezember\b.*14:05$/);
    expect(formatWeekdayDayMonth(d)).toBe('Do., 03.12.');
    expect(formatWeekdayLongDayMonth(d)).toBe('Donnerstag, 03.12.');
    expect(formatWeekdayDayMonthTime(d)).toBe('Do., 03.12., 14:05');
    expect(formatWeekdayShort(d)).toBe('Do');
    expect(formatTimeDe(d)).toBe('14:05');
  });

  it('equal the inline toLocale*String calls they replace', () => {
    expect(formatDay(d)).toBe(d.toLocaleDateString('de-DE'));
    expect(formatDateTime(d)).toBe(d.toLocaleString('de-DE'));
    expect(formatDayMonth(d)).toBe(d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }));
    expect(formatDayMonthYear(d)).toBe(d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }));
    expect(formatDayMonthTime(d)).toBe(d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
    expect(formatWeekdayDayMonth(d)).toBe(d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }));
    expect(formatWeekdayLongDayMonth(d)).toBe(d.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' }));
    expect(formatWeekdayShort(d)).toBe(d.toLocaleDateString('de-DE', { weekday: 'short' }));
    expect(formatTimeDe(d)).toBe(d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }));
  });

  it('accept ISO strings and epoch ms like new Date()', () => {
    expect(formatDay(iso)).toBe(formatDay(d));
    expect(formatDayMonthTime(d.getTime())).toBe(formatDayMonthTime(d));
  });

  it('return "Invalid Date" instead of throwing, like toLocale*String', () => {
    expect(formatDay('nope')).toBe('Invalid Date');
    expect(formatDayMonthLongTime('nope')).toBe('Invalid Date');
    expect(formatDayMonthTime('nope')).toBe(new Date('nope').toLocaleString('de-DE', { day: '2-digit' }));
  });
});

describe('number helpers', () => {
  it('formatEuroExact keeps decimals and thousands separator', () => {
    expect(formatEuroExact(1234)).toBe('1.234 €');
    expect(formatEuroExact(12.5)).toBe('12,5 €');
  });
  it('formatEuro2 always shows two decimals', () => {
    expect(formatEuro2(4.9)).toBe('4,90 €');
    expect(formatEuro2(1234)).toBe('1.234,00 €');
  });
  it('formatPercent1 shows at most one decimal', () => {
    expect(formatPercent1(87.54)).toBe('87,5 %');
    expect(formatPercent1(100)).toBe('100 %');
  });
  it('formatRating always shows exactly one decimal', () => {
    expect(formatRating(4.9)).toBe('4,9');
    expect(formatRating(5)).toBe('5,0');
    expect(formatRating(0)).toBe('0,0');
  });
  it('formatEuroCents uses a decimal point and drops zero cents', () => {
    expect(formatEuroCents(1200)).toBe('12 €');
    expect(formatEuroCents(1250)).toBe('12.50 €');
    expect(formatEuroCents(5)).toBe('0.05 €');
  });
});

describe('jobStatusVariant', () => {
  it('maps every status', () => {
    expect(jobStatusVariant('completed')).toBe('success');
    expect(jobStatusVariant('failed')).toBe('danger');
    expect(jobStatusVariant('running')).toBe('running');
    for (const s of ['completed_with_errors', 'mfa_required', 'login_required', 'waiting_for_user', 'queued'] as const) {
      expect(jobStatusVariant(s)).toBe('warning');
    }
    expect(jobStatusVariant('skipped')).toBe('muted');
  });
});

describe('formatDurationShort', () => {
  it('uses one decimal under 10 s, whole seconds under 90 s, then minutes', () => {
    expect(formatDurationShort(1234)).toBe('1,2 s');
    expect(formatDurationShort(45_000)).toBe('45 s');
    expect(formatDurationShort(180_000)).toBe('3 Min');
  });
});

describe('weekdayIndex', () => {
  it('counts Monday as 0 and Sunday as 6', () => {
    expect(weekdayIndex('2026-12-07')).toBe(0);
    expect(weekdayIndex('2026-12-13')).toBe(6);
  });
});
