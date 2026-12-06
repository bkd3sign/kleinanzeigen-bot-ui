import { describe, it, expect } from 'vitest';
import { deviceFeatureRows, readDeviceCaps, type DeviceCaps } from '../device-features';

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15',
};

const NONE: DeviceCaps = {
  ua: '', touchMac: false, installed: false, secure: true,
  pushApi: false, badgeApi: false, backgroundSync: false, webShare: false, camera: false,
  touch: false, wakeLock: false, vibrate: false, saveData: false, viewTransition: false,
};

const caps = (over: Partial<DeviceCaps>): DeviceCaps => ({ ...NONE, ...over });
const byKey = (c: DeviceCaps) => Object.fromEntries(deviceFeatureRows(c).map((r) => [r.key, r]));

describe('feature rows per platform', () => {
  it('android in the browser: install and push work, share target and badge wait for the install', () => {
    const rows = byKey(caps({
      ua: UA.android, pushApi: true, badgeApi: true, backgroundSync: true, webShare: true, camera: true, touch: true,
      wakeLock: true, vibrate: true, saveData: true, viewTransition: true,
    }));
    expect(rows.install).toMatchObject({ ok: true, hint: 'Browser-Menü → „App installieren“' });
    expect(rows.push.ok).toBe(true);
    expect(rows['background-upload'].ok).toBe(true);
    expect(rows.haptics.ok).toBe(true);
    expect(rows['share-target']).toMatchObject({ ok: false, hint: 'erst nach der Installation als App' });
    expect(rows.badge).toMatchObject({ ok: false, hint: 'erst nach der Installation als App' });
    expect(rows.shortcuts.ok).toBe(false);
  });

  it('android installed: share target, badge dot and shortcuts are available', () => {
    const rows = byKey(caps({ ua: UA.android, installed: true, pushApi: true, badgeApi: true, touch: true }));
    expect(rows.install).toMatchObject({ ok: true, hint: 'Läuft schon als App' });
    expect(rows['share-target'].ok).toBe(true);
    expect(rows.shortcuts.ok).toBe(true);
    expect(rows.badge).toMatchObject({ ok: true, hint: 'als Punkt am Icon' });
  });

  it('ios-safari: push and badge only after „Zum Home-Bildschirm“, no share target, no vibration, upload on next start', () => {
    const rows = byKey(caps({ ua: UA.iphone, pushApi: true, touch: true, webShare: true, wakeLock: true }));
    expect(rows.install.hint).toBe('Teilen → „Zum Home-Bildschirm“');
    expect(rows.push).toMatchObject({ ok: false });
    expect(rows.push.hint).toContain('Zum Home-Bildschirm');
    expect(rows.badge.ok).toBe(false);
    expect(rows.badge.hint).toContain('Zum Home-Bildschirm');
    expect(rows['share-target']).toMatchObject({ ok: false, hint: 'nicht auf dem iPhone – stattdessen Foto im Anzeigenformular einfügen' });
    expect(rows.haptics.ok).toBe(false);
    expect(rows['background-upload']).toMatchObject({ ok: false, hint: 'erst beim nächsten Öffnen der App – oder sofort mit „Jetzt hochladen“' });
    expect(rows.offline.hint).toContain('7 Tagen');
    expect(rows.camera).toMatchObject({ ok: true });
    expect(rows.shortcuts).toMatchObject({ ok: false, hint: 'gibt es auf dem iPhone nicht' });
    expect(rows.paste.hint).toContain('Einfügen');
  });

  it('ios-standalone: push and badge are available', () => {
    const rows = byKey(caps({ ua: UA.iphone, installed: true, pushApi: true, badgeApi: true, touch: true }));
    expect(rows.install.hint).toBe('Läuft schon als App');
    expect(rows.push.ok).toBe(true);
    expect(rows.badge).toMatchObject({ ok: true, hint: 'ungelesene Nachrichten und offene Eingriffe' });
    expect(rows.offline.hint).not.toContain('7 Tagen');
    expect(rows['share-target'].ok).toBe(false);
  });

  it('iPad with a Mac user agent counts as iOS', () => {
    const rows = byKey(caps({ ua: UA.mac, touchMac: true, touch: true, pushApi: true }));
    expect(rows.push.ok).toBe(false);
    expect(rows['share-target'].hint).toContain('nicht auf dem iPhone');
  });

  it('desktop-chromium: install by prompt, push, no share target, no vibration even though the API exists', () => {
    const rows = byKey(caps({ ua: UA.mac, pushApi: true, badgeApi: true, backgroundSync: true, wakeLock: true, saveData: true, viewTransition: true, vibrate: true }));
    expect(rows.install.ok).toBe(true);
    expect(rows.push.ok).toBe(true);
    expect(rows['share-target']).toMatchObject({ ok: false, hint: 'gibt es nur auf Android – hier „Bilder hinzufügen“ oder Einfügen nutzen' });
    expect(rows.haptics.ok).toBe(false);
    expect(rows.camera).toMatchObject({ ok: false, hint: 'keine Kamera gefunden – nutze „Bilder hinzufügen“' });
    expect(rows.shortcuts).toMatchObject({ ok: false, hint: 'gibt es nur auf Android' });
  });

  it('desktop-safari: install through the Dock, upload on next start', () => {
    const rows = byKey(caps({ ua: UA.macSafari, pushApi: true, wakeLock: true, viewTransition: true }));
    expect(rows.install.hint).toBe('Ablage → „Zum Dock hinzufügen“');
    expect(rows.push.ok).toBe(true);
    expect(rows['background-upload'].ok).toBe(false);
    expect(rows['data-saver'].ok).toBe(false);
  });

  it('insecure: everything that needs a secure context says „braucht HTTPS“', () => {
    const rows = byKey(caps({ ua: UA.android, secure: false, pushApi: true, touch: true }));
    for (const key of ['install', 'push', 'badge', 'offline', 'background-upload', 'share-target', 'web-share', 'wake-lock', 'shortcuts']) {
      expect(rows[key].ok, key).toBe(false);
      expect(rows[key].hint, key).toContain('braucht HTTPS');
    }
    // Without a camera API a phone still reaches the system camera.
    expect(rows.camera.ok).toBe(true);
    expect(rows.paste.ok).toBe(true);
    expect(rows.gallery.ok).toBe(true);
  });

  it('a browser without push support says so', () => {
    expect(byKey(caps({ ua: UA.mac })).push.hint).toBe('dieser Browser unterstützt sie nicht – nimm Chrome, Edge oder Safari');
  });

  it('an unknown browser cannot be installed, and the icon number does not ask for an install either', () => {
    const rows = byKey(caps({ ua: 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0' }));
    const cannot = 'dieser Browser kann Kleinanzeigen Bot UI nicht als App installieren – nimm Chrome, Edge oder Safari';
    expect(rows.install.hint).toBe(cannot);
    expect(rows.badge.hint).toBe(cannot);
  });

  it('every row has a key, a label and a hint', () => {
    const rows = deviceFeatureRows(caps({ ua: UA.android }));
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
    for (const r of rows) {
      expect(r.label).not.toBe('');
      expect(r.hint).not.toBe('');
    }
  });
});

describe('readDeviceCaps', () => {
  it('reads what the test browser offers', () => {
    const c = readDeviceCaps(true, false);
    expect(c.installed).toBe(true);
    expect(c.secure).toBe(false);
    expect(typeof c.ua).toBe('string');
    expect(typeof c.vibrate).toBe('boolean');
  });
});
