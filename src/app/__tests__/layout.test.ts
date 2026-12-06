import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { metadata, viewport } from '../layout';

const publicFile = (src: string) => path.join(process.cwd(), 'public', src);

describe('app shell metadata', () => {
  it('points the iOS home screen icon at the PNG', () => {
    expect(metadata.icons).toMatchObject({ apple: '/icons/icon-180.png' });
    expect(existsSync(publicFile('/icons/icon-180.png'))).toBe(true);
  });

  it('is installable on iOS with a launch image that exists for every size', () => {
    const app = metadata.appleWebApp as { capable: boolean; statusBarStyle: string; title: string; startupImage: { url: string; media: string }[] };
    expect(app.capable).toBe(true);
    expect(app.statusBarStyle).toBe('black-translucent');
    expect(app.title).toBe('Kleinanzeigen Bot UI');
    expect(metadata.other).toMatchObject({ 'apple-mobile-web-app-capable': 'yes' });
    expect(app.startupImage.length).toBeGreaterThanOrEqual(10);
    for (const image of app.startupImage) {
      expect(existsSync(publicFile(image.url)), image.url).toBe(true);
      expect(image.media).toContain('orientation: portrait');
    }
  });

  it('blocks iOS input auto-zoom, keeps pinch zoom on, runs under the notch and resizes with the keyboard', () => {
    // maximumScale 1 stops iOS from zooming into 13px inputs; iOS still allows pinch zoom (userScalable stays unset)
    expect(viewport).toMatchObject({ viewportFit: 'cover', interactiveWidget: 'resizes-content', initialScale: 1, maximumScale: 1 });
    expect(viewport).not.toHaveProperty('userScalable');
    // The meta is owned by ThemeScript: a viewport themeColor would be re-rendered dark on every navigation
    expect(viewport).not.toHaveProperty('themeColor');
  });
});
