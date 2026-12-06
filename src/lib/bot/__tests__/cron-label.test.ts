import { describe, it, expect } from 'vitest';
import { formatCron, buildCron, parseCron, minuteChoices, type ScheduleSpec } from '../cron-label';

describe('minuteChoices', () => {
  it('offers 5-minute steps', () => {
    expect(minuteChoices(0)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  });

  // An existing schedule at :07 must keep its minute instead of jumping to a step.
  it('keeps an off-step minute of an existing schedule', () => {
    expect(minuteChoices(7)).toEqual([0, 5, 7, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  });
});

describe('buildCron', () => {
  it.each<[ScheduleSpec, string]>([
    [{ kind: 'hours', hours: 8 }, '0 */8 * * *'],
    [{ kind: 'daily', time: '06:00' }, '0 6 * * *'],
    [{ kind: 'weekly', weekday: 1, time: '12:30' }, '30 12 * * 1'],
    [{ kind: 'days', days: 5, time: '09:30' }, '30 9 */5 * *'],
    [{ kind: 'monthly', monthDays: [15, 1], time: '08:00' }, '0 8 1,15 * *'],
    [{ kind: 'custom', cron: ' 0 8 * * 1-5 ' }, '0 8 * * 1-5'],
  ])('%o → %s', (spec, cron) => {
    expect(buildCron(spec)).toBe(cron);
  });

  it.each<ScheduleSpec>([
    { kind: 'hours', hours: 0 },
    { kind: 'hours', hours: 24 },
    { kind: 'daily', time: '24:00' },
    { kind: 'daily', time: '9:3' },
    { kind: 'weekly', weekday: 7, time: '08:00' },
    { kind: 'days', days: 1, time: '08:00' },
    { kind: 'days', days: 32, time: '08:00' },
    { kind: 'days', days: 2.5, time: '08:00' },
    { kind: 'monthly', monthDays: [], time: '08:00' },
    { kind: 'monthly', monthDays: [0, 15], time: '08:00' },
    { kind: 'custom', cron: '' },
  ])('rejects invalid %o', (spec) => {
    expect(buildCron(spec)).toBeNull();
  });
});

describe('parseCron', () => {
  it.each<[string, ScheduleSpec]>([
    ['0 */6 * * *', { kind: 'hours', hours: 6 }],
    ['0 6 * * *', { kind: 'daily', time: '06:00' }],
    ['0 8 * * 1', { kind: 'weekly', weekday: 1, time: '08:00' }],
    ['30 9 */5 * *', { kind: 'days', days: 5, time: '09:30' }],
    ['0 8 1,15 * *', { kind: 'monthly', monthDays: [1, 15], time: '08:00' }],
  ])('reads %s back into its form fields', (cron, spec) => {
    expect(parseCron(cron)).toEqual(spec);
  });

  it.each(['*/15 * * * *', '15 */6 * * *', '0 8 * * 1-5', '0 0,8,16 * * *', '0 8 1 6 *'])('keeps %s as custom', (cron) => {
    expect(parseCron(cron)).toEqual({ kind: 'custom', cron });
  });

  it('round-trips every non-custom spec', () => {
    for (const cron of ['0 */12 * * *', '15 18 * * *', '0 8 * * 0', '0 8 */3 * *', '45 7 1,10,20 * *']) {
      expect(buildCron(parseCron(cron))).toBe(cron);
    }
  });
});

describe('formatCron', () => {
  it('labels hour steps', () => {
    expect(formatCron('0 */8 * * *')).toBe('Alle 8 Stunden');
  });

  it('labels daily times', () => {
    expect(formatCron('0 6 * * *')).toBe('Täglich 6:00');
  });

  it('labels day-of-month steps instead of calling them daily', () => {
    expect(formatCron('0 9 */2 * *')).toBe('Alle 2 Tage 9:00');
  });

  it('labels day-of-month lists', () => {
    expect(formatCron('0 8 1,4 * *')).toBe('Am 1. und 4. 8:00');
  });

  it('labels hour lists as separate times', () => {
    expect(formatCron('0 0,8,16 * * *')).toBe('Täglich 0:00, 8:00, 16:00');
  });

  it('labels weekdays', () => {
    expect(formatCron('30 9 * * 2')).toBe('Dienstags 9:30');
  });

  it('falls back to the raw expression for shapes it cannot describe', () => {
    expect(formatCron('*/5 * * 1 *')).toBe('*/5 * * 1 *');
  });
});
