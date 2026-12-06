import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  device: { platform: 'desktop-chromium', method: 'prompt', secure: true, installed: false, canPrompt: false } as Record<string, unknown>,
  countDrafts: vi.fn(),
  uploadDraftsNow: vi.fn(),
  getStorageInfo: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/lib/pwa/install-prompt', () => ({ useDeviceInstall: () => mocks.device, promptInstall: vi.fn() }));
vi.mock('@/components/pwa/InstallHelpModal', () => ({ InstallHelpModal: () => null }));
vi.mock('@/lib/pwa/draft-store', () => ({ DRAFTS_CHANGED_EVENT: 'kb:drafts-changed', countDrafts: mocks.countDrafts, uploadDraftsNow: mocks.uploadDraftsNow }));
vi.mock('@/lib/pwa/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pwa/storage')>()),
  getStorageInfo: mocks.getStorageInfo,
}));

import { DeviceAppSection, connectionLabel } from '../DeviceAppSection';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));

async function render() {
  await act(async () => { root.render(<ToastProvider><DeviceAppSection /></ToastProvider>); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  mocks.countDrafts.mockReset();
  mocks.countDrafts.mockResolvedValue(2);
  mocks.uploadDraftsNow.mockReset();
  mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 2, failed: 0 });
  mocks.getStorageInfo.mockReset();
  mocks.getStorageInfo.mockResolvedValue({ usage: 3 * 1024 * 1024, quota: 500 * 1024 * 1024, persisted: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('DeviceAppSection offline drafts', () => {
  it('device section shows draft count and uploads on click', async () => {
    await render();
    expect(text()).toContain('Offline-Entwürfe auf diesem Gerät');
    expect(text()).toContain('2 Entwürfe');
    expect(mocks.countDrafts).toHaveBeenCalledWith('u1');

    mocks.countDrafts.mockResolvedValue(0);
    let release: (value: { uploaded: number; failed: number }) => void = () => {};
    mocks.uploadDraftsNow.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await act(async () => { button('Jetzt hochladen')!.click(); });
    // Spinner while the upload runs: the button is busy and cannot be pressed twice.
    expect(button('Jetzt hochladen')!.disabled).toBe(true);
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(1);

    await act(async () => { release({ uploaded: 2, failed: 0 }); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('2 Entwürfe hochgeladen');
    expect(text()).toContain('Keine');
    expect(button('Jetzt hochladen')).toBeUndefined();
  });

  it('the count follows an upload pass that did not start here (shared device count)', async () => {
    await render();
    expect(text()).toContain('2 Entwürfe');
    mocks.countDrafts.mockResolvedValue(0);
    await act(async () => { window.dispatchEvent(new Event('kb:drafts-changed')); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Keine');
    expect(button('Jetzt hochladen')).toBeUndefined();
  });

  it('hides the upload button without drafts', async () => {
    mocks.countDrafts.mockResolvedValue(0);
    await render();
    expect(text()).toContain('Keine');
    expect(button('Jetzt hochladen')).toBeUndefined();
  });

  it('reports failed uploads, a missing worker and a background upload', async () => {
    await render();
    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 1, failed: 1 });
    await act(async () => { button('Jetzt hochladen')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('1 Entwurf konnte nicht hochgeladen werden');

    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, unavailable: true });
    await act(async () => { button('Jetzt hochladen')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Hochladen ist gerade nicht möglich');

    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, pending: true });
    await act(async () => { button('Jetzt hochladen')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Der Upload läuft im Hintergrund weiter');
  });

  it('shows storage use and persistence', async () => {
    await render();
    expect(text()).toContain('Speicher');
    expect(text()).toContain('3,0 MB von 500,0 MB belegt · dauerhaft gespeichert: ja');
    mocks.getStorageInfo.mockResolvedValue({ usage: null, quota: null, persisted: false });
    await act(async () => { root.render(<ToastProvider><DeviceAppSection key="again" /></ToastProvider>); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('dauerhaft gespeichert: nein');
  });
});

describe('DeviceAppSection explanations', () => {
  it('explanations list renders all entries', async () => {
    await render();
    expect(text()).toContain('Was passiert, wenn …');
    const questions = [...document.querySelectorAll('dt')].map((el) => el.textContent);
    expect(questions).toEqual([
      '… du offline bist?',
      '… du dich abmeldest?',
      '… sich jemand anderes auf diesem Gerät anmeldet?',
      '… du dein Passwort änderst?',
      '… Ruhezeiten aktiv sind?',
      '… eine neue Version erscheint?',
      '… du die App auf dem iPhone nicht installierst?',
      '… du Nachrichten auf einem anderen Gerät liest?',
      '… der Server neu gestartet wurde?',
    ]);
    const answers = [...document.querySelectorAll('dd')].map((el) => el.textContent ?? '');
    expect(answers).toHaveLength(9);
    expect(answers[0]).toBe('Neue Anzeigen speicherst du als Offline-Entwurf auf diesem Gerät. Sobald wieder Internet da ist, werden sie hochgeladen – auf Android auch im Hintergrund, auf dem iPhone beim nächsten Öffnen der App. Danach findest du sie über der Anzeigenliste unter „Offline“.');
    expect(answers[1]).toBe('Noch nicht hochgeladene Offline-Entwürfe: Du wirst gefragt, ob sie hochgeladen oder gelöscht werden sollen. Benachrichtigungen für dieses Gerät werden ausgeschaltet.');
    expect(answers[7]).toContain('Die Zahl am App-Icon dieses Geräts aktualisiert sich erst mit der nächsten Benachrichtigung');
    expect(answers[8]).toContain('erst wieder, wenn du die Nachrichten einmal geöffnet hast');
  });
});

describe('DeviceAppSection feature list', () => {
  const rowText = (label: string) => [...document.querySelectorAll('li')].find((li) => li.textContent?.includes(label))?.textContent ?? '';

  afterEach(() => {
    vi.restoreAllMocks();
    mocks.device.secure = true;
  });

  it('lists every feature with a mark and, for a missing one, the reason and the way to get it', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Mobile/15E148 Safari/604.1');
    await render();
    expect(text()).toContain('Funktionen auf diesem Gerät');
    expect(rowText('Benachrichtigungen')).toBe('✗Benachrichtigungen – erst nach „Zum Home-Bildschirm“ – danach die App vom Home-Bildschirm öffnen');
    expect(rowText('Fotos an Kleinanzeigen Bot UI teilen')).toContain('nicht auf dem iPhone – stattdessen Foto im Anzeigenformular einfügen');
    expect(rowText('Fotos einfügen')).toContain('✓');
  });

  it('names HTTPS as the reason on a plain-HTTP connection', async () => {
    mocks.device.secure = false;
    await render();
    expect(rowText('Benachrichtigungen')).toContain('braucht HTTPS');
    expect(rowText('App installieren')).toContain('✗');
  });

  it('scrolls to the section when the page was opened with its anchor', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    window.history.replaceState(null, '', '#app-auf-diesem-geraet');
    try {
      await render();
      expect(scroll).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, '', window.location.pathname);
    }
  });
});

describe('DeviceAppSection connection label', () => {
  it('says HTTPS only for https, localhost for a secure http page, and HTTP for an insecure one', () => {
    expect(connectionLabel(true, 'https:')).toBe('Gesichert (HTTPS)');
    expect(connectionLabel(true, 'http:')).toBe('Lokal (localhost)');
    expect(connectionLabel(false, 'http:')).toBe('Nicht gesichert (HTTP)');
  });

  it('does not claim HTTPS on the http page the tests run on', async () => {
    mocks.device.secure = true;
    await render();
    expect(text()).toContain('Lokal (localhost)');
    expect(text()).not.toContain('Gesichert (HTTPS)');
  });
});
