import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { InstallHelpModal } from '../InstallHelpModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Safari/604.1';
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

let root: Root;
let host: HTMLElement;

async function show(ua: string, touchPoints = 0, method: 'ios-share' | 'mac-dock' | 'prompt' = 'ios-share') {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touchPoints, configurable: true });
  await act(async () => { root.render(<InstallHelpModal method={method} open onClose={() => {}} />); });
}

const text = () => document.body.textContent ?? '';

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('InstallHelpModal', () => {
  it('iPhone: „Teilen“ is at the bottom (iOS 26: behind „…“)', async () => {
    await show(IPHONE_UA);
    expect(text()).toContain('unten auf „Teilen“');
    expect(text()).toContain('iOS 26');
    expect(text()).not.toContain('oben rechts');
  });

  it('iPad (also as touch „Mac“): „Teilen“ is at the top right', async () => {
    await show(IPAD_UA);
    expect(text()).toContain('oben rechts auf „Teilen“');
    expect(text()).not.toContain('unten auf');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await show(MAC_UA, 5);
    expect(text()).toContain('oben rechts auf „Teilen“');
  });

  it('a real Mac keeps the Dock steps', async () => {
    await show(MAC_UA, 0, 'mac-dock');
    expect(text()).toContain('Zum Dock hinzufügen');
  });

  it('„Verstanden“ is a 44 px touch target', async () => {
    await show(IPHONE_UA);
    const done = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Verstanden');
    expect(done?.classList.contains('touchTarget')).toBe(true);
  });
});
