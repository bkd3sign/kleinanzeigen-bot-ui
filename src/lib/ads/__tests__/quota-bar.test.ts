import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { buildQuotaView } from '../quota-view';
import { barHiddenUntil, barSettingKey, hiddenUntilFrom, isBarHidden, quotaBarCopy, quotaFormHint } from '../quota-bar';
import type { PublishQueueState } from '@/types/publish-queue';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const NOW = Date.parse('2026-11-26T10:00:00.000Z');
const DAY = 24 * 60 * 60_000;

describe('quota status bar „Ausblenden“', () => {
  it('hides for exactly 24 hours', () => {
    const until = hiddenUntilFrom(NOW);
    expect(until).toBe(NOW + DAY);
    expect(isBarHidden(barHiddenUntil(until), NOW + DAY - 1)).toBe(true);
    expect(isBarHidden(barHiddenUntil(until), NOW + DAY)).toBe(false);
  });

  it('keeps the warning and the stop apart', () => {
    expect(barSettingKey('warn')).toBe('quotaBar.hiddenUntil');
    expect(barSettingKey('stop')).toBe('quotaBar.stopHiddenUntil');
  });

  it('is not hidden without a stored value or with garbage', () => {
    expect(barHiddenUntil(null)).toBe(0);
    expect(barHiddenUntil(undefined)).toBe(0);
    expect(barHiddenUntil('soon')).toBe(0);
    expect(barHiddenUntil(Number.NaN)).toBe(0);
    expect(isBarHidden(0, NOW)).toBe(false);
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
    expect(quotaBarCopy(bucket(90))).toMatchObject({ tone: 'info', dismissible: true, strong: 'Noch 10 kostenlose Anzeigen' });
    expect(quotaBarCopy(bucket(100))).toMatchObject({ tone: 'danger', dismissible: false });
    expect(quotaBarCopy(null)).toBeNull();
  });
  const queueOf = (over: Partial<PublishQueueState> = {}): PublishQueueState => ({
    enabled: true, waiting: 2, entries: [],
    stop: { reason: 'quota', since: '2026-11-26T09:00:00.000Z', used: 100, limit: 100 },
    quota: { used: 100, limit: 100, free: 0, checked_at: null, resume_at_percent: 80 },
    ...over,
  });

  it.each([
    [false, null, false],
    [true, null, true],
    [true, queueOf(), false],
    [false, queueOf(), false],
  ])('stop stage with protection %s and queue stop %j: dismissible %s', (protection, queue, dismissible) => {
    expect(quotaBarCopy(bucket(100), protection, queue)?.dismissible).toBe(dismissible);
  });

  it('the warning stays dismissible without a queue stop', () => {
    expect(quotaBarCopy(bucket(95), true)?.dismissible).toBe(true);
  });

  it.each([[95], [85], [null]])('a queue quota stop gives the red stop with the resume rule whatever the bucket shows (%s)', (used) => {
    const copy = quotaBarCopy(used === null ? null : bucket(used), true, queueOf());
    expect(copy).toMatchObject({ tone: 'danger', dismissible: false });
    expect(copy?.rest).toContain('Geht weiter ab 80 von 100');
  });

  it('the text says „weiter sobald frei“ at a 100 % resume share', () => {
    expect(quotaBarCopy(bucket(100), true, queueOf({ quota: { used: 100, limit: 100, free: 0, checked_at: null, resume_at_percent: 100 } }))?.rest).toContain('Geht weiter, sobald ein Platz frei ist');
  });
});
