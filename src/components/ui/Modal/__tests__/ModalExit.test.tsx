import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Modal } from '../Modal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const onCloseSpy = vi.fn();

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button id="trigger" onClick={() => setOpen(true)}>open</button>
      <Modal open={open} onClose={() => { onCloseSpy(); setOpen(false); }} title="Dialog">
        <input id="field" />
      </Modal>
    </>
  );
}

const dialog = () => document.querySelector('[role="dialog"]');

beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onCloseSpy.mockClear();
  await act(async () => { root.render(<Harness />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

describe('Modal exit', () => {
  it('runs onClose at once and returns focus while the closing dialog is still mounted', async () => {
    Reflect.set(Element.prototype, 'animate', vi.fn());
    const trigger = document.getElementById('trigger') as HTMLButtonElement;
    trigger.focus();
    await act(async () => { trigger.click(); });
    expect(dialog()).not.toBeNull();
    expect(dialog()?.getAttribute('aria-hidden')).toBeNull();

    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
    expect(dialog()).not.toBeNull();
    expect(dialog()?.getAttribute('aria-hidden')).toBe('true');
  });

  it('unmounts at once without animation support', async () => {
    const trigger = document.getElementById('trigger') as HTMLButtonElement;
    await act(async () => { trigger.click(); });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('clears the swipe-close offset when reopened during the exit', async () => {
    Reflect.set(Element.prototype, 'animate', vi.fn());
    const trigger = document.getElementById('trigger') as HTMLButtonElement;
    await act(async () => { trigger.click(); });
    const content = dialog()?.children[1] as HTMLElement;
    // What a swipe-close leaves on the sheet before onClose runs
    content.style.transform = 'translateY(100%)';
    content.style.transition = 'transform 200ms';
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()?.getAttribute('aria-hidden')).toBe('true');

    await act(async () => { trigger.click(); });

    expect(dialog()?.getAttribute('aria-hidden')).toBeNull();
    expect((dialog()?.children[1] as HTMLElement).style.transform).toBe('');
    expect((dialog()?.children[1] as HTMLElement).style.transition).toBe('');
  });
});
