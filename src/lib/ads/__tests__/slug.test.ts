import { describe, it, expect } from 'vitest';
import { adSlug } from '../slug';

describe('adSlug', () => {
  it('lower-cases and joins words with underscores', () => {
    expect(adSlug('Kinderfahrrad 20 Zoll')).toBe('kinderfahrrad_20_zoll');
  });

  it('spells out German umlauts instead of dropping them', () => {
    expect(adSlug('Ölgemälde groß')).toBe('oelgemaelde_gross');
    expect(adSlug('Übergangsjacke')).toBe('uebergangsjacke');
  });

  it('strips other accents', () => {
    expect(adSlug('Café Crème')).toBe('cafe_creme');
  });

  it('removes punctuation and dashes, never leaving doubled underscores', () => {
    expect(adSlug('Sofa – 3-Sitzer (neu!)')).toBe('sofa_3_sitzer_neu');
  });

  it('falls back to a fixed word for titles without Latin letters or digits', () => {
    expect(adSlug('Детский велосипед')).toBe('anzeige');
    expect(adSlug('!!! ???')).toBe('anzeige');
  });

  it('caps the length at 60 characters', () => {
    expect(adSlug('a'.repeat(100))).toHaveLength(60);
  });
});
