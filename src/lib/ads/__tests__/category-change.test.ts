import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { planCategoryChange } from '../category-change';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

describe('planCategoryChange', () => {
  const bademode = { art_s: 'bademode', groesse_s: 'm', color_s: 'blau', condition_s: 'new' };

  it('bademode to sneaker drops what does not fit with toast; the new art is fixed by the category', () => {
    const plan = planCategoryChange(catalog, '153/154/bademode', '153/159/sneaker_sportschuhe', bademode);
    expect(plan?.values).toEqual({ art_s: 'sneaker_sportschuhe', color_s: 'blau', condition_s: 'new' });
    expect(plan?.notice).toBe('1 Angabe passt nicht zur neuen Kategorie: Größe.');
  });

  it('undo restores category and values', () => {
    const plan = planCategoryChange(catalog, '153/154/bademode', '153/159/sneaker_sportschuhe', bademode);
    expect(plan?.undo).toEqual({ category: '153/154/bademode', values: bademode });
  });

  it('no toast when everything fits', () => {
    const plan = planCategoryChange(catalog, '210/216/bmw/3er', '210/216/bmw/5er', { marke_s: 'BMW', km_i: '120000', schaden_s: 'nein' });
    expect(plan?.values).toEqual({ marke_s: 'BMW', model_s: '5er', km_i: '120000', schaden_s: 'nein' });
    expect(plan?.notice).toBeNull();
  });

  it('3er to 5er keeps km, first registration and condition; the model is replaced without a toast', () => {
    const plan = planCategoryChange(catalog, '210/216/bmw/3er', '210/216/bmw/5er', { marke_s: 'BMW', model_s: '3er', km_i: '120000', ezm_i: '5', ez_i: '2015', schaden_s: 'nein' });
    expect(plan?.values).toEqual({ marke_s: 'BMW', model_s: '5er', km_i: '120000', ezm_i: '5', ez_i: '2015', schaden_s: 'nein' });
    expect(plan?.notice).toBeNull();
  });

  it('pinned brand of the new category overrides the old one', () => {
    const plan = planCategoryChange(catalog, '161/173/apple', '161/173/samsung_handy', { art_s: 'apple', color_s: 'schwarz' });
    expect(plan?.values).toEqual({ art_s: 'samsung_handy', color_s: 'schwarz' });
    expect(plan?.notice).toBeNull();
  });

  it('a category that fixes fields sets them even when there is nothing to carry over', () => {
    expect(planCategoryChange(catalog, '', '161/173/apple', {})?.values).toEqual({ art_s: 'apple' });
    expect(planCategoryChange(catalog, '153/154/bademode', '161/173/apple', {})?.values).toEqual({ art_s: 'apple' });
    const entlaufen = planCategoryChange(catalog, '161/173/apple', '130/283/entlaufen', { art_s: 'apple' });
    expect(entlaufen?.values).toEqual({ art_s: 'entlaufen' });
    expect(entlaufen?.undo).toEqual({ category: '161/173/apple', values: { art_s: 'apple' } });
    // one level deeper keeps what is there and adds the fixed model
    expect(planCategoryChange(catalog, '210/216/bmw', '210/216/bmw/3er', { km_i: '5' })?.values).toEqual({ km_i: '5', marke_s: 'BMW', model_s: '3er' });
  });

  it.each([
    ['no values', '153/154/bademode', '297/298', {}],
    ['no old category', '', '297/298', bademode],
    ['same category', '153/154/bademode', '153/154/bademode', bademode],
    ['unknown new category', '153/154/bademode', '999/1/none', bademode],
  ])('nothing to carry over and nothing fixed: %s', (_, prev, next, values) => {
    expect(planCategoryChange(catalog, prev, next, values)).toBeNull();
  });

  it('a category without attributes removes every value with a toast and undo', () => {
    const plan = planCategoryChange(catalog, '153/154/bademode', '297/298', bademode);
    expect(plan?.values).toEqual({});
    expect(plan?.notice).toBe('4 Angaben passen nicht zur neuen Kategorie: Art, Größe, Farbe, Zustand.');
    expect(plan?.undo).toEqual({ category: '153/154/bademode', values: bademode });
  });
});
