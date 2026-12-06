// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import type { Catalog } from '@/types/catalog';
import {
  buildPickerCatalog,
  pickerColumns,
  pickerSuggestion,
  pickerSearch,
  searchNav,
  reducePicker,
  INITIAL_PICKER_STATE,
  type PickerAction,
  type PickerState,
} from '@/lib/ads/category-picker';
import { CategoryPickerFooter, CategoryPickerHeader, CategoryPickerNotice, CategoryPickerPanel, hitId } from '../CategoryPickerPanel';
import { KaSuggestionChips } from '../../AdForm/KaSuggestionChips';

const catalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public/data/category_attributes.json'), 'utf8'),
) as Catalog;
const picker = buildPickerCatalog(catalog.categories);

type El = ReactElement<{ children?: ReactNode; [key: string]: unknown }>;
/** The React forwardRef component object: its function sits under `render`. */
type ForwardRefObjectType = { render: (props: unknown, ref: unknown) => ReactNode };

// Walks the element tree, rendering the (hook-free) function components on the way.
// The shared Button is a forwardRef component: render it like a function to see its <button>.
const renderEl = (el: El) => {
  const t = el.type;
  if (typeof t === 'function') return (t as (p: unknown) => ReactNode)(el.props);
  // A forwardRef component object carries its function under `render`
  if (t && typeof t === 'object' && 'render' in t) {
    const render = (t as ForwardRefObjectType).render;
    return typeof render === 'function' ? render(el.props, null) : el.props.children;
  }
  return el.props.children;
};
function walk(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) node.forEach((n) => walk(n, out));
  else if (isValidElement(node)) {
    out.push(node as El);
    walk(renderEl(node as El), out);
  }
  return out;
}

function text(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  if (!isValidElement(node)) return '';
  const { type, props } = node as El;
  return text(typeof type === 'function' ? (type as (p: unknown) => ReactNode)(props) : props.children);
}

// The name of an option is its first child; the count after it is decoration.
function nameOf(el: El): string {
  const { children } = el.props;
  return text(Array.isArray(children) ? children[0] : children);
}

// Drives the stateless panel the way the component does: every handler feeds the reducer.
function session(startAt = '', suggestedAt: string | null = null) {
  let state: PickerState = reducePicker(picker, INITIAL_PICKER_STATE, { type: 'open', at: startAt });
  let highlight: string | null = null;
  const applied: string[] = [];
  const act = (action: PickerAction) => { state = reducePicker(picker, state, action); };
  const type = (query: string) => { highlight = null; act({ type: 'search', query }); };
  const onSelect = (leaf: string) => { highlight = leaf; act({ type: 'select', leaf }); };
  const search = () => pickerSearch(picker, state.query);
  const activeLeaf = () => { const s = search(); return s ? (highlight ?? s.flat[0]?.leaf ?? null) : null; };
  const panel = () => {
    const columns = pickerColumns(picker, state);
    const found = search();
    const active = activeLeaf();
    const pathLeaf = active ?? (found ? state.pending : null);
    const pathColumns = pathLeaf
      ? pickerColumns(picker, { within: pathLeaf.split('/').slice(0, -1).join('/'), pending: pathLeaf, query: '' })
      : [];
    const tree = CategoryPickerPanel({
      columns,
      search: found,
      activeLeaf: active,
      pending: state.pending,
      listboxId: 'lb',
      pathColumns,
      suggestion: suggestedAt === null ? null : pickerSuggestion(picker, suggestedAt),
      canGoBack: state.within !== '' || state.query !== '',
      onEnter: (prefix) => { highlight = null; act({ type: 'enter', prefix }); },
      onPickLeaf: (leaf) => (found ? onSelect(leaf) : act({ type: 'open', at: leaf })),
      onSelect,
      onBack: () => { highlight = null; act({ type: 'back' }); },
      onApplySuggestion: (leaf) => { applied.push(leaf); },
    });
    return { columns, search: found, activeLeaf: active, pathColumns, elements: walk(tree) };
  };
  // Keys in the search field, as the component handles them.
  const key = (k: string) => {
    const found = search();
    if (!found) return;
    const nav = searchNav(k, { flat: found.flat.map((h) => h.leaf), active: activeLeaf(), pending: state.pending });
    highlight = nav.active;
    if (nav.action === 'select' && nav.active) act({ type: 'select', leaf: nav.active });
    else if (nav.action === 'apply' && state.pending) applied.push(state.pending);
  };
  const header = () => walk(CategoryPickerHeader({
    query: state.query,
    searchDisabled: false,
    onSearch: type,
    onClose: () => {},
  }));
  const footer = () => walk(CategoryPickerFooter({
    status: 'ready',
    canApply: state.pending !== null,
    onApply: () => { if (state.pending) applied.push(state.pending); },
    onRetry: () => {},
    onCancel: () => {},
  }));
  const button = (name: string) => {
    const found = [...header(), ...panel().elements, ...footer()].find(
      (e) => typeof e.props.onClick === 'function' && (e.props['aria-label'] === name || nameOf(e) === name),
    );
    if (!found) throw new Error(`no button "${name}"`);
    return found;
  };
  const click = (name: string) => (button(name).props.onClick as () => void)();
  const clickHit = (leaf: string) => {
    // Hit rows render through Button: the clickable element is its child
    const row = panel().elements.find((e) => typeof e.type === 'string' && e.props.id === hitId('lb', leaf));
    if (!row) throw new Error(`no result "${leaf}"`);
    (row.props.onClick as () => void)();
  };
  // The search field's × lives inside the shared SearchField (not walked here): call its onClear.
  const clearSearch = () => (header().find((e) => e.props['aria-label'] === 'Kategorien durchsuchen')!.props.onClear as () => void)();
  return { act, type, key, panel, button, click, clickHit, clearSearch, applied, get state() { return state; } };
}

describe('CategoryPicker', () => {
  it('walks the columns to a depth-4 leaf and confirms it', () => {
    const s = session();
    expect(s.panel().columns).toHaveLength(1);
    s.click('Auto, Rad & Boot');
    s.click('Autos');
    s.click('BMW');
    const { columns } = s.panel();
    expect(columns.map((c) => c.title)).toEqual(['Hauptkategorie', 'Unterkategorie', 'Bereich / Typ', 'Rubrik / Detail']);
    s.click('Weitere 3er');
    expect(s.state.pending).toBe('210/216/bmw/3er');
    expect(s.panel().columns.map((c) => c.options.find((o) => o.active)?.prefix)).toEqual(['210', '210/216', '210/216/bmw', '210/216/bmw/3er']);
    expect(s.button('Kategorie bestätigen').props.disabled).toBeFalsy();
    (s.button('Kategorie bestätigen').props.onClick as () => void)();
    expect(s.applied).toEqual(['210/216/bmw/3er']);
  });

  it('a non-leaf cannot be confirmed; the back step drops a chosen leaf', () => {
    const s = session();
    s.click('Auto, Rad & Boot');
    s.click('Autos');
    s.click('BMW');
    expect(s.button('Kategorie bestätigen').props.disabled).toBe(true);
    s.click('Weitere 3er');
    expect(s.button('Kategorie bestätigen').props.disabled).toBe(false);
    s.click('Eine Ebene zurück');
    expect(s.state.pending).toBeNull();
    expect(s.panel().columns).toHaveLength(3);
  });

  it('shows the child count of a non-leaf option and none for a leaf', () => {
    const s = session('210/216/bmw');
    const bmw = s.panel().elements.find((e) => nameOf(e) === 'BMW' && e.props.onClick);
    expect(Array.isArray(bmw?.props.children) && text((bmw?.props.children as ReactNode[])[1])).toMatch(/^\d+$/);
    const leaf = s.panel().elements.find((e) => nameOf(e) === 'Weitere 3er' && e.props.onClick);
    expect(Array.isArray(leaf?.props.children) ? (leaf?.props.children as ReactNode[])[1] : null).toBeFalsy();
  });

  it('a click in an earlier column returns to that level; the back button is off at the first level', () => {
    const s = session('210/216/bmw');
    s.click('Eine Ebene zurück');
    expect(s.panel().columns).toHaveLength(3);
    s.click('Auto, Rad & Boot');
    expect(s.panel().columns).toHaveLength(2);
    s.click('Eine Ebene zurück');
    expect(s.panel().columns).toHaveLength(1);
    expect(s.button('Eine Ebene zurück').props.disabled).toBe(true);
  });

  it('a leaf clicked in an earlier column becomes pending at its own level', () => {
    const s = session('210/216/bmw');
    s.click('Weitere Automarken');
    expect(s.state).toMatchObject({ within: '210/216', pending: '210/216/sonstige_autos' });
    expect(s.panel().columns).toHaveLength(3);
  });

  it('search shows ranked results grouped by top-level category instead of the level columns', () => {
    const s = session('161/175');
    s.type('3er');
    const { search } = s.panel();
    expect(search?.flat.map((h) => h.leaf)).toContain('210/216/bmw/3er');
    expect(search?.groups.map((g) => g.topId)).toContain('210');
    s.clickHit('210/216/bmw/3er');
    expect(s.state.pending).toBe('210/216/bmw/3er');
    s.clearSearch();
    expect(s.state.query).toBe('');
    expect(s.panel().search).toBeNull();
  });

  it('groups come in order of their best hit, hits keep their rank inside a group', () => {
    const s = session();
    s.type('watch');
    const { search } = s.panel();
    const best = Math.min(...search!.flat.map((h) => h.rank));
    expect(search!.groups[0].hits[0].rank).toBe(best);
    for (const group of search!.groups) {
      expect(group.hits.map((h) => h.rank)).toEqual([...group.hits.map((h) => h.rank)].sort((a, b) => a - b));
    }
  });

  it('the matched text is marked, whatever its case', () => {
    const s = session();
    s.type('WATCH');
    const marks = s.panel().elements.filter((e) => e.type === 'mark');
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((m) => text(m).toLowerCase() === 'watch')).toBe(true);
  });

  it('the first result is highlighted; arrows move it, Enter marks it, the second Enter applies it', () => {
    const s = session();
    s.type('bmw');
    const flat = s.panel().search!.flat.map((h) => h.leaf);
    expect(flat.length).toBeGreaterThan(1);
    expect(s.panel().activeLeaf).toBe(flat[0]);
    s.key('ArrowDown');
    expect(s.panel().activeLeaf).toBe(flat[1]);
    s.key('ArrowUp');
    s.key('ArrowUp');
    expect(s.panel().activeLeaf).toBe(flat.at(-1));
    s.key('ArrowDown');
    s.key('Enter');
    expect(s.state.pending).toBe(flat[0]);
    expect(s.applied).toEqual([]);
    s.key('Enter');
    expect(s.applied).toEqual([flat[0]]);
  });

  it('a new query starts the highlight on the first result again', () => {
    const s = session();
    s.type('bmw');
    s.key('ArrowDown');
    s.type('bm');
    expect(s.panel().activeLeaf).toBe(s.panel().search!.flat[0].leaf);
  });

  it('beside the results the highlighted path shows as at most three level columns, its leaf marked', () => {
    const s = session();
    s.type('3er');
    s.act({ type: 'search', query: '3er' });
    s.clickHit('210/216/bmw/3er');
    const { pathColumns, elements } = s.panel();
    expect(pathColumns).toHaveLength(4);
    const shown = ['Unterkategorie', 'Bereich / Typ', 'Rubrik / Detail'];
    const labels = elements.filter((e) => e.props.role === 'group' && shown.includes(e.props['aria-label'] as string));
    expect(labels).toHaveLength(3);
    expect(pathColumns.at(-1)!.options.find((o) => o.active)?.leaf).toBe('210/216/bmw/3er');
  });

  it('a non-leaf in the path leaves the search and opens that level; a leaf there is marked and stays in the search', () => {
    const s = session();
    s.type('3er');
    s.clickHit('210/216/bmw/3er');
    s.click('Weitere 3er');
    expect(s.state.query).toBe('3er');
    expect(s.state.pending).toBe('210/216/bmw/3er');
    s.click('BMW');
    expect(s.state).toMatchObject({ query: '', within: '210/216/bmw', pending: null });
    expect(s.panel().search).toBeNull();
  });

  it('without a highlighted or chosen result the path pane says what to do; the footer hint shows while searching', () => {
    const s = session();
    s.type('zzzzqq');
    expect(s.panel().pathColumns).toHaveLength(0);
    expect(s.panel().elements.map((e) => text(e)).join(' ')).toContain('Treffer wählen, um ihn im Kategoriebaum zu sehen.');
    const hint = (searching: boolean) => walk(CategoryPickerFooter({ status: 'ready', canApply: false, searching, onApply: () => {}, onRetry: () => {}, onCancel: () => {} })).some((e) => text(e) === '↑↓ wählen · Enter übernehmen');
    expect(hint(true)).toBe(true);
    expect(hint(false)).toBe(false);
  });

  it('the search field is always there', () => {
    // A plain text input: type="search" would bring the browser's own styling and a second clear button.
    const input = walk(CategoryPickerHeader({ query: '', searchDisabled: false, onSearch: () => {}, onClose: () => {} })).find((e) => e.props.placeholder === 'Suchen…');
    expect(input?.props.type).toBe('text');
  });

  it('opens with the columns filled to the reached level', () => {
    const s = session('161/173');
    expect(s.panel().columns).toHaveLength(3);
    expect(s.state.pending).toBeNull();
    // A prefix the catalog lacks opens at the deepest known level.
    expect(session('161/173/nicht-vorhanden').panel().columns).toHaveLength(3);
    // A leaf opens its parent level with the leaf preselected.
    expect(session('210/216/bmw/3er').state).toMatchObject({ within: '210/216/bmw', pending: '210/216/bmw/3er' });
  });

  it('a non-leaf suggestion chip opens the dialog at its level', () => {
    // 161/278 is a leaf in the real catalog; 161/173 (Smartphones, with brand levels below) is the non-leaf case.
    const ka = {
      status: 'ok' as const,
      suggestions: [{ id: null, level: '161/173', label: 'Elektronik → Smartphones' }],
    };
    const onPick = vi.fn();
    const onOpenLevel = vi.fn();
    const tree = KaSuggestionChips({ ka, category: '', onPick, onOpenLevel }) as ReactElement<{ children: ReactNode[] }>;
    const chips = tree.props.children[1] as Array<ReactElement<{ onClick: () => void; disabled: boolean }>>;
    expect(chips[0].props.disabled).toBe(false);
    chips[0].props.onClick();
    expect(onPick).not.toHaveBeenCalled();
    expect(onOpenLevel).toHaveBeenCalledExactlyOnceWith('161/173');
    const s = session(onOpenLevel.mock.calls[0][0] as string);
    expect(s.state.within).toBe('161/173');
  });

  it('the suggestion row shows only for a real suggestion; a leaf can be taken over directly', () => {
    expect(walk(session('210/216').panel().elements).some((e) => text(e).includes('Vorschlag'))).toBe(false);

    const level = session('210/216', '210/216');
    expect(level.panel().elements.some((e) => text(e) === 'Vorschlag:')).toBe(true);
    expect(level.panel().elements.some((e) => text(e) === 'Übernehmen')).toBe(false);

    const leaf = session('210/216', '210/216/bmw/3er');
    expect(leaf.panel().elements.some((e) => text(e) === 'Vorschlag:')).toBe(true);
    leaf.click('Übernehmen');
    expect(leaf.applied).toEqual(['210/216/bmw/3er']);
  });

  it('a catalog that is loading or failed says so; the footer offers a retry only on failure', () => {
    const onRetry = vi.fn();
    const footer = (status: 'loading' | 'error') => walk(CategoryPickerFooter({ status, canApply: false, onApply: () => {}, onRetry, onCancel: () => {} }));

    const loading = walk(CategoryPickerNotice({ status: 'loading' }));
    expect(loading.map(text).join(' ')).toContain('Kategorien werden geladen…');
    expect(footer('loading').some((e) => text(e) === 'Erneut versuchen')).toBe(false);

    const failed = walk(CategoryPickerNotice({ status: 'error' }));
    expect(failed.map(text).join(' ')).toContain('Kategorien konnten nicht geladen werden – bitte erneut versuchen');
    (footer('error').find((e) => text(e) === 'Erneut versuchen')!.props.onClick as () => void)();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
