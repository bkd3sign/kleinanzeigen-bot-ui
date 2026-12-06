import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ haptic: vi.fn() }));
vi.mock('@/lib/pwa/haptics', () => ({ haptic: mocks.haptic }));

import { ToastProvider, useToast } from '../ToastProvider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function Trigger() {
  const { toast } = useToast();
  return (
    <>
      <button id="ok" onClick={() => toast('success', 'Gespeichert')}>ok</button>
      <button id="err" onClick={() => toast('error', 'Fehler')}>err</button>
      <button id="info" onClick={() => toast('info', 'Hinweis')}>info</button>
    </>
  );
}

const click = (id: string) => act(async () => { document.getElementById(id)!.click(); });

beforeEach(async () => {
  mocks.haptic.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<ToastProvider><Trigger /></ToastProvider>); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('ToastProvider haptics', () => {
  it('vibrates for success and error toasts, not for info', async () => {
    await click('ok');
    await click('err');
    await click('info');
    expect(mocks.haptic.mock.calls).toEqual([['success'], ['error']]);
  });
});
