import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';

const mocks = vi.hoisted(() => ({
  device: {} as Record<string, unknown>,
  promptInstall: vi.fn(async () => true),
}));
vi.mock('@/lib/pwa/install-prompt', () => ({
  useDeviceInstall: () => mocks.device,
  promptInstall: mocks.promptInstall,
}));

import { InstallHint } from '../InstallHint';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2026-11-28T10:00:00').getTime();

let root: Root | null = null;
let host: HTMLElement;

const device = (over: Record<string, unknown> = {}) => ({
  platform: 'desktop-chromium', method: 'prompt', secure: true, installed: false, canPrompt: true, ...over,
});
const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });

/** One app start on the given day; the previous start's tree is gone like a closed window. */
async function visit(day: number, deviceOver: Record<string, unknown> = {}) {
  await act(async () => { root?.unmount(); });
  vi.setSystemTime(START + day * DAY);
  mocks.device = device(deviceOver);
  root = createRoot(host);
  await act(async () => { root!.render(<InstallHint />); });
}

beforeEach(() => {
  installMemoryStorage();
  vi.useFakeTimers({ toFake: ['Date'] });
  mocks.promptInstall.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  host.remove();
  vi.useRealTimers();
});

describe('InstallHint', () => {
  it('is hidden on the first visit', async () => {
    await visit(0);
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('is shown on the second visit (desktop)', async () => {
    await visit(0);
    await visit(1);
    expect(text()).toContain('Kleinanzeigen Bot UI als App nutzen?');
    expect(text()).toContain('Schneller Zugriff vom Home-Bildschirm bzw. aus dem Dock/Startmenü – ohne Browserleiste.');
    expect(button('Installieren')).toBeTruthy();
  });

  it('is shown on the second visit (mobile)', async () => {
    await visit(0, { platform: 'android' });
    await visit(1, { platform: 'android' });
    expect(text()).toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('renders exactly one hint (one card, one „Später“ button, one ×), on desktop and on a phone', async () => {
    for (const over of [{}, { platform: 'android' }]) {
      await visit(0, over);
      await visit(1, over);
      expect(document.querySelectorAll('aside[aria-label="App installieren"]')).toHaveLength(1);
      expect([...document.querySelectorAll('button')].filter((b) => b.textContent === 'Später')).toHaveLength(1);
      expect(document.querySelectorAll('button[aria-label="Später erinnern"]')).toHaveLength(1);
    }
  });

  it('Später hides for 14 days and shows again on day 15', async () => {
    await visit(0);
    await visit(1);
    await click(button('Später'));
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
    await visit(14);
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
    await visit(15);
    expect(text()).toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('× counts as Später', async () => {
    await visit(0);
    await visit(1);
    await click(document.querySelector('[aria-label="Später erinnern"]'));
    await visit(5);
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('Nicht mehr anzeigen hides forever', async () => {
    await visit(0);
    await visit(1);
    await click(button('Nicht mehr anzeigen'));
    await visit(400);
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('is hidden when installed (standalone or after appinstalled)', async () => {
    await visit(0);
    await visit(1, { installed: true, platform: 'standalone', method: null });
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('is hidden on Firefox desktop and on plain HTTP', async () => {
    await visit(0);
    await visit(1, { platform: 'desktop-other', method: null });
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
    await visit(2, { secure: false });
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('waits for the browser\'s install offer before showing the Installieren card', async () => {
    await visit(0);
    await visit(1, { canPrompt: false });
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('Installieren calls the deferred prompt and closes the card', async () => {
    await visit(0);
    await visit(1);
    await click(button('Installieren'));
    expect(mocks.promptInstall).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain('Kleinanzeigen Bot UI als App nutzen?');
  });

  it('iOS Safari explains the share sheet and opens the same help as the settings', async () => {
    const ios = { platform: 'ios-safari', method: 'ios-share', canPrompt: false };
    await visit(0, ios);
    await visit(1, ios);
    expect(text()).toContain('Tippe auf Teilen → „Zum Home-Bildschirm“.');
    await click(button('So geht'));
    expect(text()).toContain('Kleinanzeigen Bot UI als App installieren');
  });

  it('macOS Safari points to the Ablage menu', async () => {
    const mac = { platform: 'desktop-safari', method: 'mac-dock', canPrompt: false };
    await visit(0, mac);
    await visit(1, mac);
    expect(text()).toContain('In Safari: Ablage → „Zum Dock hinzufügen“.');
  });
});
