import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { WidgetErrorBoundary } from '../WidgetErrorBoundary';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mounts = vi.fn();

function Child({ fail }: { fail: boolean }) {
  useEffect(() => { mounts(); }, []);
  if (fail) throw new Error('boom');
  return <p>fine</p>;
}

let root: Root;
let host: HTMLElement;
const render = (fail: boolean, resetKey: string) => act(async () => {
  root.render(<WidgetErrorBoundary title="Karte" resetKey={resetKey}><Child fail={fail} /></WidgetErrorBoundary>);
});

beforeEach(() => {
  mounts.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('WidgetErrorBoundary', () => {
  it('shows the title card after a failure and stays there while the reset key is unchanged', async () => {
    await render(true, 'm');
    expect(host.textContent).toContain('Karte konnte nicht angezeigt werden');
    await render(false, 'm');
    expect(host.textContent).toContain('Karte konnte nicht angezeigt werden');
  });

  it('renders the children again when the reset key changes', async () => {
    await render(true, 's');
    await render(false, 'm');
    expect(host.textContent).toBe('fine');
  });

  it('does not remount a healthy child when the reset key changes', async () => {
    await render(false, 's');
    await render(false, 'm');
    expect(mounts).toHaveBeenCalledOnce();
  });
});
