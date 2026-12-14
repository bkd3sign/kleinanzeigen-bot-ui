import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { askFeeDialog, type FeeDialogPlan } from '@/lib/ads/fee-dialog';

import { FeePublishModal, FeePublishHost } from '../FeePublishModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const row = (file: string) => ({ file, title: `Anzeige ${file}`, price: '9,99 €', text: 'kostet Geld' });
const plan = (over: Partial<FeeDialogPlan> = {}): FeeDialogPlan => ({ kind: 'publish', rows: [row('a')], partialFiles: null, offerDraft: false, ...over });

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
  document.body.innerHTML = '';
});

const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement | null;
const buttons = () => [...(dialog()?.querySelectorAll('footer button, [class*="footer"] button') ?? [])].map((b) => b.textContent);
const press = async (label: string) => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label);
  if (!b) throw new Error(`no button „${label}“ in ${buttons().join(' | ')}`);
  await act(async () => { b.click(); });
};
const show = async (p: FeeDialogPlan, onChoose = vi.fn()) => {
  await act(async () => { root.render(<FeePublishModal plan={p} onChoose={onChoose} />); });
  return onChoose;
};

describe('FeePublishModal button order', () => {
  it('with a partial run: Abbrechen · Trotzdem alle · „N kostenlose veröffentlichen“ (the quota dialog\'s crossing order)', async () => {
    const onChoose = await show(plan({ rows: [row('a'), row('b')], partialFiles: ['c', 'd', 'e'] }));
    expect(buttons()).toEqual(['Abbrechen', 'Trotzdem alle', '3 kostenlose veröffentlichen']);
    await press('3 kostenlose veröffentlichen');
    expect(onChoose).toHaveBeenLastCalledWith('partial');
    await press('Trotzdem alle');
    expect(onChoose).toHaveBeenLastCalledWith('all');
    await press('Abbrechen');
    expect(onChoose).toHaveBeenLastCalledWith('cancel');
  });

  it('without a partial run: Abbrechen first, then „Trotzdem versuchen“ as the step that goes on', async () => {
    const onChoose = await show(plan());
    expect(buttons()).toEqual(['Abbrechen', 'Trotzdem versuchen']);
    await press('Trotzdem versuchen');
    expect(onChoose).toHaveBeenLastCalledWith('all');
  });

  it('adds „Als Entwurf speichern“ last where the ad is saved already', async () => {
    const onChoose = await show(plan({ offerDraft: true }));
    expect(buttons()).toEqual(['Abbrechen', 'Trotzdem versuchen', 'Als Entwurf speichern']);
    await press('Als Entwurf speichern');
    expect(onChoose).toHaveBeenLastCalledWith('draft');
  });
});

describe('FeePublishModal content', () => {
  it('lists the paid ads with their price and reason', async () => {
    await show(plan({ rows: [row('a'), row('b')] }));
    expect(dialog()?.textContent).toContain('2 Anzeigen kosten Geld');
    expect(dialog()?.textContent).toContain('Anzeige a');
    expect(dialog()?.textContent).toContain('Anzeige b');
    expect(dialog()?.textContent).toContain('9,99 €');
    expect(dialog()?.textContent).toContain('kostet Geld');
  });

  it('names a paid other draft as such when the form\'s own ad is free', async () => {
    await show(plan({ otherDraft: true, partialFiles: ['own'] }));
    expect(dialog()?.textContent).toContain('Ein weiterer Entwurf kostet Geld');
    expect(dialog()?.textContent).not.toContain('Diese Anzeige kostet Geld');
  });
});

describe('FeePublishModal closing', () => {
  it('closes as „cancel“ on the × button and on ESC', async () => {
    const onChoose = await show(plan());
    await act(async () => { (document.querySelector('[aria-label="Schließen"]') as HTMLElement).click(); });
    expect(onChoose).toHaveBeenLastCalledWith('cancel');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onChoose).toHaveBeenCalledTimes(2);
    expect(onChoose).toHaveBeenLastCalledWith('cancel');
  });
});

describe('FeePublishHost', () => {
  it('shows what an entry point asked for and hands the choice back; a second request waits its turn', async () => {
    await act(async () => { root.render(<FeePublishHost />); });
    expect(dialog()).toBeNull();
    let first: string | undefined;
    let second: string | undefined;
    await act(async () => {
      askFeeDialog(plan()).then((c) => { first = c; });
      askFeeDialog(plan({ rows: [row('x'), row('y')] })).then((c) => { second = c; });
    });
    expect(dialog()?.textContent).toContain('Diese Anzeige kostet Geld');
    await press('Abbrechen');
    expect(first).toBe('cancel');
    expect(second).toBeUndefined();
    expect(dialog()?.textContent).toContain('2 Anzeigen kosten Geld');
    await press('Trotzdem versuchen');
    expect(second).toBe('all');
    expect(dialog()).toBeNull();
  });
});
