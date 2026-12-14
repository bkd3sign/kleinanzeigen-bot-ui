import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_PUSH_PREFS } from '@/lib/push/types';
import type { PushSubscriptionApi } from '@/hooks/usePushSubscription';

const mocks = vi.hoisted(() => ({
  push: {} as PushSubscriptionApi,
  role: 'admin' as 'admin' | 'user',
  device: { platform: 'desktop-chromium', method: 'prompt', secure: true, installed: false, canPrompt: true } as Record<string, unknown>,
}));
vi.mock('@/hooks/usePushSubscription', () => ({ usePushSubscription: () => mocks.push }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: mocks.role } }) }));
vi.mock('@/lib/pwa/install-prompt', () => ({ useDeviceInstall: () => mocks.device, promptInstall: vi.fn() }));
vi.mock('@/lib/pwa/push-device', () => ({ deviceTimeZone: () => 'Europe/Berlin' }));

import { NotificationsSection } from '../NotificationsSection';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function pushApi(overrides: Partial<PushSubscriptionApi> = {}): PushSubscriptionApi {
  return {
    ready: true,
    state: 'on',
    multiUser: true,
    prefs: { ...DEFAULT_PUSH_PREFS },
    quiet: { enabled: false, from: '22:00', to: '07:00', tz: 'UTC' },
    badge: { messages: true, reviews: true, actions: true },
    quotaWarn: { enabled: false, percent: 80 },
    devices: [
      { endpoint: 'e1', label: 'Mac · Chrome', created_at: '2026-11-28T08:00:00Z', current: true },
      { endpoint: 'e2', label: 'iPhone · Safari', created_at: '2026-11-20T08:00:00Z', current: false },
    ],
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    setPref: vi.fn(async () => {}),
    setQuiet: vi.fn(async () => {}),
    setBadge: vi.fn(async () => {}),
    setQuotaWarn: vi.fn(async () => {}),
    sendTest: vi.fn(async () => {}),
    removeDevice: vi.fn(async () => {}),
    ...overrides,
  };
}

async function render() {
  await act(async () => { root.render(<ToastProvider><NotificationsSection /></ToastProvider>); });
}

const text = () => document.body.textContent ?? '';
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const switchFor = (label: string) => [...document.querySelectorAll('label')].find((l) => l.textContent?.includes(label))?.querySelector('input');

beforeEach(() => {
  mocks.role = 'admin';
  mocks.device = { platform: 'desktop-chromium', method: 'prompt', secure: true, installed: false, canPrompt: true };
  mocks.push = pushApi();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('NotificationsSection', () => {
  it('shows the https hint when insecure', async () => {
    mocks.push = pushApi({ state: 'insecure' });
    await render();
    expect(text()).toContain('HTTPS');
    expect(switchFor('Neue Nachricht')).toBeUndefined();
  });

  it('shows the iOS install hint when ios-safari', async () => {
    mocks.device = { platform: 'ios-safari', method: 'ios-share', secure: true, installed: false, canPrompt: false };
    mocks.push = pushApi({ state: 'unsupported' });
    await render();
    expect(text()).toContain('Home-Bildschirm');
    await click(button('So geht'));
    expect(text()).toContain('Zum Home-Bildschirm');
  });

  it('names the iPad on an iPad and the iPhone otherwise', async () => {
    mocks.device = { platform: 'ios-safari', method: 'ios-share', secure: true, installed: false, canPrompt: false };
    mocks.push = pushApi({ state: 'unsupported' });
    const ua = vi.spyOn(navigator, 'userAgent', 'get');
    ua.mockReturnValue('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1');
    await render();
    expect(text()).toContain('Auf dem iPad gibt es Benachrichtigungen');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    ua.mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1');
    await render();
    expect(text()).toContain('Auf dem iPhone gibt es Benachrichtigungen');
    ua.mockRestore();
  });

  it('never shows raw English browser errors in a toast', async () => {
    mocks.push = pushApi({ sendTest: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) });
    await render();
    await click(button('Testbenachrichtigung senden'));
    expect(text()).toContain('Keine Verbindung zum Server');
    expect(text()).not.toContain('Failed to fetch');
  });

  it('maps a DOMException to a German fallback', async () => {
    mocks.push = pushApi({ sendTest: vi.fn(async () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }) });
    await render();
    await click(button('Testbenachrichtigung senden'));
    expect(text()).toContain('Das hat nicht geklappt');
    expect(text()).not.toContain('insecure');
  });

  it('is hidden when push is disabled on the server', async () => {
    mocks.push = pushApi({ state: 'disabled' });
    await render();
    expect(text()).not.toContain('Benachrichtigungen');
  });

  it('explains a blocked permission', async () => {
    mocks.push = pushApi({ state: 'denied' });
    await render();
    expect(text()).toContain('blockiert');
  });

  it('offers the switch-on button while off', async () => {
    mocks.push = pushApi({ state: 'off' });
    await render();
    await click(button('Auf diesem Gerät einschalten'));
    expect(mocks.push.enable).toHaveBeenCalledTimes(1);
  });

  it('lists the toggles in order and saves each change through setPref', async () => {
    mocks.role = 'user';
    await render();
    const labels = [...document.querySelectorAll('label')].map((l) => l.textContent ?? '');
    const order = ['Bot braucht mich (MFA, Login, Veröffentlichen angehalten)', 'KI-Antwort wartet auf Freigabe', 'Job fehlgeschlagen', 'Job abgeschlossen', 'Anzeige läuft bald ab', 'Neue Nachricht', 'Nachrichten-Verbindung getrennt'];
    const positions = order.map((o) => labels.findIndex((l) => l.includes(o)));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    await click(switchFor('Job abgeschlossen'));
    expect(mocks.push.setPref).toHaveBeenCalledWith('job_completed', true);
  });

  describe('Kontingent-Warnung', () => {
    const dropdown = () => [...document.querySelectorAll('select')].find((s) => s.closest('div')?.textContent?.includes('Warnen ab'));
    const choose = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(dropdown(), value);
        dropdown()!.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };

    it('is a toggle, off by default, that switches on keeping the 80 % default and shows no dropdown while off', async () => {
      await render();
      expect(switchFor('Kontingent-Warnung')?.checked).toBe(false);
      expect(dropdown()).toBeUndefined();
      await click(switchFor('Kontingent-Warnung'));
      expect(mocks.push.setQuotaWarn).toHaveBeenCalledWith({ enabled: true, percent: 80 });
    });

    it('shows 80 / 90 / 95 / 100 % while on, saves a change and switches off through the toggle', async () => {
      mocks.push = pushApi({ quotaWarn: { enabled: true, percent: 80 } });
      await render();
      expect(switchFor('Kontingent-Warnung')?.checked).toBe(true);
      expect([...dropdown()!.options].map((o) => o.textContent)).toEqual(['80 %', '90 %', '95 %', '100 %']);
      expect(dropdown()!.value).toBe('80');
      await choose('95');
      expect(mocks.push.setQuotaWarn).toHaveBeenCalledWith({ enabled: true, percent: 95 });
      await click(switchFor('Kontingent-Warnung'));
      expect(mocks.push.setQuotaWarn).toHaveBeenCalledWith({ enabled: false, percent: 80 });
    });

    it('has no row while push is off on this device', async () => {
      mocks.push = pushApi({ state: 'off', quotaWarn: { enabled: true, percent: 80 } });
      await render();
      expect(text()).not.toContain('Kontingent-Warnung');
    });
  });

  it('others toggle only visible for admins in multi-user mode', async () => {
    await render();
    expect(switchFor('GUI-Update verfügbar')).toBeTruthy();
    expect(switchFor('Fehler und Eingriffe anderer Nutzer')).toBeTruthy();
    await act(async () => { root.unmount(); });

    root = createRoot(host);
    mocks.push = pushApi({ multiUser: false });
    await render();
    expect(switchFor('GUI-Update verfügbar')).toBeTruthy();
    expect(switchFor('Fehler und Eingriffe anderer Nutzer')).toBeUndefined();
    await act(async () => { root.unmount(); });

    root = createRoot(host);
    mocks.role = 'user';
    mocks.push = pushApi();
    await render();
    expect(switchFor('GUI-Update verfügbar')).toBeUndefined();
    expect(switchFor('Fehler und Eingriffe anderer Nutzer')).toBeUndefined();
  });

  it('test button shows a spinner, then a success toast', async () => {
    let finish!: () => void;
    mocks.push = pushApi({ sendTest: vi.fn(() => new Promise<void>((resolve) => { finish = resolve; })) });
    await render();
    await click(button('Testbenachrichtigung senden'));
    expect(button('Testbenachrichtigung senden')?.querySelector('span[aria-hidden="true"]')).toBeTruthy();
    expect((button('Testbenachrichtigung senden') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { finish(); });
    expect(text()).toContain('Testbenachrichtigung gesendet');
  });

  it('shows the server\'s German detail when the test push fails', async () => {
    mocks.push = pushApi({ sendTest: vi.fn(async () => { throw new Error('Der Push-Dienst hat die Testbenachrichtigung nicht angenommen'); }) });
    await render();
    await click(button('Testbenachrichtigung senden'));
    expect(text()).toContain('Der Push-Dienst hat die Testbenachrichtigung nicht angenommen');
  });

  it('quiet hours toggle and times save with the device time zone', async () => {
    await render();
    await click(switchFor('Ruhezeiten'));
    expect(mocks.push.setQuiet).toHaveBeenCalledWith({ enabled: true, from: '22:00', to: '07:00', tz: 'Europe/Berlin' });

    await act(async () => { root.unmount(); });
    root = createRoot(host);
    mocks.push = pushApi({ quiet: { enabled: true, from: '22:00', to: '07:00', tz: 'UTC' } });
    await render();
    const segments = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect(segments.map((i) => i.value)).toEqual(['22', '00', '07', '00']);
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(segments[2], '6');
      segments[2].dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mocks.push.setQuiet).toHaveBeenCalledWith({ enabled: true, from: '22:00', to: '06:00', tz: 'Europe/Berlin' });

    // Clearing a segment is mid-edit: nothing may be written to the server.
    vi.mocked(mocks.push.setQuiet).mockClear();
    await act(async () => {
      setValue.call(segments[0], '');
      segments[0].dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mocks.push.setQuiet).not.toHaveBeenCalled();
  });

  it('badge source switches save the choice', async () => {
    await render();
    expect(text()).toContain('Zahl am App-Icon zählt');
    const box = [...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Ungelesene Nachrichten'))?.querySelector('input');
    await click(box);
    expect(mocks.push.setBadge).toHaveBeenCalledWith({ messages: false, reviews: true, actions: true });
  });

  it('marks this device and offers to remove the others', async () => {
    await render();
    expect(text()).toContain('Dieses Gerät');
    const remove = [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Entfernen');
    expect(remove).toHaveLength(1);
    await click(remove[0]);
    expect(mocks.push.removeDevice).toHaveBeenCalledWith('e2');
  });

  it('tells that a removed device signs itself in again while notifications are on there', async () => {
    await render();
    expect(text()).toContain('Ein Gerät, das du hier entfernst, meldet sich beim nächsten Öffnen der App dort wieder an, solange Benachrichtigungen dort eingeschaltet sind.');
  });
});
