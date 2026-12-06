import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { showTypedConfirm } from '../Modal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PHRASE = 'ALLE LÖSCHEN';

const confirmButton = () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Alle löschen') as HTMLButtonElement;
const field = () => document.querySelector('[role="dialog"] input') as HTMLInputElement;

/** Type like a user: React reads the value through the native setter and an input event. */
function type(value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(field(), value);
  field().dispatchEvent(new Event('input', { bubbles: true }));
}

/** Open the dialog; the answer is wrapped, because an async function would wait for a returned promise. */
async function open(): Promise<{ answer: Promise<boolean> }> {
  let answer!: Promise<boolean>;
  await act(async () => {
    answer = showTypedConfirm({ title: 'Alle Online-Anzeigen löschen?', message: 'Löscht alles.', phrase: PHRASE, confirmText: 'Alle löschen' });
  });
  return { answer };
}

afterEach(async () => {
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  document.body.replaceChildren();
});

describe('showTypedConfirm', () => {
  it('keeps the confirm button disabled until the exact phrase is typed, then resolves true', async () => {
    const { answer } = await open();
    expect(confirmButton().disabled).toBe(true);
    await act(async () => { type('alle löschen'); });
    expect(confirmButton().disabled).toBe(true);
    await act(async () => { type(PHRASE); });
    expect(confirmButton().disabled).toBe(false);
    await act(async () => { confirmButton().click(); });
    await expect(answer).resolves.toBe(true);
  });

  it('resolves false on Escape', async () => {
    const { answer } = await open();
    await act(async () => { type(PHRASE); });
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await expect(answer).resolves.toBe(false);
  });

  it('ignores Enter until the phrase matches', async () => {
    const { answer } = await open();
    let settled = false;
    void answer.then(() => { settled = true; });
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(settled).toBe(false);
    await act(async () => { type(PHRASE); });
    await act(async () => { field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await expect(answer).resolves.toBe(true);
  });
});
