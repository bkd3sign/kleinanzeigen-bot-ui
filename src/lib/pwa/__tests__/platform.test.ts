import { describe, it, expect } from 'vitest';
import { canUsePush, detectPlatform, installMethod, type Platform } from '../platform';

const UA = {
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  desktopChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  desktopEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  desktopSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  desktopFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0',
};

describe('detectPlatform', () => {
  it.each<[string, string, boolean, Platform]>([
    ['iPhone Safari', UA.iphoneSafari, false, 'ios-safari'],
    ['iPhone standalone', UA.iphoneSafari, true, 'ios-standalone'],
    ['Android Chrome', UA.androidChrome, false, 'android'],
    ['desktop Chrome', UA.desktopChrome, false, 'desktop-chromium'],
    ['desktop Edge', UA.desktopEdge, false, 'desktop-chromium'],
    ['desktop Safari', UA.desktopSafari, false, 'desktop-safari'],
    ['desktop Firefox', UA.desktopFirefox, false, 'desktop-other'],
    ['installed desktop Chrome', UA.desktopChrome, true, 'standalone'],
    ['installed Android', UA.androidChrome, true, 'standalone'],
  ])('%s', (_name, ua, standalone, expected) => {
    expect(detectPlatform(ua, standalone)).toBe(expected);
  });

  it('iPad Safari (Mac user agent on a touch screen) is iOS Safari', () => {
    expect(detectPlatform(UA.desktopSafari, false, true)).toBe('ios-safari');
    expect(installMethod(detectPlatform(UA.desktopSafari, false, true))).toBe('ios-share');
  });

  it('iPad home-screen app is ios-standalone', () => {
    expect(detectPlatform(UA.desktopSafari, true, true)).toBe('ios-standalone');
  });

  it('a Mac without a touch screen stays desktop Safari', () => {
    expect(detectPlatform(UA.desktopSafari, false, false)).toBe('desktop-safari');
  });

  it('any Macintosh agent with touch points counts as iOS, whatever the browser name', () => {
    expect(detectPlatform(UA.desktopChrome, false, true)).toBe('ios-safari');
  });

  it('unknown agents count as other desktop browsers', () => {
    expect(detectPlatform('curl/8.0', false)).toBe('desktop-other');
  });
});

describe('canUsePush', () => {
  it('needs a secure context first', () => {
    expect(canUsePush('desktop-chromium', false)).toEqual({ ok: false, reason: 'insecure' });
    expect(canUsePush('ios-safari', false)).toEqual({ ok: false, reason: 'insecure' });
  });

  it('iPhone Safari only works once installed', () => {
    expect(canUsePush('ios-safari', true)).toEqual({ ok: false, reason: 'ios-not-installed' });
    expect(canUsePush('ios-standalone', true)).toEqual({ ok: true });
  });

  it('reports a missing push API as unsupported', () => {
    expect(canUsePush('desktop-other', true, false)).toEqual({ ok: false, reason: 'unsupported' });
    expect(canUsePush('desktop-chromium', true, true)).toEqual({ ok: true });
  });
});

describe('installMethod', () => {
  it.each<[Platform, ReturnType<typeof installMethod>]>([
    ['android', 'prompt'],
    ['desktop-chromium', 'prompt'],
    ['ios-safari', 'ios-share'],
    ['desktop-safari', 'mac-dock'],
    ['desktop-other', null],
    ['ios-standalone', null],
    ['standalone', null],
  ])('%s → %s', (platform, method) => {
    expect(installMethod(platform)).toBe(method);
  });
});
