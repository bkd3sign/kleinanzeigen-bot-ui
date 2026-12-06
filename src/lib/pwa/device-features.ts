import { canUsePush, detectPlatform, installMethod, isTouchMac } from './platform';

/** Anchor of „App auf diesem Gerät“ on /account; the „App-Modus“ row in „Über“ links here. */
export const DEVICE_APP_SECTION_ID = 'app-auf-diesem-geraet';

/** What this device offers, read once from the browser (kept apart from the rows so the rows can be tested per device). */
export interface DeviceCaps {
  ua: string;
  touchMac: boolean;
  /** Running as the installed app. */
  installed: boolean;
  secure: boolean;
  pushApi: boolean;
  badgeApi: boolean;
  backgroundSync: boolean;
  webShare: boolean;
  /** `getUserMedia`: the in-app camera with several shots. */
  camera: boolean;
  touch: boolean;
  wakeLock: boolean;
  vibrate: boolean;
  /** The browser reports a data-saver setting (on or off). */
  saveData: boolean;
  viewTransition: boolean;
}

export interface FeatureRow {
  key: string;
  label: string;
  ok: boolean;
  /** ✓: what it does here. ✗: why it is missing and how to get it. */
  hint: string;
}

/** Reads the capabilities of the current browser; `installed` and `secure` come from `useDeviceInstall`. */
export function readDeviceCaps(installed: boolean, secure: boolean): DeviceCaps {
  const nav = navigator as Navigator & { connection?: { saveData?: unknown } };
  return {
    ua: nav.userAgent,
    touchMac: isTouchMac(),
    installed,
    secure,
    pushApi: 'serviceWorker' in nav && 'PushManager' in window && 'Notification' in window,
    badgeApi: 'setAppBadge' in nav,
    backgroundSync: 'serviceWorker' in nav && 'SyncManager' in window,
    webShare: typeof nav.share === 'function',
    camera: !!nav.mediaDevices?.getUserMedia,
    touch: nav.maxTouchPoints > 0,
    wakeLock: 'wakeLock' in nav,
    vibrate: typeof nav.vibrate === 'function',
    saveData: typeof nav.connection?.saveData === 'boolean',
    viewTransition: typeof document.startViewTransition === 'function',
  };
}

const NEEDS_HTTPS = 'braucht HTTPS – öffne Kleinanzeigen Bot UI über eine https://-Adresse';
const ONLY_AFTER_INSTALL = 'erst nach der Installation als App';
const ONLY_AFTER_HOME_SCREEN = 'erst nach „Zum Home-Bildschirm“ – danach die App vom Home-Bildschirm öffnen';

const row = (key: string, label: string, ok: boolean, hint: string): FeatureRow => ({ key, label, ok, hint });

/** Every app feature with ✓ / ✗ for this device; the copy matches the support tables in the README. */
export function deviceFeatureRows(caps: DeviceCaps): FeatureRow[] {
  // The device itself, independent of whether the app runs installed (an installed app has no OS in its platform).
  const base = detectPlatform(caps.ua, false, caps.touchMac);
  const ios = base === 'ios-safari';
  const android = base === 'android';
  const { installed, secure } = caps;

  const rows: FeatureRow[] = [];

  // App installieren
  const method = installMethod(base);
  if (installed) rows.push(row('install', 'App installieren', true, 'Läuft schon als App'));
  else if (!secure) rows.push(row('install', 'App installieren', false, NEEDS_HTTPS));
  else if (method === null) rows.push(row('install', 'App installieren', false, 'dieser Browser kann Kleinanzeigen Bot UI nicht als App installieren – nimm Chrome, Edge oder Safari'));
  else {
    const how = method === 'ios-share' ? 'Teilen → „Zum Home-Bildschirm“'
      : method === 'mac-dock' ? 'Ablage → „Zum Dock hinzufügen“'
      : 'Browser-Menü → „App installieren“';
    rows.push(row('install', 'App installieren', true, how));
  }

  // Benachrichtigungen
  const push = canUsePush(ios && installed ? 'ios-standalone' : base, secure, caps.pushApi);
  if (push.ok) rows.push(row('push', 'Benachrichtigungen', true, 'auch bei geschlossener App'));
  else if (push.reason === 'insecure') rows.push(row('push', 'Benachrichtigungen', false, NEEDS_HTTPS));
  else if (push.reason === 'ios-not-installed') rows.push(row('push', 'Benachrichtigungen', false, ONLY_AFTER_HOME_SCREEN));
  else rows.push(row('push', 'Benachrichtigungen', false, 'dieser Browser unterstützt sie nicht – nimm Chrome, Edge oder Safari'));

  // Zahl am App-Icon
  if (!secure) rows.push(row('badge', 'Zahl am App-Icon', false, NEEDS_HTTPS));
  else if (!installed && method === null) rows.push(row('badge', 'Zahl am App-Icon', false, 'dieser Browser kann Kleinanzeigen Bot UI nicht als App installieren – nimm Chrome, Edge oder Safari'));
  else if (!installed) rows.push(row('badge', 'Zahl am App-Icon', false, ios ? ONLY_AFTER_HOME_SCREEN : ONLY_AFTER_INSTALL));
  else if (!caps.badgeApi) rows.push(row('badge', 'Zahl am App-Icon', false, 'dieser Browser zeigt keine Zahl am App-Icon'));
  else rows.push(row('badge', 'Zahl am App-Icon', true, android ? 'als Punkt am Icon' : 'ungelesene Nachrichten und offene Eingriffe'));

  // Offline-Entwürfe und Offline-Start
  if (!secure) rows.push(row('offline', 'Offline-Entwürfe und Offline-Start', false, NEEDS_HTTPS));
  else if (ios && !installed) {
    rows.push(row('offline', 'Offline-Entwürfe und Offline-Start', true, 'Safari kann Entwürfe nach etwa 7 Tagen ohne Nutzung löschen – installiere die App, damit sie bleiben'));
  } else rows.push(row('offline', 'Offline-Entwürfe und Offline-Start', true, 'Anzeigen ohne Netz anlegen, Hinweis auf neue Versionen'));

  // Entwürfe im Hintergrund hochladen
  if (!secure) rows.push(row('background-upload', 'Entwürfe im Hintergrund hochladen', false, NEEDS_HTTPS));
  else if (!caps.backgroundSync) {
    rows.push(row('background-upload', 'Entwürfe im Hintergrund hochladen', false, 'erst beim nächsten Öffnen der App – oder sofort mit „Jetzt hochladen“'));
  } else rows.push(row('background-upload', 'Entwürfe im Hintergrund hochladen', true, 'auch bei geschlossener App'));

  // Fotos an Kleinanzeigen Bot UI teilen
  if (ios) rows.push(row('share-target', 'Fotos an Kleinanzeigen Bot UI teilen', false, 'nicht auf dem iPhone – stattdessen Foto im Anzeigenformular einfügen'));
  else if (!android) rows.push(row('share-target', 'Fotos an Kleinanzeigen Bot UI teilen', false, 'gibt es nur auf Android – hier „Bilder hinzufügen“ oder Einfügen nutzen'));
  else if (!secure) rows.push(row('share-target', 'Fotos an Kleinanzeigen Bot UI teilen', false, NEEDS_HTTPS));
  else if (!installed) rows.push(row('share-target', 'Fotos an Kleinanzeigen Bot UI teilen', false, ONLY_AFTER_INSTALL));
  else rows.push(row('share-target', 'Fotos an Kleinanzeigen Bot UI teilen', true, 'Galerie → Teilen → Kleinanzeigen Bot UI'));

  // Anzeigen-Link teilen (the clipboard fallback needs a secure context as well)
  if (!secure) rows.push(row('web-share', 'Anzeigen-Link teilen', false, NEEDS_HTTPS));
  else if (caps.webShare) rows.push(row('web-share', 'Anzeigen-Link teilen', true, 'über das Teilen-Menü des Geräts'));
  else rows.push(row('web-share', 'Anzeigen-Link teilen', false, 'dieses Gerät hat hier kein Teilen-Menü – der Link wird in die Zwischenablage kopiert'));

  // Kamera
  if (caps.camera) rows.push(row('camera', 'Foto aufnehmen', true, 'mehrere Fotos direkt im Anzeigenformular'));
  else if (caps.touch) rows.push(row('camera', 'Foto aufnehmen', true, 'öffnet die Kamera-App des Geräts, ein Foto pro Aufnahme'));
  else rows.push(row('camera', 'Foto aufnehmen', false, secure ? 'keine Kamera gefunden – nutze „Bilder hinzufügen“' : NEEDS_HTTPS));

  // Einfügen
  rows.push(row('paste', 'Fotos einfügen', true, ios ? 'Foto kopieren, im Formular gedrückt halten → „Einfügen“' : 'Foto kopieren und im Anzeigenformular einfügen'));

  // Galerie ohne Gesten
  rows.push(row('gallery', 'Bilder ohne Wischgesten bedienen', true, 'Zoom-Knöpfe und Pfeile zum Verschieben'));

  // Bildschirm wach halten
  if (!secure) rows.push(row('wake-lock', 'Bildschirm bleibt an', false, NEEDS_HTTPS));
  else if (!caps.wakeLock) rows.push(row('wake-lock', 'Bildschirm bleibt an', false, 'dieser Browser kann den Bildschirm nicht wach halten – stelle die Bildschirmsperre länger ein'));
  else rows.push(row('wake-lock', 'Bildschirm bleibt an', true, 'bei VNC-Login und MFA-Eingabe'));

  // Vibration
  if (caps.vibrate && caps.touch) rows.push(row('haptics', 'Vibration als Rückmeldung', true, 'kurz bei Erfolg und Fehler'));
  else rows.push(row('haptics', 'Vibration als Rückmeldung', false, 'dieses Gerät vibriert für Webseiten nicht – du siehst nur die Meldung'));

  // Datensparmodus
  if (caps.saveData) rows.push(row('data-saver', 'Datensparmodus', true, 'kleinere Vorschaubilder, wenn das Gerät ihn meldet'));
  else rows.push(row('data-saver', 'Datensparmodus', false, 'dieser Browser meldet keinen Datensparmodus – es laden die normalen Vorschaubilder'));

  // Seitenübergänge
  if (caps.viewTransition) rows.push(row('transitions', 'Sanfte Seitenwechsel', true, 'Seiten gleiten ineinander'));
  else rows.push(row('transitions', 'Sanfte Seitenwechsel', false, 'dieser Browser kennt sie nicht – Seiten wechseln ohne Animation'));

  // Kurzbefehle am Icon
  if (ios) rows.push(row('shortcuts', 'Kurzbefehle am App-Icon', false, 'gibt es auf dem iPhone nicht'));
  else if (!android) rows.push(row('shortcuts', 'Kurzbefehle am App-Icon', false, 'gibt es nur auf Android'));
  else if (!secure) rows.push(row('shortcuts', 'Kurzbefehle am App-Icon', false, NEEDS_HTTPS));
  else if (!installed) rows.push(row('shortcuts', 'Kurzbefehle am App-Icon', false, ONLY_AFTER_INSTALL));
  else rows.push(row('shortcuts', 'Kurzbefehle am App-Icon', true, 'Icon gedrückt halten → Neue Anzeige, Nachrichten, Jobs'));

  return rows;
}
