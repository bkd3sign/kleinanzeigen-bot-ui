import { describe, it, expect, vi } from 'vitest';
import { chipsIfTitleUnchanged, noCategoryToast, sameTitle, suggestCategory, suggestKaChips } from '../category-suggest';

const ka = { ka_suggestions: [{ id: '161/175/kopfhoerer', level: null, label: 'Elektronik → Audio → Kopfhörer' }], ka_status: 'ok' };
const chips = { status: 'ok', suggestions: ka.ka_suggestions };
const found = {
  category: '161/175/kopfhoerer',
  special_attributes: { art_s: 'in_ear' },
  category_source: 'ai',
  reached_prefix: '161/175/kopfhoerer',
  ai_error: null,
  missing_required: ['groesse_s'],
  ...ka,
};
const none = { category: null, special_attributes: {}, category_source: null, reached_prefix: null, ai_error: null, ...ka };

describe('suggestCategory', () => {
  it('returns the suggestion when the form is still empty', async () => {
    const post = vi.fn(async () => found);
    const r = await suggestCategory('Bluetooth Kopfhörer', 'kabellos', () => true, post);
    expect(r).toEqual({ kind: 'applied', category: found.category, attrs: found.special_attributes, missingRequired: ['groesse_s'], source: 'ai', notice: null, ka: chips });
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', { title: 'Bluetooth Kopfhörer', description: 'kabellos' });
  });

  it('sends the ad photos as data URLs', async () => {
    const post = vi.fn(async () => found);
    await suggestCategory('Rad', '', () => true, post, ['data:image/jpeg;base64,AA']);
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', {
      title: 'Rad', description: '', images: ['data:image/jpeg;base64,AA'],
    });
  });

  it('stays text-only for an ad without photos', async () => {
    const post = vi.fn(async () => found);
    await suggestCategory('Rad', '', () => true, post, []);
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', { title: 'Rad', description: '' });
  });


  it('result carries its source', async () => {
    const r = await suggestCategory('x', '', () => true, async () => ({ ...found, category_source: 'ai' }));
    expect(r).toMatchObject({ kind: 'applied', source: 'ai' });
  });

  // The AI may think for a minute: a late answer must never overwrite what the user picked meanwhile.
  it('discards a late answer once the user picked a category or attributes', async () => {
    let userPicked = false;
    const post = vi.fn(async () => { userPicked = true; return found; });
    expect(await suggestCategory('Bluetooth Kopfhörer', '', () => !userPicked, post)).toEqual({ kind: 'discarded', ka: chips });
  });

  it('reports "none" for an empty answer or a failed request, so the form can say so', async () => {
    expect(await suggestCategory('x', '', () => true, async () => none))
      .toEqual({ kind: 'none', reachedPrefix: null, aiError: null, ka: chips });
    expect(await suggestCategory('x', '', () => true, async () => { throw new Error('401'); }))
      .toEqual({
        kind: 'none',
        reachedPrefix: null,
        aiError: null,
        ka: { status: 'not-asked', suggestions: [] },
      });
  });

  it('failed walk returns the reached prefix and names an AI problem', async () => {
    const stuck = { ...none, reached_prefix: '161/173', ai_error: 'limit' };
    expect(await suggestCategory('x', '', () => true, async () => stuck)).toEqual({
      kind: 'none',
      reachedPrefix: '161/173',
      aiError: 'limit',
      ka: chips,
    });
  });
});

describe('noCategoryToast', () => {
  const answer = (over: object) => suggestCategory('x', '', () => true, async () => ({ ...none, ...over }));
  const grey = [{ id: null, level: null, label: 'Unbekannt' }];

  it('is shown without usable Kleinanzeigen chips: the AI problem or the generic hint', async () => {
    expect(noCategoryToast(await answer({ ka_suggestions: [], ka_status: 'no-session' }))).toBe('Kategorie nicht erkannt – bitte wählen');
    expect(noCategoryToast(await answer({ ka_suggestions: grey }))).toBe('Kategorie nicht erkannt – bitte wählen');
    expect(noCategoryToast(await answer({ ka_suggestions: [], ai_error: 'server' }))).toBe('KI nicht erreichbar');
  });

  it('is not shown next to usable chips', async () => {
    expect(noCategoryToast(await answer({}))).toBeNull();
    expect(noCategoryToast(await answer({ ai_error: 'server' }))).toBeNull();
    expect(noCategoryToast(await answer({ ai_error: 'rate' }))).toBeNull();
  });

  it('still names a failure the user has to fix, also next to chips', async () => {
    expect(noCategoryToast(await answer({ ai_error: 'auth' }))).toBe('KI-Schlüssel ungültig – in den Einstellungen prüfen');
    expect(noCategoryToast(await answer({ ai_error: 'limit' }))).toBe('KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen');
    expect(noCategoryToast(await answer({ ai_error: 'model-unavailable' }))).toContain('Modell beim Anbieter nicht freigegeben');
  });

  it('is null for results that are not a failure', async () => {
    expect(noCategoryToast(await suggestCategory('x', '', () => true, async () => found))).toBeNull();
  });
});

describe('suggestKaChips', () => {
  it('asks for Kleinanzeigen only: no AI, nothing applied', async () => {
    const post = vi.fn(async () => ({ ...none }));
    expect(await suggestKaChips('Rad', post)).toEqual(chips);
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', { title: 'Rad', ka_only: true });
  });

  it('a failed request (e.g. over the call limit) gives null so the last chips stay', async () => {
    expect(await suggestKaChips('Rad', async () => { throw new Error('429'); })).toBeNull();
  });
});

describe('chipsIfTitleUnchanged', () => {
  const asked = { status: 'ok' as const, suggestions: [{ id: '161/173/apple', level: null, label: 'Apple' }] };

  it('a late answer for an old title never brings its chips back', () => {
    expect(chipsIfTitleUnchanged(asked, 'iPhone', 'iPhone')).toBe(asked);
    expect(chipsIfTitleUnchanged(asked, 'iPhone', 'Samsung')).toBeNull();
  });

  it('titles differing only in surrounding spaces are the same title', () => {
    expect(chipsIfTitleUnchanged(asked, 'iPhone', 'iPhone ')).toBe(asked);
    expect(chipsIfTitleUnchanged(asked, 'iPhone ', ' iPhone')).toBe(asked);
    expect(chipsIfTitleUnchanged(asked, 'iPhone', undefined)).toBeNull();
  });
});

describe('sameTitle', () => {
  it('ignores leading and trailing spaces, nothing else', () => {
    expect(sameTitle('Fahrrad', 'Fahrrad')).toBe(true);
    expect(sameTitle('Fahrrad ', 'Fahrrad')).toBe(true);
    expect(sameTitle(' Fahrrad  ', 'Fahrrad')).toBe(true);
    expect(sameTitle('Fahrrad rot', 'Fahrrad  rot')).toBe(false);
    expect(sameTitle('Fahrrad', 'fahrrad')).toBe(false);
  });

  it('null and undefined are never the same title, not even as an empty string', () => {
    expect(sameTitle(null, 'Fahrrad')).toBe(false);
    expect(sameTitle('Fahrrad', undefined)).toBe(false);
    expect(sameTitle(null, '')).toBe(false);
    expect(sameTitle('', '  ')).toBe(true);
  });
});
