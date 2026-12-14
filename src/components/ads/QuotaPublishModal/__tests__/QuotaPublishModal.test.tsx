import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { QuotaDialogPlan } from '@/lib/ads/quota-view';
import { askQuotaDialog } from '@/lib/ads/quota-dialog';

import { QuotaPublishModal, QuotaPublishHost } from '../QuotaPublishModal';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const plan = (over: Partial<QuotaDialogPlan> = {}): QuotaDialogPlan => ({
  label: 'Konsumgüter', used: 83, limit: 100, requested: 1, free: 17, price: '1,99 €',
  fetchedAt: new Date(Date.now() - 60_000).toISOString(), parts: null, partialFiles: null, offerDraft: false, startsAll: null, ...over,
});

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
const show = async (p: QuotaDialogPlan, onChoose = vi.fn()) => {
  await act(async () => { root.render(<QuotaPublishModal plan={p} onChoose={onChoose} />); });
  return onChoose;
};

describe('QuotaPublishModal', () => {
  it('shows the meter at 83 % and publishes on „Veröffentlichen“', async () => {
    const onChoose = await show(plan());
    expect(dialog()?.getAttribute('aria-label')).toBe('Kontingent zu 83 % genutzt');
    expect(dialog()?.textContent).toContain('83 von 100');
    expect(dialog()?.textContent).toContain('genutzt 83');
    expect(dialog()?.textContent).toContain('diese Anzeige 1');
    expect(dialog()?.textContent).toContain('danach frei 16');
    expect(dialog()?.textContent).toContain('Nach dieser Anzeige sind noch 16 kostenlos. Ab der 101. neuen Anzeige in 30 Tagen verlangt Kleinanzeigen 1,99 € pro Anzeige.');
    expect(dialog()?.textContent).toContain('Laut Kleinanzeigen, Stand vor 1 Min.');
    expect(buttons()).toEqual(['Abbrechen', 'Veröffentlichen']);
    await press('Veröffentlichen');
    expect(onChoose).toHaveBeenCalledWith('publish');
  });

  it('names how many are free and how many would cost when the run crosses 100 %', async () => {
    const onChoose = await show(plan({ used: 97, requested: 8, free: 3 }));
    expect(dialog()?.getAttribute('aria-label')).toBe('Nur noch 3 kostenlose Anzeigen');
    expect(dialog()?.textContent).toContain('Es sollen 8 neue Anzeigen veröffentlicht werden. 3 sind noch kostenlos, für 5 würde Kleinanzeigen je 1,99 € verlangen.');
    expect(dialog()?.textContent).toContain('würde kosten 5');
    expect(buttons()).toEqual(['Abbrechen', 'Rest einreihen']);
    expect(dialog()?.textContent).toContain('Freie Plätze starten jetzt, der Rest wartet, bis Kleinanzeigen wieder Platz meldet.');
    await press('Rest einreihen');
    expect(onChoose).toHaveBeenCalledWith('all');
  });

  it('names the ads of other categories that stay in a partial run', async () => {
    const onChoose = await show(plan({ used: 97, requested: 8, free: 3, partialFiles: ['a', 'b', 'c', 'x'] }));
    expect(buttons()).toEqual(['Abbrechen', 'Rest einreihen', '3 veröffentlichen (+1)']);
    expect(dialog()?.textContent).toContain('startet die ersten 3 Konsumgüter-Anzeigen und alle anderen');
    await press('3 veröffentlichen (+1)');
    expect(onChoose).toHaveBeenLastCalledWith('partial');
  });

  it('does not re-run the focus handling when the age text ticks (stable close handler)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    await show(plan());
    (document.querySelectorAll('[class*="footer"] button')[0] as HTMLElement).focus();
    const focused = document.activeElement;
    await act(async () => { vi.advanceTimersByTime(31_000); });
    expect(document.activeElement).toBe(focused);
    vi.useRealTimers();
  });

  it('offers „N veröffentlichen“ (partial) and „Rest einreihen“ when a partial publish is possible', async () => {
    const onChoose = await show(plan({ used: 97, requested: 8, free: 3, partialFiles: ['a', 'b', 'c'] }));
    expect(buttons()).toEqual(['Abbrechen', 'Rest einreihen', '3 veröffentlichen']);
    await press('3 veröffentlichen');
    expect(onChoose).toHaveBeenLastCalledWith('partial');
    await press('Rest einreihen');
    expect(onChoose).toHaveBeenLastCalledWith('all');
    await press('Abbrechen');
    expect(onChoose).toHaveBeenLastCalledWith('cancel');
  });

  it('says „Limit erreicht“ at 100 % with „Rest einreihen“ and, from the form, „Als Entwurf speichern“', async () => {
    const onChoose = await show(plan({ used: 100, free: 0, offerDraft: true }));
    expect(dialog()?.getAttribute('aria-label')).toBe('Limit erreicht');
    expect(dialog()?.textContent).toContain('alle kostenlosen Anzeigen genutzt');
    expect(dialog()?.textContent).toContain('Jede neue Anzeige in Konsumgüter kostet gerade 1,99 €. Der Bot bezahlt nicht, deshalb wird nicht veröffentlicht.');
    expect(buttons()).toEqual(['Abbrechen', 'Rest einreihen', 'Als Entwurf speichern']);
    await press('Als Entwurf speichern');
    expect(onChoose).toHaveBeenLastCalledWith('draft');
    await press('Rest einreihen');
    expect(onChoose).toHaveBeenLastCalledWith('all');
  });

  it('offers no draft button where the ad is already a saved file (bulk, menu, bot commands)', async () => {
    await show(plan({ used: 100, free: 0, offerDraft: false }));
    expect(buttons()).toEqual(['Abbrechen', 'Rest einreihen']);
  });

  describe('while the publish protection is off (nothing is queued)', () => {
    it('„Limit erreicht“ offers „Trotzdem versuchen“ and says what it starts', async () => {
      const onChoose = await show(plan({ used: 100, free: 0, startsAll: 4, queueRest: false }));
      expect(buttons()).toEqual(['Abbrechen', 'Trotzdem versuchen']);
      expect(dialog()?.textContent).toContain('„Trotzdem versuchen“ startet alle 4 neuen Anzeigen deines Workspaces.');
      expect(dialog()?.textContent).not.toContain('einreihen');
      await press('Trotzdem versuchen');
      expect(onChoose).toHaveBeenCalledWith('all');
    });

    it('crossing the limit: „Trotzdem alle“ next to the partial publish, and the rest fails at Kleinanzeigen', async () => {
      const onChoose = await show(plan({ used: 97, requested: 8, free: 3, partialFiles: ['a', 'b', 'c'], queueRest: false }));
      expect(buttons()).toEqual(['Abbrechen', 'Trotzdem alle', '3 veröffentlichen']);
      expect(dialog()?.textContent).toContain('bei „Trotzdem alle“ scheitern die übrigen 5 bei Kleinanzeigen und bleiben unveröffentlicht.');
      await press('Trotzdem alle');
      expect(onChoose).toHaveBeenLastCalledWith('all');
    });

    it('crossing the limit without a partial publish: „Trotzdem versuchen“', async () => {
      await show(plan({ used: 97, requested: 8, free: 3, queueRest: false }));
      expect(buttons()).toEqual(['Abbrechen', 'Trotzdem versuchen']);
      expect(dialog()?.textContent).toContain('bei „Trotzdem versuchen“ scheitern die übrigen 5 bei Kleinanzeigen und bleiben unveröffentlicht.');
    });
  });

  it('names the buckets of a summed count in the source note', async () => {
    await show(plan({ label: 'Waren & Fahrzeugzubehör', used: 100, free: 0, parts: 'Waren 96 + Fahrzeugzubehör 4' }));
    expect(dialog()?.textContent).toContain('Waren & Fahrzeugzubehör · neue Anzeigen in 30 Tagen');
    expect(dialog()?.textContent).toContain('Laut Kleinanzeigen (Waren 96 + Fahrzeugzubehör 4), Stand vor 1 Min.');
  });

  // queue-the-rest on a run of all new ads queues every one of them: say how many, so it is no surprise.
  it('says how many new ads „Rest einreihen“ takes at 100 %', async () => {
    await show(plan({ used: 100, free: 0, startsAll: 4 }));
    expect(dialog()?.textContent).toContain('„Rest einreihen“ nimmt alle 4 neuen Anzeigen');
  });

  it('uses the singular for one new ad and says nothing for runs of other selectors', async () => {
    await show(plan({ used: 100, free: 0, startsAll: 1 }));
    expect(dialog()?.textContent).toContain('„Rest einreihen“ nimmt die eine neue Anzeige');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await show(plan({ used: 100, free: 0, startsAll: null }));
    expect(dialog()?.textContent).not.toContain('nimmt');
  });

  it('closes as „cancel“ on the × button and on ESC', async () => {
    const onChoose = await show(plan());
    await act(async () => { (document.querySelector('[aria-label="Schließen"]') as HTMLElement).click(); });
    expect(onChoose).toHaveBeenLastCalledWith('cancel');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onChoose).toHaveBeenCalledTimes(2);
  });

  it('shows no price and no age it does not have', async () => {
    await show(plan({ used: 100, free: 0, price: null, fetchedAt: null }));
    expect(dialog()?.textContent).toContain('kostet gerade eine Gebühr');
    expect(dialog()?.textContent).not.toContain('Stand');
  });
});

describe('QuotaPublishHost', () => {
  it('shows what an entry point asked for and hands the choice back; a second request waits its turn', async () => {
    await act(async () => { root.render(<QuotaPublishHost />); });
    expect(dialog()).toBeNull();
    let first: string | undefined;
    let second: string | undefined;
    await act(async () => {
      askQuotaDialog(plan({ used: 100, free: 0 })).then((c) => { first = c; });
      askQuotaDialog(plan()).then((c) => { second = c; });
    });
    expect(dialog()?.getAttribute('aria-label')).toBe('Limit erreicht');
    await press('Abbrechen');
    expect(first).toBe('cancel');
    expect(second).toBeUndefined();
    expect(dialog()?.getAttribute('aria-label')).toBe('Kontingent zu 83 % genutzt');
    await press('Veröffentlichen');
    expect(second).toBe('publish');
    expect(dialog()).toBeNull();
  });
});
