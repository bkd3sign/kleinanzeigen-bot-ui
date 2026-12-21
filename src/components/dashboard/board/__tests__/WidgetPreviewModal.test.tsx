import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Layout, WidgetSize } from '@/lib/dashboard/widget-types';
import type { DashboardEditor } from '@/hooks/useDashboardEditor';

const { state, dataHook } = vi.hoisted(() => ({
  state: { layout: [] as Layout, change: vi.fn() },
  dataHook: vi.fn(),
}));
vi.mock('@/hooks/useDashboardData', () => ({
  useDashboardData: () => {
    dataHook();
    return { data: { ads: [], stats: undefined, counted: { counted: [], uncounted: [] }, plan: [], adNames: {} }, isLoading: false };
  },
}));
vi.mock('@/hooks/useIsWide', () => ({ useIsWide: () => true }));
vi.mock('@/components/dashboard/widgets/registry', () => {
  const hero = {
    title: 'Verkaufswert', category: 'overview', family: 'hero', defaultSize: 'm',
    description: 'Summe der Preise.', helps: 'Den Gesamtwert sehen.', data: ['ads', 'ad-stats/current'],
  };
  const widgets = [
    {
      ...hero, id: 'hero', look: 'bars', lookLabel: 'Balken', sizes: ['s', 'm', 'l'],
      sizeNotes: { s: 'Kompakt als 2 × 2.', m: 'Wert mit Text.', l: 'Alles in einer Reihe.' },
      Component: ({ size }: { size: string }) => <p>{`Karte in ${size} (bars)`}</p>,
    },
    {
      ...hero, id: 'hero-figures', look: 'figures', lookLabel: 'Zahlen', sizes: ['m', 'l'],
      sizeNotes: { m: 'Zahlen mit Text.', l: 'Zahlen in einer Reihe.' },
      Component: ({ size }: { size: string }) => <p>{`Karte in ${size} (figures)`}</p>,
    },
    {
      id: 'quota', family: 'quota', look: 'default', lookLabel: 'Standard', title: 'Kontingent', category: 'account', sizes: ['s', 'm'], defaultSize: 's',
      description: 'Verbrauchte Anzeigen.', helps: 'Das Limit im Blick behalten.', data: ['quota/current'],
      sizeNotes: { s: 'Eine Zahl und ein Balken.', m: 'Eimer als Zeilen.' },
      Component: ({ size }: { size: string }) => <p>{`Karte in ${size}`}</p>,
    },
  ];
  return { WIDGETS: widgets, getWidget: (id: string) => widgets.find((w) => w.id === id) };
});

import { WidgetBoard } from '../WidgetBoard';
import { WidgetPreviewModal } from '../WidgetPreviewModal';
import type { DashboardData } from '../../widgets/types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
/** The board in edit mode on `state.layout`; every draft change lands in `state.change`. */
const editor = (): DashboardEditor => ({
  layout: state.layout, unseen: [], isLoading: false, isError: false, editing: true, dirty: false, isSaving: false,
  start: vi.fn(), change: state.change, finish: vi.fn(), resetToDefault: vi.fn(),
});
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const sizeButtons = (scope: ParentNode) => [...scope.querySelectorAll('[role="group"] button')].map((b) => b.textContent);

beforeEach(() => {
  state.layout = [{ id: 'hero', size: 'm' }];
  state.change.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const DATA = { ads: [], stats: undefined, counted: { counted: [], uncounted: [] }, plan: [], adNames: {} } as unknown as DashboardData;

/** Modal opened by a parent that closes it again, like the board does. */
function Harness({ size, onConfirm }: { size: WidgetSize; onConfirm?: (id: string, size: WidgetSize) => void }) {
  const [id, setId] = useState<string | null>('quota');
  return <WidgetPreviewModal widgetId={id} size={size} data={DATA} onClose={() => setId(null)} onConfirm={onConfirm} />;
}
const button = (scope: ParentNode, text: string) => [...scope.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;

describe('WidgetPreviewModal', () => {
  it('ⓘ opens the preview with description, helps and data sources', async () => {
    await act(async () => { root.render(<WidgetBoard editor={editor()} />); });
    expect(dialog()).toBeNull();

    await click(host.querySelector('[aria-label="Vorschau und Erklärung zu Verkaufswert"]'));

    const modal = dialog();
    expect(modal).not.toBeNull();
    expect(modal?.getAttribute('aria-label')).toBe('Verkaufswert');
    const text = modal?.textContent ?? '';
    for (const part of ['Zeigt', 'Summe der Preise.', 'Hilft bei', 'Den Gesamtwert sehen.', 'Datenquelle', 'Anzeigen', 'Statistik', 'Aktualisiert', 'Größen', 'S – ⅓ Breite']) {
      expect(text).toContain(part);
    }
    // Opened from a placed widget: it starts at the size on the board, the real widget renders at it
    expect(text).toContain('Karte in m');
    expect(button(modal as HTMLElement, 'Größe übernehmen')?.disabled).toBe(true);
  });

  it('applies the chosen size to a placed widget', async () => {
    await act(async () => { root.render(<WidgetBoard editor={editor()} />); });
    await click(host.querySelector('[aria-label="Vorschau und Erklärung zu Verkaufswert"]'));
    const modal = dialog() as HTMLElement;
    await click([...modal.querySelectorAll('[role="group"] button')].find((b) => b.textContent === 'S'));
    await click(button(modal, 'Größe übernehmen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero', size: 's' }]);
  });

  it("the size switch offers only the widget's sizes and shows that size's sizeNotes sentence", async () => {
    await act(async () => { root.render(<Harness size="s" />); });
    const modal = dialog() as HTMLElement;
    const sizes = [...modal.querySelectorAll<HTMLButtonElement>('[role="group"] button')];
    expect(sizes.map((b) => [b.textContent, b.disabled])).toEqual([['S', false], ['M', false], ['L', true]]);
    expect(modal.textContent).toContain('Eine Zahl und ein Balken.');
    expect(modal.textContent).toContain('Karte in s');

    await click(sizes[1]);
    expect(modal.textContent).toContain('Eimer als Zeilen.');
    expect(modal.textContent).not.toContain('Eine Zahl und ein Balken.');
    expect(modal.textContent).toContain('Karte in m');
    expect(sizes[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('offers to add the widget at the shown size', async () => {
    const onConfirm = vi.fn();
    await act(async () => { root.render(<Harness size="s" onConfirm={onConfirm} />); });
    const modal = dialog() as HTMLElement;
    await click([...modal.querySelectorAll('[role="group"] button')].find((b) => b.textContent === 'M'));
    await click(button(modal, 'Hinzufügen (M)'));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('quota', 'm');
  });

  it('Esc closes it', async () => {
    await act(async () => { root.render(<Harness size="s" />); });
    expect(dialog()).not.toBeNull();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(dialog()).toBeNull();
  });

  it('takes the dashboard data from its parent instead of computing it again', async () => {
    dataHook.mockClear();
    await act(async () => { root.render(<Harness size="s" />); });
    expect(dialog()?.textContent).toContain('Karte in s');
    expect(dataHook).not.toHaveBeenCalled();
  });
});

describe('WidgetPreviewModal looks', () => {
  const lookButtons = (modal: HTMLElement) => [...(modal.querySelector('[aria-label="Darstellung der Vorschau"]')?.querySelectorAll('button') ?? [])];
  const openFromBoard = async () => {
    await act(async () => { root.render(<WidgetBoard editor={editor()} />); });
    await click(host.querySelector('[aria-label="Vorschau und Erklärung zu Verkaufswert"]'));
    return dialog() as HTMLElement;
  };

  it('lists the looks of the family, previews the chosen one and describes it per size', async () => {
    const modal = await openFromBoard();
    expect(lookButtons(modal).map((b) => [b.textContent, b.getAttribute('aria-label')])).toEqual([
      ['V1 Balken', 'Darstellung 1: Balken'],
      ['V2 Zahlen', 'Darstellung 2: Zahlen'],
    ]);
    expect(modal.textContent).toContain('Karte in m (bars)');
    expect(modal.textContent).toContain('Wert mit Text.');
    expect(modal.textContent).toContain('V1 Balken · V2 Zahlen');

    await click(lookButtons(modal)[1]);
    expect(modal.textContent).toContain('Karte in m (figures)');
    expect(modal.textContent).toContain('Zahlen mit Text.');
    expect(modal.querySelector('[data-preview-widget="hero-figures"]')).not.toBeNull();
  });

  it('shows no look switch and no „Darstellungen“ fact for a family of one', async () => {
    await act(async () => { root.render(<Harness size="s" />); });
    const modal = dialog() as HTMLElement;
    expect(lookButtons(modal)).toEqual([]);
    expect(modal.textContent).not.toContain('Darstellungen');
  });

  it('switches a placed widget to the chosen look', async () => {
    const modal = await openFromBoard();
    expect(button(modal, 'Größe übernehmen')?.disabled).toBe(true);
    await click(lookButtons(modal)[1]);
    expect(button(modal, 'Darstellung übernehmen')?.disabled).toBe(false);
    await click(button(modal, 'Darstellung übernehmen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero-figures', size: 'm' }]);
  });

  it('starts at the look placed on the board', async () => {
    state.layout = [{ id: 'hero-figures', size: 'm' }];
    const modal = await openFromBoard();
    expect(modal.textContent).toContain('Karte in m (figures)');
    expect(lookButtons(modal)[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('onConfirm receives the chosen look and size', async () => {
    const onConfirm = vi.fn();
    function Open() {
      const [id, setId] = useState<string | null>('hero');
      return <WidgetPreviewModal widgetId={id} size="s" data={DATA} onClose={() => setId(null)} onConfirm={onConfirm} />;
    }
    await act(async () => { root.render(<Open />); });
    const modal = dialog() as HTMLElement;
    await click(lookButtons(modal)[1]);
    await click(button(modal, 'Hinzufügen (M)'));
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('hero-figures', 'm');
  });

  it('disables the sizes the chosen look does not offer and moves the preview to the nearest one', async () => {
    function Open() {
      const [id, setId] = useState<string | null>('hero');
      return <WidgetPreviewModal widgetId={id} size="s" data={DATA} onClose={() => setId(null)} />;
    }
    await act(async () => { root.render(<Open />); });
    const modal = dialog() as HTMLElement;
    const sizeGroup = () => [...modal.querySelectorAll<HTMLButtonElement>('[aria-label="Größe der Vorschau"] button')];
    expect(sizeGroup().map((b) => b.disabled)).toEqual([false, false, false]);
    expect(modal.textContent).toContain('Karte in s (bars)');

    await click(lookButtons(modal)[1]);
    expect(sizeGroup().map((b) => b.disabled)).toEqual([true, false, false]);
    expect(modal.textContent).toContain('Karte in m (figures)');
  });

  it('confirms the moved size together with the look', async () => {
    state.layout = [{ id: 'hero', size: 's' }];
    const modal = await openFromBoard();
    await click(lookButtons(modal)[1]);
    await click(button(modal, 'Darstellung übernehmen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero-figures', size: 'm' }]);
  });

  it('from the library a family on the board opens at its placed look and switches it, never adds a second look', async () => {
    state.layout = [{ id: 'quota', size: 's' }, { id: 'hero-figures', size: 'l' }];
    await act(async () => { root.render(<WidgetBoard editor={editor()} />); });
    const libraryCard = document.querySelector('[data-library-widget="hero"]') as HTMLElement;
    await click(button(libraryCard, 'Vorschau & Erklärung'));
    const modal = dialog() as HTMLElement;
    expect(modal.textContent).toContain('Karte in l (figures)');
    expect(button(modal, 'Größe übernehmen')?.disabled).toBe(true);
    await click(lookButtons(modal)[0]);
    await click(button(modal, 'Darstellung übernehmen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 's' }, { id: 'hero', size: 'l' }]);
  });

  it('from the library a family not on the board is added with the chosen look', async () => {
    state.layout = [{ id: 'quota', size: 's' }];
    await act(async () => { root.render(<WidgetBoard editor={editor()} />); });
    const libraryCard = document.querySelector('[data-library-widget="hero"]') as HTMLElement;
    await click(button(libraryCard, 'Vorschau & Erklärung'));
    const modal = dialog() as HTMLElement;
    await click(lookButtons(modal)[1]);
    await click(button(modal, 'Hinzufügen (M)'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 's' }, { id: 'hero-figures', size: 'm' }]);
  });
});
