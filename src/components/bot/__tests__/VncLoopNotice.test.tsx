import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { VncLoopNotice } from '../VncLoopNotice';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('VncLoopNotice', () => {
  it('after the automatic reset only says what happened — no button yet', async () => {
    await act(async () => { root.render(<VncLoopNotice state="recovered" onReset={() => {}} />); });
    expect(host.textContent).toContain('Die Login-Daten wurden zurückgesetzt – bitte jetzt erneut anmelden.');
    expect(host.querySelector('button')).toBeNull();
  });

  it('when the loop came back it shows the message and „Zurücksetzen und neu starten“', async () => {
    const onReset = vi.fn();
    await act(async () => { root.render(<VncLoopNotice state="stuck" onReset={onReset} />); });
    expect(host.textContent).toContain('Kleinanzeigen-Login hängt in einer Schleife. Das Zurücksetzen hat nicht geholfen – bitte „Zurücksetzen und neu starten“ wählen.');
    const button = host.querySelector('button');
    expect(button?.textContent).toContain('Zurücksetzen und neu starten');
    await act(async () => { button?.click(); });
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('disables the button while the reset runs', async () => {
    await act(async () => { root.render(<VncLoopNotice state="stuck" busy onReset={() => {}} />); });
    expect(host.querySelector('button')?.disabled).toBe(true);
  });
});
