import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_LAYOUT } from '@/lib/dashboard/widget-meta';
import type { Layout } from '@/lib/dashboard/widget-types';
import type { DashboardEditor } from '@/hooks/useDashboardEditor';

const { state } = vi.hoisted(() => ({
  state: {
    layout: [] as Layout,
    layoutLoading: false,
    layoutError: false,
    dataLoading: false,
    wide: true,
    saving: false,
    unseen: [] as string[],
    change: vi.fn(),
    start: vi.fn(),
    finish: vi.fn(),
    resetToDefault: vi.fn(),
    confirm: vi.fn(),
  },
}));
vi.mock('@/hooks/useDashboardData', () => ({
  useDashboardData: () => ({ data: { ads: [], stats: undefined, counted: { counted: [], uncounted: [] }, plan: [], adNames: {} }, isLoading: state.dataLoading }),
}));
vi.mock('@/hooks/useIsWide', () => ({ useIsWide: () => state.wide }));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  showConfirm: state.confirm,
}));
vi.mock('@/components/dashboard/widgets/registry', () => {
  interface Look { family: string; look: string; lookLabel: string }
  const card = (id: string, title: string, category: string, sizes = ['s', 'm', 'l'], look?: Look) => ({
    id, title, sizes, category,
    family: look?.family ?? id,
    look: look?.look ?? 'default',
    lookLabel: look?.lookLabel ?? 'Standard',
    defaultSize: sizes.includes('m') ? 'm' : sizes[0],
    description: `${title} auf einen Blick.`,
    helps: `${title} hilft.`,
    sizeNotes: Object.fromEntries(sizes.map((s) => [s, `${title} in ${s}.`])),
    data: ['ads'],
    Component: ({ size }: { size: string }) => {
      if (id === 'broken' || (id === 'fragile' && size === 's')) throw new Error('boom');
      return <p data-look={look?.look}>{`${title} ${size}`}</p>;
    },
  });
  const widgets = [
    card('quota', 'Kontingent', 'account'),
    card('hero', 'Verkaufswert', 'overview', ['s', 'm', 'l'], { family: 'hero', look: 'bars', lookLabel: 'Balken' }),
    card('hero-figures', 'Verkaufswert', 'overview', ['m', 'l'], { family: 'hero', look: 'figures', lookLabel: 'Zahlen' }),
    card('broken', 'Kaputt', 'overview'),
    card('table', 'Tabelle', 'performance', ['m', 'l']),
    card('fragile', 'Empfindlich', 'overview'),
  ];
  return { WIDGETS: widgets, getWidget: (id: string) => widgets.find((w) => w.id === id) };
});

import { WidgetBoard } from '../WidgetBoard';
import { BoardEditActions } from '../BoardEditActions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
/** What the page hands to the board and the head buttons: the layout from `state`, every draft change in `state.change`. */
const editorOf = (editing: boolean): DashboardEditor => ({
  layout: state.layout, unseen: state.unseen, isLoading: state.layoutLoading, isError: state.layoutError, editing, dirty: false, isSaving: state.saving,
  start: state.start, change: state.change, finish: state.finish, resetToDefault: state.resetToDefault,
});
const render = (editing = false) => act(async () => { root.render(<WidgetBoard editor={editorOf(editing)} />); });
const cells = () => [...host.querySelectorAll<HTMLElement>('[data-widget-id]')];
const cell = (id: string) => host.querySelector<HTMLElement>(`[data-widget-id="${id}"]`) as HTMLElement;
const card = (id: string) => host.querySelector<HTMLElement>(`[data-library-widget="${id}"]`) as HTMLElement;
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`) as HTMLButtonElement;
const buttonWithText = (scope: ParentNode, text: string) => [...scope.querySelectorAll('button')].find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const fire = (el: Element, type: string, init: Record<string, unknown> = {}) => act(async () => {
  const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), init);
  el.dispatchEvent(event);
});

/** jsdom has no layout: the board is 300 px wide and its cells sit side by side, 100 px each. */
function mockCellGeometry() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = this.dataset.widgetIndex;
    const [left, width] = index === undefined ? [0, 300] : [Number(index) * 100, 100];
    return { x: left, y: 0, left, top: 0, width, height: 100, right: left + width, bottom: 100, toJSON: () => ({}) };
  });
}

beforeEach(() => {
  state.layout = [];
  state.layoutLoading = false;
  state.layoutError = false;
  state.dataLoading = false;
  state.wide = true;
  state.saving = false;
  state.unseen = [];
  state.change.mockReset();
  state.start.mockReset();
  state.finish.mockReset();
  state.resetToDefault.mockReset();
  state.confirm.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // jsdom has no scrollIntoView; a quota link scrolls through it
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('WidgetBoard', () => {
  it('renders widgets in layout order with their sizes', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }];
    await render();
    expect(cells().map((c) => [c.dataset.widgetId, c.dataset.size])).toEqual([['quota', 'm'], ['hero', 's']]);
    expect(host.textContent).toBe('Kontingent mVerkaufswert s');
  });

  it('renders the chosen size in a cell of any width', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(250);
    state.layout = [{ id: 'hero', size: 'l' }, { id: 'table', size: 'l' }];
    await render();
    expect(host.textContent).toBe('Verkaufswert lTabelle l');
    expect(cells().map((c) => c.dataset.size)).toEqual(['l', 'l']);
  });

  it('skips layout entries without a widget', async () => {
    state.layout = [{ id: 'gone', size: 's' }, { id: 'hero', size: 'm' }];
    await render();
    expect(cells().map((c) => c.dataset.widgetId)).toEqual(['hero']);
  });

  it('shows the page loader while the ads load', async () => {
    state.layout = [{ id: 'hero', size: 'm' }];
    state.dataLoading = true;
    await render();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(cells()).toHaveLength(0);
  });

  it('shows the page loader while the layout loads', async () => {
    state.layoutLoading = true;
    await render();
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('a widget that throws shows an error card and the others still render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'broken', size: 's' }, { id: 'quota', size: 's' }];
    await render();
    expect(host.textContent).toContain('Kaputt konnte nicht angezeigt werden');
    expect(host.textContent).toContain('Verkaufswert m');
    expect(host.textContent).toContain('Kontingent s');
  });

  it('view mode shows no edit controls and no library', async () => {
    state.layout = [{ id: 'hero', size: 'm' }];
    await render(false);
    expect(host.querySelector('[data-widget-library]')).toBeNull();
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('[data-drag-handle]')).toBeNull();
  });

  it('renders a stack as one cell holding both widgets, spanning the columns of the larger one', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's', stacked: true }, { id: 'table', size: 'm' }];
    await render();
    const stack = host.querySelector<HTMLElement>('[data-widget-stack]')!;
    expect([...stack.querySelectorAll<HTMLElement>('[data-widget-id]')].map((c) => c.dataset.widgetId)).toEqual(['quota', 'hero']);
    expect(stack.style.getPropertyValue('--cell-span')).toBe('6');
    expect(cell('table').parentElement?.style.getPropertyValue('--cell-span')).toBe('6');
    expect(cell('quota').style.getPropertyValue('--cell-span')).toBe('');
  });

  it('gives an M next to an S two thirds on desktops and wide tablets, halves on tablets, a widget alone a full tablet row', async () => {
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 's' }, { id: 'table', size: 'm' }];
    await render();
    const spans = (id: string) => ['--cell-span', '--cell-span-wide-tablet', '--cell-span-tablet'].map((name) => cell(id).parentElement?.style.getPropertyValue(name));
    expect(spans('hero')).toEqual(['8', '8', '6']);
    expect(spans('quota')).toEqual(['4', '4', '6']);
    expect(spans('table')).toEqual(['6', '12', '12']);
  });
});

describe('WidgetBoard families', () => {
  const looks = (id: string) => [...(cell(id).querySelector('[aria-label="Darstellung von Verkaufswert"]')?.querySelectorAll('button') ?? [])] as HTMLButtonElement[];
  const sizes = (id: string) => [...cell(id).querySelectorAll('[aria-label="Größe von Verkaufswert"] button')].map((b) => b.textContent);

  it('renders each look as a widget of its own', async () => {
    state.layout = [{ id: 'hero-figures', size: 'm' }, { id: 'quota', size: 'm' }];
    await render();
    expect(cells().map((c) => c.dataset.widgetId)).toEqual(['hero-figures', 'quota']);
    expect([...host.querySelectorAll('p[data-look]')].map((p) => p.getAttribute('data-look'))).toEqual(['figures']);
    expect(cells().map((c) => c.dataset.look)).toEqual(['figures', 'default']);
  });

  it('the first Kontingent look on the board carries the link anchor `quota`, no other widget an id', async () => {
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 'm' }];
    await render();
    expect(cells().map((c) => c.id)).toEqual(['', 'quota']);
  });

  it('the chrome lists the looks of the family and switches the widget in place', async () => {
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 'm' }];
    await render(true);
    expect(cell('quota').querySelector('[aria-label="Darstellung von Kontingent"]')).toBeNull();
    expect(looks('hero').map((b) => [b.textContent, b.getAttribute('aria-label'), b.title])).toEqual([
      ['V1', 'Darstellung 1: Balken', 'Darstellung 1: Balken'],
      ['V2', 'Darstellung 2: Zahlen', 'Darstellung 2: Zahlen'],
    ]);
    expect(looks('hero')[0].getAttribute('aria-pressed')).toBe('true');
    await click(looks('hero')[1]);
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero-figures', size: 'm' }, { id: 'quota', size: 'm' }]);
  });

  it('the chrome offers only the sizes of the look', async () => {
    state.layout = [{ id: 'hero-figures', size: 'm' }, { id: 'quota', size: 'm' }];
    await render(true);
    expect(sizes('hero-figures')).toEqual(['M', 'L']);
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 'm' }];
    await render(true);
    expect(sizes('hero')).toEqual(['S', 'M', 'L']);
  });

  it('switching to a look without the current size moves the widget to its nearest size', async () => {
    state.layout = [{ id: 'hero', size: 's' }];
    await render(true);
    await click(looks('hero')[1]);
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero-figures', size: 'm' }]);
  });

  it('the library lists only the first look of a family, with its sizes, and adds that one', async () => {
    state.layout = [{ id: 'quota', size: 'm' }];
    await render(true);
    expect(card('hero-figures')).toBeNull();
    expect([...card('hero').querySelectorAll('[aria-label="Größen"] li')].map((li) => li.textContent)).toEqual(['S', 'M', 'L']);
    expect(card('hero').textContent).not.toContain('Zahlen');
    expect(card('hero').getAttribute('draggable')).toBe('true');
    await click(buttonWithText(card('hero'), '+ Hinzufügen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 'm' }]);
  });

  it('every library card previews its widget at the smallest size, hidden from assistive tech', async () => {
    state.layout = [];
    await render(true);
    const preview = (id: string) => card(id).querySelector<HTMLElement>(`[data-preview-widget="${id}"]`);
    expect(preview('hero')?.dataset.previewSize).toBe('s');
    expect(preview('table')?.dataset.previewSize).toBe('m');
    expect(preview('hero')?.textContent).toBe('Verkaufswert s');
    expect(preview('hero')?.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('once any look of a family is on the board, its card offers no „+“ and cannot be dragged', async () => {
    for (const layout of [[{ id: 'hero', size: 'm' }], [{ id: 'hero-figures', size: 'm' }]] as Layout[]) {
      state.layout = layout;
      await render(true);
      expect(card('hero').textContent).toContain('auf dem Dashboard');
      expect(buttonWithText(card('hero'), '+ Hinzufügen')).toBeUndefined();
      expect(card('hero').getAttribute('draggable')).toBeNull();
    }
  });
});

describe('WidgetBoard edit mode', () => {
  beforeEach(() => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }];
  });

  it('↑/↓ reorder and call save', async () => {
    await render(true);
    expect(byLabel('Kontingent nach oben verschieben').disabled).toBe(true);
    expect(byLabel('Tabelle nach unten verschieben').disabled).toBe(true);

    await click(byLabel('Kontingent nach unten verschieben'));
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'hero', size: 's' }, { id: 'quota', size: 'm' }, { id: 'table', size: 'm' }]);

    await click(byLabel('Tabelle nach oben verschieben'));
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'quota', size: 'm' }, { id: 'table', size: 'm' }, { id: 'hero', size: 's' }]);
  });

  it('× removes', async () => {
    await render(true);
    await click(byLabel('Verkaufswert entfernen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'm' }, { id: 'table', size: 'm' }]);
  });

  it('dragging onto the bottom quarter of a widget previews „Hier stapeln“ and stacks below it', async () => {
    mockCellGeometry();
    await render(true);
    await fire(cell('table').querySelector('[data-drag-handle]') as Element, 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 150, clientY: 90 });
    const stack = host.querySelector('[data-widget-stack]') as HTMLElement;
    expect(stack.querySelector('[data-widget-id="hero"]')).not.toBeNull();
    expect(stack.querySelector('[data-widget-placeholder]')?.textContent).toBe('Hier stapeln');
    await fire(cell('hero'), 'drop', { clientX: 150, clientY: 90 });
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }]);
  });

  it('dragging onto the top quarter stacks above; a library widget stacks the same way', async () => {
    mockCellGeometry();
    await render(true);
    await fire(cell('quota').querySelector('[data-drag-handle]') as Element, 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 150, clientY: 10 });
    await fire(cell('hero'), 'drop', { clientX: 150, clientY: 10 });
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's', stacked: true }, { id: 'table', size: 'm' }]);

    await fire(card('broken'), 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 150, clientY: 90 });
    await fire(cell('hero'), 'drop', { clientX: 150, clientY: 90 });
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'broken', size: 'm', stacked: true }, { id: 'table', size: 'm' }]);
  });

  it('a stack takes no third widget: dropping on it lands before or after the whole stack', async () => {
    mockCellGeometry();
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's', stacked: true }, { id: 'table', size: 'm' }];
    await render(true);
    await fire(card('broken'), 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 120, clientY: 90 });
    await fire(cell('hero'), 'drop', { clientX: 120, clientY: 90 });
    expect(state.change).toHaveBeenCalledExactlyOnceWith([
      { id: 'quota', size: 'm' }, { id: 'hero', size: 's', stacked: true }, { id: 'broken', size: 'm' }, { id: 'table', size: 'm' },
    ]);
  });

  it('„Aus dem Stapel lösen“ only on stacked widgets and wide screens; no other stack button', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's', stacked: true }, { id: 'table', size: 'm' }];
    await render(true);
    expect(host.querySelectorAll('[aria-label*="stapeln"], [aria-label$="aus dem Stapel lösen"]')).toHaveLength(1);
    await click(byLabel('Verkaufswert aus dem Stapel lösen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }]);

    state.wide = false;
    await render(true);
    expect(host.querySelector('[aria-label$="aus dem Stapel lösen"]')).toBeNull();
  });

  it("size buttons offer only the widget's sizes", async () => {
    await render(true);
    const labels = (id: string) => [...cell(id).querySelectorAll('[role="group"] button')].map((b) => b.textContent);
    expect(labels('quota')).toEqual(['S', 'M', 'L']);
    expect(labels('table')).toEqual(['M', 'L']);
    expect(buttonWithText(cell('quota'), 'M').getAttribute('aria-pressed')).toBe('true');

    await click(buttonWithText(cell('quota'), 'L'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'l' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }]);
  });

  it('„Zurücksetzen“ asks first, then stores the standard arrangement at once', async () => {
    state.confirm.mockResolvedValue(true);
    await act(async () => { root.render(<BoardEditActions editor={editorOf(true)} />); });
    await click(buttonWithText(host, 'Zurücksetzen'));
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.confirm.mock.calls[0][0]).toBe('Anordnung auf Standard zurücksetzen?');
    expect(state.resetToDefault).toHaveBeenCalledOnce();
    expect(state.change).not.toHaveBeenCalled();
  });

  it('cancelling the reset confirmation keeps the board', async () => {
    state.confirm.mockResolvedValue(false);
    await act(async () => { root.render(<BoardEditActions editor={editorOf(true)} />); });
    await click(buttonWithText(host, 'Zurücksetzen'));
    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.resetToDefault).not.toHaveBeenCalled();
  });

  it('„Anpassen“ starts editing, „Fertig“ stores; „Zurücksetzen“ shows only while editing', async () => {
    await act(async () => { root.render(<BoardEditActions editor={editorOf(false)} />); });
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Anpassen']);
    await click(buttonWithText(host, 'Anpassen'));
    expect(state.start).toHaveBeenCalledOnce();

    await act(async () => { root.render(<BoardEditActions editor={editorOf(true)} />); });
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Zurücksetzen', 'Fertig']);
    await click(buttonWithText(host, 'Fertig'));
    expect(state.finish).toHaveBeenCalledOnce();
  });

  it('„Fertig“ waits while the save is on its way', async () => {
    state.saving = true;
    await act(async () => { root.render(<BoardEditActions editor={editorOf(true)} />); });
    const done = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Fertig')) as HTMLButtonElement;
    expect(done.disabled).toBe(true);
  });

  it('library marks placed widgets and hides „+“ for them', async () => {
    await render(true);
    expect(card('quota').textContent).toContain('auf dem Dashboard');
    expect(buttonWithText(card('quota'), '+ Hinzufügen')).toBeUndefined();
    expect(card('broken').textContent).not.toContain('auf dem Dashboard');

    await click(buttonWithText(card('broken'), '+ Hinzufügen'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([...state.layout, { id: 'broken', size: 'm' }]);
  });

  it('search „kontingent“ shows only „Kontingent“', async () => {
    await render(true);
    expect(host.querySelectorAll('[data-library-widget]')).toHaveLength(5);
    const input = host.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'kontingent');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...host.querySelectorAll<HTMLElement>('[data-library-widget]')].map((c) => c.dataset.libraryWidget)).toEqual(['quota']);
  });

  it('„Nicht im Dashboard“ lists only families with no look on the board, and hides at 0', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero-figures', size: 'm' }];
    await render(true);
    const chips = () => [...host.querySelectorAll('[data-widget-library] button')].map((b) => b.textContent);
    expect(chips()).toContain('Nicht im Dashboard3');
    await click(buttonWithText(host, 'Nicht im Dashboard'));
    expect([...host.querySelectorAll<HTMLElement>('[data-library-widget]')].map((c) => c.dataset.libraryWidget)).toEqual(['broken', 'table', 'fragile']);

    // Exclusive with the categories, and combined with the search
    await click(host.querySelector('[data-widget-library] [data-category="performance"]') as HTMLElement);
    expect([...host.querySelectorAll<HTMLElement>('[data-library-widget]')].map((c) => c.dataset.libraryWidget)).toEqual(['table']);
    await click(buttonWithText(host, 'Nicht im Dashboard'));
    const input = host.querySelector<HTMLInputElement>('input[type="search"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'tabelle');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect([...host.querySelectorAll<HTMLElement>('[data-library-widget]')].map((c) => c.dataset.libraryWidget)).toEqual(['table']);

    state.layout = [...state.layout, { id: 'broken', size: 's' }, { id: 'table', size: 'm' }, { id: 'fragile', size: 'm' }];
    await render(true);
    expect(chips().some((label) => label?.startsWith('Nicht im Dashboard'))).toBe(false);
  });

  it('marks the cards of unseen families with „Neu“', async () => {
    state.unseen = ['table'];
    await render(true);
    expect(card('table').textContent).toContain('Neu');
    expect(card('quota').textContent).not.toContain('Neu');
  });

  it('„Anpassen“ carries a dot while families are unseen, and none while editing', async () => {
    state.unseen = ['table'];
    await act(async () => { root.render(<BoardEditActions editor={editorOf(false)} />); });
    const button = buttonWithText(host, 'Anpassen');
    expect(button.getAttribute('aria-label')).toBe('Anpassen – neue Widgets verfügbar');
    expect(button.querySelector('[data-button-marker]')).not.toBeNull();

    await act(async () => { root.render(<BoardEditActions editor={editorOf(true)} />); });
    expect(host.querySelector('[data-button-marker]')).toBeNull();

    state.unseen = [];
    await act(async () => { root.render(<BoardEditActions editor={editorOf(false)} />); });
    expect(host.querySelector('[data-button-marker]')).toBeNull();
  });

  it('the library collapses to a slim rail and opens again', async () => {
    await render(true);
    expect(host.querySelectorAll('[data-library-widget]')).toHaveLength(5);
    const hide = byLabel('Bibliothek ausblenden');
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    await click(hide);
    expect(host.querySelectorAll('[data-library-widget]')).toHaveLength(0);
    expect(host.querySelector('[data-widget-library]')?.getAttribute('data-collapsed')).toBe('true');
    const show = byLabel('Bibliothek einblenden');
    expect(show.getAttribute('aria-expanded')).toBe('false');
    await click(show);
    expect(host.querySelectorAll('[data-library-widget]')).toHaveLength(5);
  });

  it('no drag handles below 561 px', async () => {
    state.wide = false;
    await render(true);
    expect(host.querySelectorAll('[data-drag-handle]')).toHaveLength(0);
    expect(host.querySelectorAll('[draggable="true"]')).toHaveLength(0);
    // The move buttons and the library's add button stay
    expect(byLabel('Verkaufswert nach oben verschieben')).toBeDefined();
    expect(buttonWithText(card('broken'), '+ Hinzufügen')).toBeDefined();

    state.wide = true;
    await render(true);
    expect(host.querySelectorAll('[data-drag-handle]')).toHaveLength(3);
    expect(card('broken').getAttribute('draggable')).toBe('true');
    expect(card('quota').getAttribute('draggable')).toBeNull();
  });

  it('a board move counts the removal shift: dropping after the last widget moves the first one to the end', async () => {
    mockCellGeometry();
    await render(true);
    const board = host.querySelector('[data-dashboard-board]') as HTMLElement;

    await fire(cell('quota').querySelector('[data-drag-handle]') as Element, 'dragstart');
    await fire(cell('table'), 'dragover', { clientX: 290, clientY: 50 });
    expect(board.querySelector('[data-widget-placeholder]')).not.toBeNull();
    await fire(cell('table'), 'drop', { clientX: 290, clientY: 50 });

    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero', size: 's' }, { id: 'table', size: 'm' }, { id: 'quota', size: 'm' }]);
    expect(board.querySelector('[data-widget-placeholder]')).toBeNull();
  });

  it('a library drop inserts the widget at its default size', async () => {
    mockCellGeometry();
    await render(true);

    await fire(card('broken'), 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 110, clientY: 50 });
    await fire(cell('hero'), 'drop', { clientX: 110, clientY: 50 });

    expect(state.change).toHaveBeenCalledExactlyOnceWith([
      { id: 'quota', size: 'm' }, { id: 'broken', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' },
    ]);
  });

  it('an empty board explains how to fill it', async () => {
    state.layout = [];
    await render(true);
    expect(host.textContent).toContain('Keine Widgets auf dem Dashboard');
    expect(host.textContent).toContain('Füge Widgets aus der Bibliothek hinzu.');
  });
});

describe('WidgetBoard review fixes', () => {
  it('a widget that failed at one size renders again at another', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.layout = [{ id: 'fragile', size: 's' }];
    await render();
    expect(host.textContent).toContain('Empfindlich konnte nicht angezeigt werden');
    state.layout = [{ id: 'fragile', size: 'm' }];
    await render();
    expect(host.textContent).toContain('Empfindlich m');
  });

  it('a link to #quota without the Kontingent widget opens its preview to add it', async () => {
    window.history.replaceState(null, '', '#quota');
    state.layout = [{ id: 'hero', size: 'm' }];
    await render();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Kontingent');
    await click(buttonWithText(dialog as HTMLElement, 'Hinzufügen (M)'));
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'hero', size: 'm' }, { id: 'quota', size: 'm' }]);
    window.history.replaceState(null, '', '#');
  });

  it('a link to #quota with the Kontingent widget on the board opens nothing', async () => {
    window.history.replaceState(null, '', '#quota');
    state.layout = [{ id: 'quota', size: 's' }];
    await render();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    window.history.replaceState(null, '', '#');
  });

  it('„Anpassen“ is disabled while the arrangement could not be loaded', async () => {
    state.layoutError = true;
    await act(async () => { root.render(<BoardEditActions editor={editorOf(false)} />); });
    const button = buttonWithText(host, 'Anpassen');
    expect(button.disabled).toBe(true);
    expect(button.title).toContain('nicht geladen');
  });
});

describe('WidgetBoard board core', () => {
  const scroll = vi.fn();
  beforeEach(() => {
    scroll.mockReset();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: scroll });
    window.history.replaceState(null, '', '#');
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    window.history.replaceState(null, '', '#');
  });
  const quotaLink = () => act(async () => { window.dispatchEvent(new Event('dashboard:quota')); });

  it('↑/↓ pass a neighbouring stack as a whole instead of splitting it', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }];
    await render(true);
    await click(byLabel('Kontingent nach unten verschieben'));
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }, { id: 'quota', size: 'm' }]);

    state.layout = [{ id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }, { id: 'quota', size: 'm' }];
    await render(true);
    await click(byLabel('Kontingent nach oben verschieben'));
    expect(state.change).toHaveBeenLastCalledWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }]);
  });

  it('a #quota link scrolls to the quota cell once after loading, never again for edit mode or size changes', async () => {
    window.history.replaceState(null, '', '#quota');
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 's' }];
    state.layoutLoading = true;
    await render();
    expect(scroll).not.toHaveBeenCalled();

    state.layoutLoading = false;
    await render();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'center' });
    expect(scroll.mock.contexts[0]).toBe(cell('quota'));

    await render(true);
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 'm' }];
    await render(true);
    await render(false);
    expect(scroll).toHaveBeenCalledOnce();
  });

  it('a same-page link event scrolls to the quota cell, or opens its preview when it is not on the board', async () => {
    state.layout = [{ id: 'hero', size: 'm' }, { id: 'quota', size: 's' }];
    await render();
    await quotaLink();
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'center' });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    state.layout = [{ id: 'hero', size: 'm' }];
    await render();
    await quotaLink();
    expect(document.body.querySelector<HTMLElement>('[role="dialog"]')?.getAttribute('aria-label')).toBe('Kontingent');
    expect(scroll).toHaveBeenCalledOnce();
  });

  it('a same-page link event during loading is handled once the board is shown', async () => {
    state.layout = [{ id: 'quota', size: 's' }];
    state.layoutLoading = true;
    await render();
    await quotaLink();
    expect(scroll).not.toHaveBeenCalled();
    state.layoutLoading = false;
    await render();
    expect(scroll).toHaveBeenCalledOnce();
  });

  it('does not enter edit mode while the arrangement failed to load', async () => {
    state.layout = [{ id: 'quota', size: 'm' }];
    state.layoutError = true;
    await render(true);
    expect(host.querySelector('[data-widget-library]')).toBeNull();
    expect(host.querySelector('[data-drag-handle]')).toBeNull();
    expect(byLabel('Kontingent nach unten verschieben')).toBeNull();
    expect(host.querySelector('[data-dashboard-board]')?.hasAttribute('data-editing')).toBe(false);
  });

  it('„Anpassen“ is disabled while the arrangement loads', async () => {
    state.layoutLoading = true;
    await act(async () => { root.render(<BoardEditActions editor={editorOf(false)} />); });
    expect(buttonWithText(host, 'Anpassen').disabled).toBe(true);
  });

  it('switching edit mode keeps every cell mounted', async () => {
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }];
    await render(false);
    const before = cells();
    await render(true);
    expect(cells().every((el, i) => el === before[i])).toBe(true);
    await render(false);
    expect(cells().every((el, i) => el === before[i])).toBe(true);
  });

  it('the stack preview while dragging keeps the target cell mounted', async () => {
    mockCellGeometry();
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }];
    await render(true);
    const hero = cell('hero');
    await fire(cell('table').querySelector('[data-drag-handle]') as Element, 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 150, clientY: 90 });
    expect(host.querySelector('[data-widget-stack]')).not.toBeNull();
    expect(cell('hero')).toBe(hero);
    await fire(cell('hero'), 'dragleave', { relatedTarget: null });
    expect(cell('hero')).toBe(hero);
  });

  it('the lower widget of a stack can be dropped right behind its stack and ends up released', async () => {
    mockCellGeometry();
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm', stacked: true }];
    await render(true);
    await fire(cell('table').querySelector('[data-drag-handle]') as Element, 'dragstart');
    await fire(cell('hero'), 'dragover', { clientX: 150, clientY: 90 });
    expect(host.querySelector('[data-widget-placeholder]')).not.toBeNull();
    await fire(cell('hero'), 'drop', { clientX: 150, clientY: 90 });
    expect(state.change).toHaveBeenCalledExactlyOnceWith([{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }]);
  });

  it('a drop is ignored when the dragged index now holds another widget', async () => {
    mockCellGeometry();
    state.layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 's' }, { id: 'table', size: 'm' }];
    await render(true);
    await fire(cell('quota').querySelector('[data-drag-handle]') as Element, 'dragstart');
    state.layout = [{ id: 'hero', size: 's' }, { id: 'quota', size: 'm' }, { id: 'table', size: 'm' }];
    await render(true);
    await fire(cell('table'), 'dragover', { clientX: 210, clientY: 50 });
    await fire(cell('table'), 'drop', { clientX: 210, clientY: 50 });
    expect(state.change).not.toHaveBeenCalled();
  });
});
