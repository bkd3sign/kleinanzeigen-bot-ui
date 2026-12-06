import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ToastProvider, useToast, type ToastOptions } from '../ToastProvider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function Trigger({ options, duration }: { options?: ToastOptions; duration?: number }) {
  const { toast } = useToast();
  return <button id="show" onClick={() => toast('info', 'Hallo', duration, options)}>show</button>;
}

const text = () => document.body.textContent ?? '';
const click = (el: Element | null) => act(async () => { (el as HTMLElement).click(); });
const advance = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

async function show(options?: ToastOptions, duration?: number) {
  await act(async () => { root.render(<ToastProvider><Trigger options={options} duration={duration} /></ToastProvider>); });
  await click(document.getElementById('show'));
}

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('ToastProvider', () => {
  it('auto-dismisses a normal toast', async () => {
    await show();
    expect(text()).toContain('Hallo');
    await advance(4400);
    expect(text()).not.toContain('Hallo');
  });

  it('sticky toast stays until action or close', async () => {
    const onClick = vi.fn();
    await show({ sticky: true, action: { label: 'Neu laden', onClick } }, 1000);
    await advance(60000);
    expect(text()).toContain('Hallo');
    const action = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Neu laden') ?? null;
    await click(action);
    expect(onClick).toHaveBeenCalledTimes(1);
    // The action does not dismiss by itself (a cancelled leave prompt keeps the toast).
    expect(text()).toContain('Hallo');
    await click(document.querySelector('[aria-label="Dismiss"]'));
    await advance(400);
    expect(text()).not.toContain('Hallo');
  });

  it('shows no countdown bar for a sticky toast', async () => {
    await show({ sticky: true });
    await advance(50);
    expect(document.querySelector('[class*="progress"]')).toBeNull();
  });
});
