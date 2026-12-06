import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { buildQuotaView } from '../quota-view';
import { hideBar, isBarHidden, quotaBarCopy, quotaFormHint, readBarHiddenUntil, QUOTA_BAR_STORAGE_KEY } from '../quota-bar';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const memory = (initial: Record<string, string> = {}) => {
  const data = { ...initial };
  return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
};
const NOW = Date.parse('2026-11-26T10:00:00.000Z');
const DAY = 24 * 60 * 60_000;

describe('quota status bar „Ausblenden“', () => {
  it('hides for exactly 24 hours and stores the moment it comes back', () => {
    const store = memory();
    const until = hideBar(store, NOW);
    expect(until).toBe(NOW + DAY);
    expect(store.data[QUOTA_BAR_STORAGE_KEY]).toBe(String(NOW + DAY));
    expect(isBarHidden(readBarHiddenUntil(store), NOW + DAY - 1)).toBe(true);
    expect(isBarHidden(readBarHiddenUntil(store), NOW + DAY)).toBe(false);
  });

  it('is not hidden without a stored value, with garbage or without storage', () => {
    expect(readBarHiddenUntil(memory())).toBe(0);
    expect(readBarHiddenUntil(memory({ [QUOTA_BAR_STORAGE_KEY]: 'soon' }))).toBe(0);
    expect(readBarHiddenUntil(null)).toBe(0);
    expect(isBarHidden(0, NOW)).toBe(false);
  });

  it('survives a storage that throws', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    expect(readBarHiddenUntil(broken)).toBe(0);
    expect(hideBar(broken, NOW)).toBe(NOW + DAY);
  });
});

describe('quotaFormHint', () => {
  const bucket = (used: number, limit: number | null = 100) => buildQuotaView(
    { fetched_at: '2026-11-26T10:00:00.000Z', buckets: [{ bucket: limit === null ? 'VEHICLE_PARTS' : 'CONSUMER_GOODS', newAds: used, liveAds: null }] },
    limit === null ? null : catalog,
  )!.buckets[0];

  it('says nothing below 90 % and for a bucket without a limit', () => {
    expect(quotaFormHint(bucket(89))).toBeNull();
    expect(quotaFormHint(bucket(500, null))).toBeNull();
    expect(quotaFormHint(null)).toBeNull();
  });

  it('hints from 90 % on without blocking', () => {
    expect(quotaFormHint(bucket(90))).toEqual({ text: 'Noch 10 kostenlose Anzeigen in Waren', blocked: false });
    expect(quotaFormHint(bucket(99))).toEqual({ text: 'Noch 1 kostenlose Anzeige in Waren', blocked: false });
  });

  it('blocks at 100 % and names the price', () => {
    expect(quotaFormHint(bucket(100))).toEqual({ text: 'Limit erreicht – Veröffentlichen kostet 1,99 €, der Bot zahlt nicht', blocked: true });
  });
});

describe('quotaBarCopy', () => {
  const bucket = (used: number) => buildQuotaView({ fetched_at: '2026-11-26T10:00:00.000Z', buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] }, catalog)!.limited;

  it('has no bar below 90 %, a dismissible warning from 90 %, an undismissible stop at 100 %', () => {
    expect(quotaBarCopy(bucket(89))).toBeNull();
    expect(quotaBarCopy(bucket(90))).toMatchObject({ tone: 'warning', dismissible: true, strong: 'Noch 10 kostenlose Anzeigen' });
    expect(quotaBarCopy(bucket(100))).toMatchObject({ tone: 'danger', dismissible: false });
    expect(quotaBarCopy(null)).toBeNull();
  });
});
