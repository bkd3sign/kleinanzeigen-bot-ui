import { describe, it, expect } from 'vitest';
import { normalizeDownloadedAd } from '../hooks';
import { computeContentHash } from '@/lib/ads/content-hash';

describe('normalizeDownloadedAd completes the category path', () => {
  it('appends the picker value and recomputes the content hash', () => {
    const ad: Record<string, unknown> = { title: 'Uhr', category: '161/405', special_attributes: { typ_s: 'smartwatches' }, content_hash: 'stale' };
    expect(normalizeDownloadedAd(ad)).toBe(true);
    expect(ad.category).toBe('161/405/smartwatches');
    expect(ad.content_hash).toBe(computeContentHash(ad));
    expect(ad.content_hash).not.toBe('stale');
  });

  it('reports no change for an already complete path', () => {
    const ad: Record<string, unknown> = { title: 'Uhr', category: '161/405/smartwatches', special_attributes: { typ_s: 'smartwatches' } };
    expect(normalizeDownloadedAd(ad)).toBe(false);
    expect(ad.category).toBe('161/405/smartwatches');
  });
});
