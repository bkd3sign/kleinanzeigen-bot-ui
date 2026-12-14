import { describe, it, expect } from 'vitest';
import type { ListedAd } from '@/lib/ads/ad-list';
import { validateRepeatFiles } from '../publish-files';

const ad = (file: string): ListedAd => ({ item: { file, title: file }, data: {}, abs: `/ws/${file}` }) as unknown as ListedAd;

describe('validateRepeatFiles', () => {
  it('drops the file of a deleted ad from an `all` batch and repeats the rest', () => {
    expect(validateRepeatFiles('/ws', ['ads/ad_a.yaml', 'ads/ad_gone.yaml'], 'all', [ad('ads/ad_a.yaml')])).toEqual(['ads/ad_a.yaml']);
  });

  it('answers 400 when every ad of an `all` batch is gone', () => {
    expect(() => validateRepeatFiles('/ws', ['ads/ad_gone.yaml'], 'all', [])).toThrow('Keine Anzeige dieses Laufs ist mehr zu veröffentlichen');
  });

  it('still refuses a gone file of a scheduled due run', () => {
    expect(() => validateRepeatFiles('/ws', ['ads/ad_gone.yaml'], 'due', [])).toThrow('gibt es nicht mehr');
  });
});
