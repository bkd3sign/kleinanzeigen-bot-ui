// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { AI_AD_HINTS_KEY, saveAiAdHints, takeAiAdHints } from '../ai-ad-hints';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  };
}

const chip = { id: null, level: '161/173', label: 'Elektronik → Smartphones' };
const failed = { ad: { category: null }, reached_prefix: '161/173', ka_suggestions: [chip], ka_status: 'ok' as const };

describe('ai ad hints', () => {
  it('a failed walk and the chips survive the hand-over once', () => {
    const storage = memoryStorage();
    saveAiAdHints(storage, failed, 'iPhone 13');
    expect(JSON.parse(storage.data.get(AI_AD_HINTS_KEY)!)).toEqual({
      title: 'iPhone 13', reached_prefix: '161/173', missing_required: [], price_missing: false, ka_suggestions: [chip], ka_status: 'ok',
    });
    expect(takeAiAdHints(storage, 'iPhone 13')).toEqual({
      reachedPrefix: '161/173',
      ka: { status: 'ok', suggestions: [chip] },
      missingRequired: [],
      priceMissing: false,
    });
    expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
    expect(takeAiAdHints(storage, 'iPhone 13')).toBeNull();
  });

  it('hints belong to the handed-over ad: another title or no ad data drops them, the key is gone either way', () => {
    for (const handed of ['Samsung S21', undefined]) {
      const storage = memoryStorage();
      saveAiAdHints(storage, failed, 'iPhone 13');
      expect(takeAiAdHints(storage, handed)).toBeNull();
      expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
    }
  });

  it('a found category needs no picker, the chips stay', () => {
    const storage = memoryStorage();
    saveAiAdHints(storage, { ...failed, ad: { category: '161/173/apple' } }, 't');
    expect(takeAiAdHints(storage, 't')).toEqual({ reachedPrefix: null, ka: { status: 'ok', suggestions: [chip] }, missingRequired: [], priceMissing: false });
  });

  it('grey chips are dropped in the hand-over; only grey chips leave no chips at all', () => {
    const grey = { id: null, level: null, label: 'Elektronik → Unbekannt' };
    const storage = memoryStorage();
    saveAiAdHints(storage, { ...failed, ka_suggestions: [chip, grey] }, 't');
    expect(takeAiAdHints(storage, 't')?.ka).toEqual({ status: 'ok', suggestions: [chip] });
    saveAiAdHints(storage, { ...failed, ka_suggestions: [grey] }, 't');
    expect(takeAiAdHints(storage, 't')?.ka).toBeNull();
  });

  it('nothing to say stores nothing and clears an old entry', () => {
    const storage = memoryStorage();
    storage.setItem(AI_AD_HINTS_KEY, '{"stale":true}');
    saveAiAdHints(storage, { ad: { category: 'x' }, reached_prefix: 'x', ka_suggestions: [], ka_status: 'not-asked' }, 't');
    expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
  });

  it('grey chips (neither leaf nor level) are not worth a hand-over', () => {
    const storage = memoryStorage();
    const grey = { id: null, level: null, label: 'Unbekannt' };
    saveAiAdHints(storage, { ad: { category: null }, reached_prefix: null, ka_suggestions: [grey, grey], ka_status: 'ok' }, 't');
    expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
  });

  it('no session or an expired one stores no hint (nothing is shown for a failure)', () => {
    for (const ka_status of ['no-session', 'expired', 'blocked'] as const) {
      const storage = memoryStorage();
      saveAiAdHints(storage, { ad: { category: null }, reached_prefix: null, ka_suggestions: [], ka_status }, 't');
      expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
    }
  });

  it('required fields the AI left empty are handed over with a found category, and alone are worth a hand-over', () => {
    const storage = memoryStorage();
    saveAiAdHints(storage, { ad: { category: '153/154/bademode' }, reached_prefix: null, missing_required: ['groesse_s'], ka_suggestions: [], ka_status: 'not-asked' }, 't');
    expect(takeAiAdHints(storage, 't')).toEqual({ reachedPrefix: null, ka: null, missingRequired: ['groesse_s'], priceMissing: false });
  });

  it('a missing price alone is worth a hand-over', () => {
    const storage = memoryStorage();
    saveAiAdHints(storage, { ad: { category: '153/154/bademode' }, reached_prefix: null, ka_suggestions: [], ka_status: 'not-asked' }, 't', true);
    expect(takeAiAdHints(storage, 't')).toEqual({ reachedPrefix: null, ka: null, missingRequired: [], priceMissing: true });
  });

  it('garbage is dropped and removed', () => {
    const storage = memoryStorage();
    storage.setItem(AI_AD_HINTS_KEY, '{nope');
    expect(takeAiAdHints(storage, 't')).toBeNull();
    expect(storage.data.has(AI_AD_HINTS_KEY)).toBe(false);
    storage.setItem(AI_AD_HINTS_KEY, JSON.stringify({ reached_prefix: 5, ka_suggestions: 'x' }));
    expect(takeAiAdHints(storage, 't')).toBeNull();
  });
});
