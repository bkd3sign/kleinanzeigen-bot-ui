import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const toast = vi.fn();
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<object>()), useToast: () => ({ toast }) }));

import { TerminalCopyButton } from '../TerminalCopyButton';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const writeText = vi.fn(async () => {});

beforeEach(() => {
  toast.mockReset();
  writeText.mockClear();
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  Reflect.deleteProperty(navigator, 'clipboard');
});

const show = (node: React.ReactNode) => act(async () => { root.render(node); });
const press = (key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) =>
  act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })); });

describe('TerminalCopyButton', () => {
  it('copies all lines joined by newlines and confirms with a toast', async () => {
    await show(<TerminalCopyButton lines={['a', 'b']} doneText="Job-Ausgabe kopiert" title="t" />);
    await act(async () => { host.querySelector('button')!.click(); });
    expect(writeText).toHaveBeenCalledWith('a\nb');
    expect(toast).toHaveBeenCalledWith('success', 'Job-Ausgabe kopiert');
  });

  it('says there is nothing to copy for an empty output', async () => {
    await show(<TerminalCopyButton lines={[]} doneText="x" title="t" />);
    await act(async () => { host.querySelector('button')!.click(); });
    expect(writeText).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('error', 'Keine Ausgabe zum Kopieren vorhanden');
  });

  it('reports a failure when no clipboard route works', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    Object.assign(document, { execCommand: () => false });
    await show(<TerminalCopyButton lines={['a']} doneText="x" title="t" />);
    await act(async () => { host.querySelector('button')!.click(); });
    expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('Kopieren nicht möglich'));
  });

  it('copies on the C key only with the shortcut, not in fields or with modifiers', async () => {
    await show(<TerminalCopyButton lines={['a']} doneText="x" title="t" />);
    await press('c');
    expect(writeText).not.toHaveBeenCalled();

    await show(<div role="dialog"><TerminalCopyButton lines={['a']} doneText="x" title="t" shortcut /><input /></div>);
    await press('c', host.querySelector('input')!);
    await press('c', document.body, { metaKey: true });
    expect(writeText).not.toHaveBeenCalled();
    await press('C', host.querySelector('button')!);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('copies with the focus on the page body while its dialog is the top-most one', async () => {
    await show(<div role="dialog"><TerminalCopyButton lines={['a']} doneText="x" title="t" shortcut /></div>);
    await press('c', document.body);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('ignores C typed in a dialog opened over this one', async () => {
    await show(<div role="dialog"><TerminalCopyButton lines={['a']} doneText="x" title="t" shortcut /></div>);

    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    const overlayButton = document.createElement('button');
    overlay.append(overlayButton);
    document.body.append(overlay);
    try {
      await press('c', overlayButton);
      expect(writeText).not.toHaveBeenCalled();
    } finally {
      overlay.remove();
    }
    // The overlay gone, our dialog is the top-most one again: the key works once more
    await press('c', host.querySelector('button')!);
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});
