import { describe, it, expect } from 'vitest';
import type { AdListItem } from '@/types/ad';
import { runTargets } from '../run-targets';

const NOW = new Date('2026-11-25T12:00:00Z');
const opts = { now: NOW };
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000).toISOString();
const ad = (id: number | null, extra: Partial<AdListItem> = {}): AdListItem => ({
  id: id ?? undefined, title: `A${id}`, file: `a${id}.yaml`, active: true, is_archived: false, is_changed: false,
  republication_interval: 7, updated_on: '2026-11-01T00:00:00Z', ...extra,
} as AdListItem);
const ids = (list: AdListItem[]) => list.map((a) => a.id ?? null);

describe('runTargets', () => {
  const all = [
    ad(1),                                                  // due
    ad(2, { updated_on: '2026-11-24T00:00:00Z' }),          // not due
    ad(3, { is_changed: true, updated_on: '2026-11-24T00:00:00Z' }),
    ad(4, { active: false }),
    ad(null),                                               // never published
    ad(6, { is_archived: true }),
  ];

  it('IDs as given; inactive and archived ads are skipped by the bot, also by ID', () => {
    expect(ids(runTargets('publish', '2,4', all, opts))).toEqual([2]);
    expect(ids(runTargets('update', '4', all, opts))).toEqual([]);
    expect(ids(runTargets('update', '2', all, opts))).toEqual([2]);
  });

  it('changed = published ads with changed content', () => {
    expect(ids(runTargets('publish', 'changed', all, opts))).toEqual([3]);
  });

  it('due = past the republication date, plus never published', () => {
    expect(ids(runTargets('publish', 'due', all, opts))).toEqual([1, null]);
  });

  it('a downloaded ad without interval uses the config default, then 7 days', () => {
    const downloaded = ad(10, { republication_interval: undefined, created_on: daysAgo(55), updated_on: undefined });
    expect(ids(runTargets('publish', 'due', [downloaded], opts))).toEqual([10]);
    const recent = ad(11, { republication_interval: undefined, created_on: daysAgo(3), updated_on: undefined });
    expect(ids(runTargets('publish', 'due', [recent], opts))).toEqual([]);
    expect(ids(runTargets('publish', 'due', [recent], { ...opts, defaultInterval: 2 }))).toEqual([11]);
  });

  it('an ad with an id and no dates is due', () => {
    expect(ids(runTargets('publish', 'due', [ad(12, { updated_on: undefined, created_on: undefined })], opts))).toEqual([12]);
  });

  it('new = never published; all = every active ad', () => {
    expect(ids(runTargets('publish', 'new', all, opts))).toEqual([null]);
    expect(ids(runTargets('publish', 'all', all, opts))).toEqual([1, 2, 3, null]);
  });

  it('update only touches published ads', () => {
    expect(ids(runTargets('update', 'all', all, opts))).toEqual([1, 2, 3]);
    expect(ids(runTargets('update', 'new', all, opts))).toEqual([]);
  });

  it('combined values add up: keywords only or IDs only', () => {
    expect(ids(runTargets('publish', 'changed,due', all, opts))).toEqual([1, 3, null]);
    expect(ids(runTargets('publish', '2, 3', all, opts))).toEqual([2, 3]);
  });

  it('a mixed keyword + ID selector is refused by the bot, so nothing is checked', () => {
    expect(ids(runTargets('publish', 'new, 2', all, opts))).toEqual([]);
  });
});
