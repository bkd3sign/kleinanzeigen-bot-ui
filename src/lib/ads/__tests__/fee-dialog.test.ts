import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import type { AdListItem } from '@/types/ad';
import { confirmExtendFees } from '../confirmations';
import { formatKaDate } from '../status';
import type { StatsResponse } from '@/types/stats';
import { feeCopyOf, feeRowsOf, withoutPaid, answerFeeDialog, askFeeDialog, currentFeeDialog, type FeeDialogPlan } from '../fee-dialog';
import type { FeeNotice } from '../fee-rules';

vi.mock('@/components/ui', () => ({ showConfirm: vi.fn() }));

const notice = (over: Partial<FeeNotice> = {}): FeeNotice => ({ reason: 'price', price: '9,99 €', text: 'kostet', source: 'help', approximate: false, ...over });

describe('feeRowsOf', () => {
  const targets = [{ file: 'a', title: 'A' }, { file: 'b', title: '  ' }, { file: 'c', title: 'C' }];
  it('keeps the paid targets in order, names untitled ads, skips quota-full', () => {
    const rows = feeRowsOf(targets, { c: notice({ price: null }), b: notice(), a: notice({ reason: 'quota-full' }) });
    expect(rows).toEqual([
      { file: 'b', title: '(Ohne Titel)', price: '9,99 €', text: 'kostet' },
      { file: 'c', title: 'C', price: null, text: 'kostet' },
    ]);
  });
  it('is empty without notices', () => expect(feeRowsOf(targets, {})).toEqual([]));
});

describe('withoutPaid', () => {
  it('drops the paid files and keeps the order', () => expect(withoutPaid([{ file: 'a' }, { file: 'b' }, { file: 'c' }], ['b'])).toEqual(['a', 'c']));
  it('is null when nothing remains', () => expect(withoutPaid([{ file: 'a' }], ['a'])).toBeNull());
});

describe('feeCopyOf', () => {
  const row = (file: string) => ({ file, title: `Anzeige ${file}`, price: '19,99 €', text: 't' });
  const plan = (kind: FeeDialogPlan['kind'], n: number): FeeDialogPlan => ({ kind, rows: Array.from({ length: n }, (_, i) => row(String(i))), partialFiles: null, offerDraft: false });

  it('names the count in the publish title', () => {
    expect(feeCopyOf(plan('publish', 1)).title).toBe('Diese Anzeige kostet Geld');
    expect(feeCopyOf(plan('publish', 3)).title).toBe('3 Anzeigen kosten Geld');
    expect(feeCopyOf(plan('publish', 2)).message).toContain('der Bot kann nicht bezahlen');
    expect(feeCopyOf({ ...plan('publish', 2), partialFiles: ['a', 'b', 'c'] }).partialLabel).toBe('3 kostenlose veröffentlichen');
  });
  it('names price and title of a single extend and hides the list', () => {
    const c = feeCopyOf(plan('extend', 1));
    expect(c.title).toBe('„extend“ ausführen?');
    expect(c.message).toBe('Verlängern kostet bei Kleinanzeigen 19,99 € für „Anzeige 0“ (wie das Einstellen). Der Bot kann nicht bezahlen – die Anzeige würde nicht verlängert.');
    expect(c.showRows).toBe(false);
    expect(feeCopyOf({ ...plan('extend', 1), partialFiles: ['7', '8'] }).partialLabel).toBe('2 andere verlängern');
  });
  it('lists several extend ads', () => expect(feeCopyOf(plan('extend', 2)).showRows).toBe(true));
  it('names the other draft when the form\'s own ad is free', () => {
    const c = feeCopyOf({ ...plan('publish', 1), otherDraft: true, partialFiles: ['a', 'b'] });
    expect(c.title).toBe('Ein weiterer Entwurf kostet Geld');
    expect(c.message).toContain('Diese Anzeige ist kostenlos');
    expect(c.message).not.toContain('für diese Anzeige eine Gebühr');
    expect(c.partialLabel).toBe('2 kostenlose veröffentlichen');
    expect(c.showRows).toBe(true);
    expect(feeCopyOf({ ...plan('publish', 3), otherDraft: true }).title).toBe('3 weitere Entwürfe kosten Geld');
  });
});

describe('the dialog queue', () => {
  it('shows requests one after the other and resolves each with its answer', async () => {
    const p: FeeDialogPlan = { kind: 'publish', rows: [], partialFiles: null, offerDraft: false };
    const first = askFeeDialog(p);
    const second = askFeeDialog({ ...p, kind: 'extend' });
    expect(currentFeeDialog()?.plan.kind).toBe('publish');
    answerFeeDialog('all');
    expect(await first).toBe('all');
    expect(currentFeeDialog()?.plan.kind).toBe('extend');
    answerFeeDialog('cancel');
    expect(await second).toBe('cancel');
    expect(currentFeeDialog()).toBeNull();
  });
});

describe('confirmExtendFees', () => {
  const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
  const GARAGE = '195/197/mieten';
  const ad = (id: number, category: string) => ({ id, file: `ads/${id}.yaml`, title: `Ad ${id}`, category, active: true }) as unknown as AdListItem;
  const garage = ad(1, GARAGE);
  const goods = ad(2, '161/173');
  const kaDate = (daysFromNow: number) => {
    const d = new Date();
    d.setDate(d.getDate() + daysFromNow);
    return formatKaDate(d);
  };
  // The sync's end dates: ad id → days from now.
  const statsOf = (ends: Record<number, number>): StatsResponse => ({
    last_updated: new Date().toISOString(), syncing: false, sync_status: 'ok',
    ads: Object.fromEntries(Object.entries(ends).map(([id, days]) => [id, { views: 0, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: kaDate(days) }])),
  });
  const make = (ads: AdListItem[], choice: 'all' | 'partial' | 'cancel', stats: StatsResponse | undefined = statsOf({ 1: 3, 2: 3 })) => ({
    loadAds: async () => ({ ads }), loadCatalog: async () => catalog, loadStats: async () => stats, ask: vi.fn(async () => choice),
  });

  it('does nothing for other commands and free ads', async () => {
    const d = make([garage], 'cancel');
    expect(await confirmExtendFees('reserve', { ads: 'all' }, d)).toEqual({ ads: 'all' });
    expect(await confirmExtendFees('extend', { ads: '2' }, make([goods], 'cancel'))).toEqual({ ads: '2' });
    expect(d.ask).not.toHaveBeenCalled();
  });
  it('asks for a garage, no partial button for a single ad', async () => {
    const d = make([garage, goods], 'all');
    expect(await confirmExtendFees('extend', { ads: '1' }, d)).toEqual({ ads: '1' });
    expect(d.ask).toHaveBeenCalledWith(expect.objectContaining({ kind: 'extend', partialFiles: null, rows: [expect.objectContaining({ price: '19,99 €' })] }));
  });
  it('„Ohne diese verlängern“ narrows to the other online ads, cancel returns null', async () => {
    expect(await confirmExtendFees('extend', { ads: 'all', verbose: true }, make([garage, goods], 'partial'))).toEqual({ ads: '2', verbose: true });
    expect(await confirmExtendFees('extend', { ads: 'all' }, make([garage, goods], 'cancel'))).toBeNull();
  });
  it('counts calendar days like the bot: end date +8 is in `all`, +9 is not', async () => {
    const inEight = make([garage, goods], 'cancel', statsOf({ 1: 8, 2: 3 }));
    expect(await confirmExtendFees('extend', { ads: 'all' }, inEight)).toBeNull();
    expect(inEight.ask).toHaveBeenCalledTimes(1);
    const inNine = make([garage, goods], 'cancel', statsOf({ 1: 9, 2: 3 }));
    expect(await confirmExtendFees('extend', { ads: 'all' }, inNine)).toEqual({ ads: 'all' });
    expect(inNine.ask).not.toHaveBeenCalled();
  });
  it('leaves a garage out of `all` when its end date is far away or unknown', async () => {
    for (const ends of [{ 1: 20, 2: 3 }, { 2: 3 }] as Record<number, number>[]) {
      const d = make([garage, goods], 'cancel', statsOf(ends));
      expect(await confirmExtendFees('extend', { ads: 'all' }, d)).toEqual({ ads: 'all' });
      expect(d.ask).not.toHaveBeenCalled();
    }
  });
  it('keeps only in-window ads in „N andere verlängern“', async () => {
    const late = ad(3, '161/173');
    const d = make([garage, goods, late], 'partial', statsOf({ 1: 3, 2: 3, 3: 30 }));
    expect(await confirmExtendFees('extend', { ads: 'all' }, d)).toEqual({ ads: '2' });
    expect(d.ask).toHaveBeenCalledWith(expect.objectContaining({ partialFiles: ['2'] }));
  });
  it('applies the bot\'s checks to explicit IDs too: an end date beyond 8 days or a state other than „active“ means no dialog', async () => {
    const far = make([garage], 'cancel', statsOf({ 1: 40 }));
    expect(await confirmExtendFees('extend', { ads: '1' }, far)).toEqual({ ads: '1' });
    expect(far.ask).not.toHaveBeenCalled();
    const reserved = statsOf({ 1: 3 });
    reserved.ads['1'].state = 'paused';
    const paused = make([garage], 'cancel', reserved);
    expect(await confirmExtendFees('extend', { ads: '1' }, paused)).toEqual({ ads: '1' });
    expect(paused.ask).not.toHaveBeenCalled();
    const unknown = { ...make([garage], 'cancel'), loadStats: async (): Promise<StatsResponse | undefined> => undefined };
    expect(await confirmExtendFees('extend', { ads: '1' }, unknown)).toEqual({ ads: '1' });
    expect(unknown.ask).not.toHaveBeenCalled();
  });
  it('asks for an inactive garage named by ID: the bot acts on explicit IDs of inactive ads too', async () => {
    const inactive = { ...ad(5, GARAGE), active: false } as AdListItem;
    const d = make([inactive, goods], 'cancel', statsOf({ 5: 3, 2: 3 }));
    expect(await confirmExtendFees('extend', { ads: '5' }, d)).toBeNull();
    expect(d.ask).toHaveBeenCalledWith(expect.objectContaining({ kind: 'extend', rows: [expect.objectContaining({ file: 'ads/5.yaml' })] }));
  });
  it('an inactive garage stays out of `all` (the bot skips it there), but a list of IDs reaches it', async () => {
    const inactive = { ...ad(5, GARAGE), active: false } as AdListItem;
    const d = make([inactive], 'cancel', statsOf({ 5: 3 }));
    expect(await confirmExtendFees('extend', { ads: 'all' }, d)).toEqual({ ads: 'all' });
    expect(d.ask).not.toHaveBeenCalled();
    expect(await confirmExtendFees('extend', { ads: '5,2' }, make([inactive, goods], 'cancel', statsOf({ 5: 3, 2: 3 })))).toBeNull();
  });
  it('lets the run through when the lookup fails', async () => {
    const d = { ...make([garage], 'cancel'), loadAds: async () => { throw new Error('offline'); } };
    expect(await confirmExtendFees('extend', { ads: 'all' }, d)).toEqual({ ads: 'all' });
  });
});
