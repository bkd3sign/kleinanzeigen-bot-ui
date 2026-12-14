// Visual fixture of the PWA settings sections (device app + notifications) for the
// local preview: renders with mocked hooks and exports styled HTML.
import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', username: 'anna', role: 'admin' } }) }));
vi.mock('@/components/ui', async (orig) => ({
  ...(await orig<typeof import('@/components/ui')>()),
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@/hooks/usePushSubscription', () => ({
  usePushSubscription: () => ({
    ready: true,
    state: 'on',
    multiUser: false,
    prefs: { mfa: true, job_failed: true, job_completed: false, new_message: true, review_pending: true, ad_expiring: true, messaging_lost: true, gui_update: true },
    badge: { messages: true, reviews: true, actions: true },
    devices: [
      { endpoint: 'https://apple.push/go/1', label: 'iPhone von Anna', current: true, created_at: '2026-11-20T18:00:00.000Z' },
      { endpoint: 'https://fcm.googleapis.com/go/2', label: 'Pixel Tablet', current: false, created_at: '2026-11-25T10:12:00.000Z' },
    ],
    quiet: { enabled: true, from: '22:00', to: '07:30' },
    quotaWarn: { enabled: true, percent: 80 },
    enable: vi.fn(async () => {}),
    disable: vi.fn(async () => {}),
    setPref: vi.fn(async () => {}),
    setBadge: vi.fn(async () => {}),
    setQuiet: vi.fn(async () => {}),
    removeDevice: vi.fn(async () => {}),
    sendTest: vi.fn(async () => {}),
  }),
}));
vi.mock('@/lib/pwa/install-prompt', () => ({
  useDeviceInstall: () => ({ installed: true, secure: true, method: 'ios-share', canPrompt: false }),
  promptInstall: vi.fn(async () => false),
}));
vi.mock('@/lib/pwa/device-features', async (orig) => {
  const actual = await orig<typeof import('@/lib/pwa/device-features')>();
  return {
    ...actual,
    readDeviceCaps: () => ({
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15',
      installed: true, secure: true, pushApi: true, backgroundSync: false, shareTarget: false,
      webShare: true, badgeApi: true, wakeLock: true, vibrate: false, saveData: false,
      viewTransition: false, touchMac: false,
    }),
  };
});
vi.mock('@/lib/pwa/draft-store', () => ({ uploadDraftsNow: vi.fn(async () => ({ uploaded: 0, failed: 0 })) }));
vi.mock('@/hooks/useDeviceDraftCount', () => ({ useDeviceDraftCount: () => ({ count: 2, refresh: vi.fn(async () => {}) }) }));
vi.mock('@/lib/pwa/storage', () => ({
  getStorageInfo: async () => ({ usage: 12_500_000, quota: 2_000_000_000, persisted: true }),
  formatBytes: (n: number) => (n / 1_000_000).toFixed(0) + ' MB',
}));
vi.mock('@/hooks/useOnline', () => ({ useOnline: () => true }));

import { DeviceAppSection } from '../../settings/DeviceAppSection';
import { NotificationsSection } from '../../settings/NotificationsSection';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function compileScss(path: string): string {
  // Written beforehand by the build step (fixture-settings.css).
  return readFileSync(resolve(__dirname, 'fixture-settings.css'), 'utf-8');
}

describe('pwa settings fixture render', () => {
  it('writes the settings sections as styled HTML for the visual preview', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<div><DeviceAppSection /><NotificationsSection /></div>);
    });
    for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });

    expect(host.textContent).toContain('App auf diesem Gerät');
    expect(host.textContent).toContain('Benachrichtigungen');
    expect(host.textContent).toContain('Zahl am App-Icon zählt');

    const plain = host.innerHTML.replace(/_([A-Za-z0-9]+)_[0-9a-f]+/g, '$1');
    const tokenCss = readFileSync(resolve(__dirname, 'fixture-tokens.css'), 'utf-8');
    const moduleCss = compileScss('fixture-settings.css');
    mkdirSync('/tmp/chat-fixture', { recursive: true });
    writeFileSync('/tmp/chat-fixture/settings.html', `<!doctype html><html lang="de"><head><meta charset="utf-8">
<style>
${tokenCss}
body { margin:0; padding:20px; font-family:-apple-system,'Segoe UI',sans-serif; background:var(--bg-primary); color:var(--text-primary); }
.wrap { max-width:520px; margin:0 auto; }
${moduleCss}
</style></head><body><div class="wrap">${plain}</div></body></html>`);
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
