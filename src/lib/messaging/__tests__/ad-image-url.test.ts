import { describe, it, expect } from 'vitest';
import { adImageUrl } from '../ad-image-url';

const src = 'https://img.kleinanzeigen.de/api/v1/prod-ads/images/ab/abc?rule=$_59.AUTO';

describe('adImageUrl', () => {
  it('routes the ad image through the proxy in the requested size', () => {
    expect(adImageUrl(src, 'thumb')).toBe(`/api/messages/image?url=${encodeURIComponent('https://img.kleinanzeigen.de/api/v1/prod-ads/images/ab/abc?rule=$_2.JPG')}`);
    expect(adImageUrl(src, 'large')).toBe(`/api/messages/image?url=${encodeURIComponent('https://img.kleinanzeigen.de/api/v1/prod-ads/images/ab/abc?rule=$_57.JPG')}`);
  });
  it('keeps a URL without size rule unchanged', () => {
    expect(adImageUrl('https://img.kleinanzeigen.de/x.jpg', 'thumb')).toBe(`/api/messages/image?url=${encodeURIComponent('https://img.kleinanzeigen.de/x.jpg')}`);
  });
  it('returns an empty string for a missing image', () => {
    expect(adImageUrl(undefined, 'thumb')).toBe('');
    expect(adImageUrl(null, 'large')).toBe('');
    expect(adImageUrl('', 'large')).toBe('');
  });
});
