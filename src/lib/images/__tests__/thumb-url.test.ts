import { beforeEach, describe, it, expect } from 'vitest';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
import { setShareViewer } from '@/lib/pwa/share-inbox';
import { thumbImageProps, thumbUrl } from '../thumb-url';

describe('thumb urls', () => {
  it('uses 320/640 by default', () => {
    const p = thumbImageProps('ads/a b/ad.yaml', 'ü.jpg', false, '48px');
    expect(p.src).toBe('/api/images/file?file=ads%2Fa%20b%2Fad.yaml&name=%C3%BC.jpg&w=320');
    expect(p.srcSet).toContain('&w=320 320w');
    expect(p.srcSet).toContain('&w=640 640w');
    expect(p.sizes).toBe('48px');
    expect(thumbUrl('f', 'n.jpg', false)).toContain('&w=320');
  });

  it('saveData → 160 widths', () => {
    const p = thumbImageProps('f', 'n.jpg', true, '48px');
    expect(p.src).toContain('&w=160');
    expect(p.srcSet).toContain('&w=160 160w');
    expect(p.srcSet).toContain('&w=320 320w');
    expect(p.srcSet).not.toContain('640');
    expect(thumbUrl('f', 'n.jpg', true)).toContain('&w=160');
  });
});

describe('per-user cache key', () => {
  beforeEach(() => { installMemoryStorage(); });

  it('no signed-in user → no key', () => {
    expect(thumbUrl('f', 'n.jpg', false)).not.toContain('&u=');
  });

  it('two users get different addresses for the same photo, the same user always the same one', () => {
    setShareViewer('user-a');
    const a = thumbUrl('ads/x/ad.yaml', 'n.jpg', false);
    expect(thumbUrl('ads/x/ad.yaml', 'n.jpg', false)).toBe(a);
    setShareViewer('user-b');
    const b = thumbUrl('ads/x/ad.yaml', 'n.jpg', false);
    expect(b).not.toBe(a);
    expect(a).toMatch(/&u=[0-9a-f]{8}$/);
    expect(b).toMatch(/&u=[0-9a-f]{8}$/);
    expect(a).not.toContain('user-a');
  });

  it('every srcset candidate carries the key', () => {
    setShareViewer('user-a');
    const p = thumbImageProps('f', 'n.jpg', false, '48px');
    const keys = [p.src, ...p.srcSet.split(', ')].map((part) => /&u=([0-9a-f]{8})/.exec(part)?.[1]);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toBeDefined();
  });
});
