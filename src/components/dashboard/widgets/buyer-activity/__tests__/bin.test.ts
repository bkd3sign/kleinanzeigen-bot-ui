import { describe, it, expect } from 'vitest';

// bin() is pure: weekday/slot assignment runs in the app time zone (Europe/Berlin).
import { localToIso } from '@/lib/format-date';
import { bin } from '../BuyerActivity';

/** ISO instant of a Berlin wall-clock time. */
const at = (y: number, m: number, d: number, h: number, min = 0) =>
  localToIso(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`);

const slot = (binned: ReturnType<typeof bin>, weekday: number, s: number) =>
  binned.counts[weekday][s];

describe('bin()', () => {
  it('counts each conversation into the weekday and three-hour slot of its time in the app time zone', () => {
    // 2026-12-07 is a Monday; 19:30 falls into the 18–21 slot.
    const binned = bin([at(2026, 12, 7, 19, 30), at(2026, 12, 7, 9, 0)]);
    expect(slot(binned, 0, 6)).toBe(1); // Monday 18–21
    expect(slot(binned, 0, 3)).toBe(1); // Monday 9–12
    expect(binned.counts.flat().reduce((sum, count) => sum + count, 0)).toBe(2);
  });

  it('skips unparseable entries instead of throwing', () => {
    const binned = bin(['not a date', '']);
    expect(binned.counts.flat().reduce((sum, count) => sum + count, 0)).toBe(0);
    expect(binned.levels.flat().every((level) => level === 0)).toBe(true);
    expect(binned.peaks).toEqual([]);
  });

  it('maps 23:59 into the last slot reaching to 24', () => {
    // 2026-12-13 is a Sunday.
    const binned = bin([at(2026, 12, 13, 23, 59)]);
    expect(slot(binned, 6, 7)).toBe(1);
  });

  it('rolls a message after midnight into its own weekday in the app time zone', () => {
    // 2026-12-08 is a Tuesday; 00:10 belongs to the 0–3 slot.
    const binned = bin([at(2026, 12, 8, 0, 10)]);
    expect(slot(binned, 1, 0)).toBe(1);
  });

  it('shades the busiest cell with the top level and an empty grid stays level 0', () => {
    const binned = bin([at(2026, 12, 7, 19), at(2026, 12, 7, 19), at(2026, 12, 7, 19), at(2026, 12, 7, 9)]);
    expect(binned.levels[0][6]).toBe(5); // three conversations against one: the peak
    expect(binned.levels[0][3]).toBe(1); // the less busy slot keeps the lowest shade
    expect(binned.levels[1].every((level) => level === 0)).toBe(true); // Tuesday untouched

    const empty = bin([]);
    expect(empty.levels.flat().every((level) => level === 0)).toBe(true);
  });

  it('keeps one shade for a grid where every filled cell carries the same count', () => {
    const binned = bin([at(2026, 12, 7, 9), at(2026, 12, 8, 9)]);
    expect(binned.levels[0][3]).toBe(3);
    expect(binned.levels[1][3]).toBe(3);
  });

  it('names the busiest slot range and its weekdays in the peaks', () => {
    // Mo and Di carry two conversations each in 18–21 — the shared maximum.
    const binned = bin([at(2026, 12, 7, 19), at(2026, 12, 7, 20), at(2026, 12, 8, 19, 30), at(2026, 12, 8, 20, 30), at(2026, 12, 8, 9)]);
    expect(binned.peaks).toEqual(['Mo, Di 18–21 Uhr']);
  });

  it('orders peak slots by how many days share them', () => {
    // Both peak slots carry the same maximum; 9–12 is shared by two days, 18–21 by one.
    const binned = bin([
      at(2026, 12, 9, 9), at(2026, 12, 9, 10),
      at(2026, 12, 10, 9), at(2026, 12, 10, 10),
      at(2026, 12, 10, 19), at(2026, 12, 10, 20),
    ]);
    expect(binned.peaks).toEqual(['Mi, Do 9–12 Uhr', 'Do 18–21 Uhr']);
  });
});
