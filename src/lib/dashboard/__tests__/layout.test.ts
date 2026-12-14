import { describe, it, expect } from 'vitest';
import { canTakeStack, familyIndex, familyOf, groupStacks, insertWidget, layoutsEqual, moveWidget, normalizeLayout, releaseStack, removeWidget, resizeWidget, rowSpans, stackOnto, stackSize, stepTarget, switchLook } from '../layout';
import type { Layout, LayoutItem, WidgetMeta } from '../widget-types';

const widget = (id: string, sizes: WidgetMeta['sizes'], defaultSize: WidgetMeta['defaultSize'], family = id, look = 'default'): WidgetMeta => ({
  id, family, look, lookLabel: look, title: family, category: 'overview', description: '', helps: '', sizes, defaultSize, sizeNotes: { s: 'own s', m: 'own m' }, needs: [],
});
// Family a: two looks; b: L only; c: one look at every size; t: a table (M, L) and a list (S, M, L); e: a look without M
const WIDGETS = [widget('a', ['s', 'm'], 's', 'a', 'bars'), widget('a-figures', ['s', 'm'], 's', 'a', 'figures'), widget('b', ['l'], 'l')];
const MORE = [
  ...WIDGETS,
  widget('c', ['s', 'm', 'l'], 'm'),
  widget('t', ['m', 'l'], 'l', 't', 'table'), widget('t-list', ['s', 'm', 'l'], 'm', 't', 'list'),
  widget('e', ['s', 'm', 'l'], 'm', 'e', 'all'), widget('e-sl', ['s', 'l'], 's', 'e', 'sl'),
];
const FALLBACK: Layout = [{ id: 'b', size: 'l' }];

describe('families', () => {
  it('familyOf lists the looks of a family in meta order', () => {
    expect(familyOf(WIDGETS, 'a-figures').map((w) => w.id)).toEqual(['a', 'a-figures']);
    expect(familyOf(WIDGETS, 'a').map((w) => w.id)).toEqual(['a', 'a-figures']);
    expect(familyOf(WIDGETS, 'b').map((w) => w.id)).toEqual(['b']);
    expect(familyOf(WIDGETS, 'nope')).toEqual([]);
  });

  it('familyIndex finds the board index of any look of the family', () => {
    const layout: Layout = [{ id: 'c', size: 'm' }, { id: 'a-figures', size: 's' }];
    expect(familyIndex(layout, 'a', MORE)).toBe(1);
    expect(familyIndex(layout, 'a-figures', MORE)).toBe(1);
    expect(familyIndex(layout, 'b', MORE)).toBe(-1);
    expect(familyIndex(layout, 'nope', MORE)).toBe(-1);
  });

  it('normalizeLayout ignores a stored variant and keeps only the first look of a family', () => {
    expect(normalizeLayout([{ id: 'a', size: 's', variant: 'figures' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
    expect(normalizeLayout([{ id: 'a', size: 's' }, { id: 'a-figures', size: 'm' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
    expect(normalizeLayout([{ id: 'a-figures', size: 'm' }, { id: 'b', size: 'l' }, { id: 'a', size: 's' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a-figures', size: 'm' }, { id: 'b', size: 'l' }]);
  });

  it('switchLook puts the other look at the same place and keeps the stack', () => {
    const layout: Layout = [{ id: 'c', size: 'm' }, { id: 'a', size: 's', stacked: true }];
    expect(switchLook(layout, 1, 'a-figures', MORE)).toEqual([{ id: 'c', size: 'm' }, { id: 'a-figures', size: 's', stacked: true }]);
  });

  it('switchLook moves to the nearest size the new look offers, the larger one on a tie', () => {
    expect(switchLook([{ id: 't-list', size: 's' }], 0, 't', MORE)).toEqual([{ id: 't', size: 'm' }]);
    expect(switchLook([{ id: 'e', size: 'm' }], 0, 'e-sl', MORE)).toEqual([{ id: 'e-sl', size: 'l' }]);
    // An L look releases the stack it was in
    expect(switchLook([{ id: 'c', size: 'm' }, { id: 'e', size: 'm', stacked: true }], 1, 'e-sl', MORE)).toEqual([{ id: 'c', size: 'm' }, { id: 'e-sl', size: 'l' }]);
  });

  it('switchLook refuses another family and unknown ids', () => {
    const layout: Layout = [{ id: 'a', size: 's' }, { id: 'c', size: 'm' }];
    expect(switchLook(layout, 0, 'b', MORE)).toEqual(layout);
    expect(switchLook(layout, 0, 'nope', MORE)).toEqual(layout);
    expect(switchLook(layout, 5, 'a-figures', MORE)).toEqual(layout);
    expect(switchLook(layout, 0, 'b', MORE)).not.toBe(layout);
  });

  it('resizeWidget offers only the sizes of the widget', () => {
    expect(resizeWidget([{ id: 't', size: 'm' }], 0, 's', MORE)).toEqual([{ id: 't', size: 'm' }]);
    expect(resizeWidget([{ id: 't-list', size: 'm' }], 0, 's', MORE)).toEqual([{ id: 't-list', size: 's' }]);
  });
});

describe('normalizeLayout', () => {
  it('drops unknown ids', () => {
    expect(normalizeLayout([{ id: 'x', size: 's' }, { id: 'a', size: 's' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
  });

  it('falls back to defaultSize for a disallowed size', () => {
    expect(normalizeLayout([{ id: 'a', size: 'l' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
    expect(normalizeLayout([{ id: 'a', size: 'xl' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
  });

  it('removes duplicates and keeps the first', () => {
    expect(normalizeLayout([{ id: 'a', size: 's' }, { id: 'a', size: 'm' }], WIDGETS, FALLBACK)).toEqual([{ id: 'a', size: 's' }]);
  });

  it('maps a former id to the renamed widget at the same place, size and stack', () => {
    const renamed: WidgetMeta[] = [...WIDGETS, { ...widget('c-new', ['s', 'm'], 's'), formerIds: ['c-old'] }];
    expect(normalizeLayout([{ id: 'b', size: 'l' }, { id: 'c-old', size: 'm' }, { id: 'a', size: 's', stacked: true }], renamed, FALLBACK))
      .toEqual([{ id: 'b', size: 'l' }, { id: 'c-new', size: 'm' }, { id: 'a', size: 's', stacked: true }]);
    expect(normalizeLayout([{ id: 'a', size: 's' }, { id: 'c-old', size: 'm', stacked: true }], renamed, FALLBACK)).toEqual([{ id: 'a', size: 's' }, { id: 'c-new', size: 'm', stacked: true }]);
    expect(normalizeLayout([{ id: 'c-old', size: 'l' }, { id: 'c-new', size: 's' }], renamed, FALLBACK)).toEqual([{ id: 'c-new', size: 's' }]);
  });

  it('returns the fallback for non-arrays', () => {
    for (const raw of [null, undefined, {}, 'x', 3]) {
      expect(normalizeLayout(raw, WIDGETS, FALLBACK)).toEqual(FALLBACK);
    }
  });

  it('skips junk entries inside an array', () => {
    expect(normalizeLayout([1, { id: 3 }, null, 'a', { id: 'b', size: 'l' }], WIDGETS, FALLBACK)).toEqual([{ id: 'b', size: 'l' }]);
  });

  it('keeps an empty array as an empty board', () => {
    expect(normalizeLayout([], WIDGETS, FALLBACK)).toEqual([]);
  });

  it('does not return the fallback by reference', () => {
    expect(normalizeLayout(null, WIDGETS, FALLBACK)).not.toBe(FALLBACK);
  });
});

describe('layout operations', () => {
  const layout: Layout = [{ id: 'a', size: 's' }, { id: 'b', size: 'l' }];

  it('insertWidget places the item at the index', () => {
    expect(insertWidget(layout, { id: 'c', size: 'm' }, 1)).toEqual([{ id: 'a', size: 's' }, { id: 'c', size: 'm' }, { id: 'b', size: 'l' }]);
  });

  it('insertWidget clamps the index', () => {
    expect(insertWidget(layout, { id: 'c', size: 'm' }, -1)[0]).toEqual({ id: 'c', size: 'm' });
    expect(insertWidget(layout, { id: 'c', size: 'm' }, 99)[2]).toEqual({ id: 'c', size: 'm' });
  });

  it('moveWidget reorders', () => {
    expect(moveWidget(layout, 0, 1)).toEqual([{ id: 'b', size: 'l' }, { id: 'a', size: 's' }]);
  });

  it('resizeWidget changes an allowed size', () => {
    expect(resizeWidget(layout, 0, 'm', WIDGETS)[0]).toEqual({ id: 'a', size: 'm' });
  });

  it('resizeWidget ignores sizes the widget does not allow', () => {
    expect(resizeWidget(layout, 0, 'l', WIDGETS)).toEqual(layout);
    expect(resizeWidget(layout, 1, 's', WIDGETS)).toEqual(layout);
  });

  it('removeWidget drops the item at the index', () => {
    expect(removeWidget(layout, 0)).toEqual([{ id: 'b', size: 'l' }]);
    expect(removeWidget(layout, 5)).toEqual(layout);
  });

  it('never mutates the input', () => {
    const snapshot = JSON.stringify(layout);
    insertWidget(layout, { id: 'c', size: 'm' }, 0);
    moveWidget(layout, 0, 1);
    resizeWidget(layout, 0, 'm', WIDGETS);
    removeWidget(layout, 0);
    expect(JSON.stringify(layout)).toBe(snapshot);
  });
});

describe('rowSpans', () => {
  it('desktop: an S next to an M keeps its third, the M takes the rest', () => {
    expect(rowSpans(['s', 'm'])).toEqual([4, 8]);
    expect(rowSpans(['m', 's'])).toEqual([8, 4]);
  });

  it('desktop: keeps full rows as they are', () => {
    expect(rowSpans(['s', 's', 's', 'm', 'm', 'l'])).toEqual([4, 4, 4, 6, 6, 12]);
  });

  it('desktop: widens two S that share a row to halves', () => {
    expect(rowSpans(['s', 's', 'm'])).toEqual([6, 6, 6]);
  });

  it('desktop: never stretches a widget that is alone in its row', () => {
    expect(rowSpans(['s', 'l', 'm'])).toEqual([4, 12, 6]);
  });

  it('desktop: packs rows like the grid does, a widget that does not fit starts the next row', () => {
    expect(rowSpans(['s', 'm', 's', 'm', 'm', 's', 's', 'l'])).toEqual([4, 8, 4, 8, 8, 4, 4, 12]);
  });

  it('returns nothing for an empty board', () => {
    expect(rowSpans([])).toEqual([]);
    expect(rowSpans([], 'wideTablet')).toEqual([]);
    expect(rowSpans([], 'tablet')).toEqual([]);
  });

  it('tablet: two widgets a row at most, always as halves', () => {
    expect(rowSpans(['m', 's'], 'tablet')).toEqual([6, 6]);
    expect(rowSpans(['s', 'm'], 'tablet')).toEqual([6, 6]);
    expect(rowSpans(['m', 'm'], 'tablet')).toEqual([6, 6]);
    expect(rowSpans(['s', 's'], 'tablet')).toEqual([6, 6]);
  });

  it('wide tablet: two widgets a row at most, an S beside an M keeps a third', () => {
    expect(rowSpans(['m', 's'], 'wideTablet')).toEqual([8, 4]);
    expect(rowSpans(['s', 'm'], 'wideTablet')).toEqual([4, 8]);
    expect(rowSpans(['m', 'm'], 'wideTablet')).toEqual([6, 6]);
    expect(rowSpans(['s', 's'], 'wideTablet')).toEqual([6, 6]);
  });

  it('tablets: a widget alone in its row takes the full width', () => {
    for (const device of ['tablet', 'wideTablet'] as const) {
      expect(rowSpans(['s'], device)).toEqual([12]);
      expect(rowSpans(['m'], device)).toEqual([12]);
      expect(rowSpans(['s', 's', 's'], device)).toEqual([6, 6, 12]);
      expect(rowSpans(['s', 'l', 'm'], device)).toEqual([12, 12, 12]);
    }
    expect(rowSpans(['s', 'm', 's'], 'tablet')).toEqual([6, 6, 12]);
    expect(rowSpans(['s', 'm', 's'], 'wideTablet')).toEqual([4, 8, 12]);
  });
});

describe('stacks', () => {
  const W = ['p', 'q', 'r', 't'].map((id) => widget(id, ['s', 'm', 'l'], 'm'));
  const m = (id: string, stacked?: boolean): LayoutItem => (stacked ? { id, size: 'm', stacked: true } : { id, size: 'm' });

  it('normalizeLayout keeps a valid stack and stores the flag only as true', () => {
    expect(normalizeLayout([{ id: 'p', size: 'm' }, { id: 'q', size: 'm', stacked: true }, { id: 'r', size: 'm', stacked: false }], W, FALLBACK))
      .toEqual([m('p'), m('q', true), m('r')]);
  });

  it('normalizeLayout drops a stack on the first widget, a third widget, one with an L widget and a non-boolean flag', () => {
    expect(normalizeLayout([{ id: 'p', size: 'm', stacked: true }, { id: 'q', size: 'm', stacked: true }, { id: 'r', size: 'm', stacked: true }], W, FALLBACK))
      .toEqual([m('p'), m('q', true), m('r')]);
    expect(normalizeLayout([{ id: 'p', size: 'l' }, { id: 'q', size: 'm', stacked: true }], W, FALLBACK)).toEqual([{ id: 'p', size: 'l' }, m('q')]);
    expect(normalizeLayout([{ id: 'p', size: 'm' }, { id: 'q', size: 'l', stacked: true }], W, FALLBACK)).toEqual([m('p'), { id: 'q', size: 'l' }]);
    expect(normalizeLayout([{ id: 'p', size: 'm' }, { id: 'q', size: 'm', stacked: 'yes' }], W, FALLBACK)).toEqual([m('p'), m('q')]);
  });

  it('stackOnto puts a board widget below or above a single widget', () => {
    const layout = [m('p'), m('q'), m('t')];
    expect(stackOnto(layout, m('t'), 2, 0, 'below')).toEqual([m('p'), m('t', true), m('q')]);
    expect(stackOnto(layout, m('t'), 2, 0, 'above')).toEqual([m('t'), m('p', true), m('q')]);
    expect(stackOnto(layout, m('p'), 0, 2, 'below')).toEqual([m('q'), m('t'), m('p', true)]);
    expect(stackOnto(layout, m('p'), 0, 2, 'above')).toEqual([m('q'), m('p'), m('t', true)]);
  });

  it('stackOnto takes a new widget from the library', () => {
    expect(stackOnto([m('p'), m('q')], m('r'), undefined, 1, 'below')).toEqual([m('p'), m('q'), m('r', true)]);
    expect(stackOnto([m('p'), m('q')], m('r'), undefined, 0, 'above')).toEqual([m('r'), m('p', true), m('q')]);
  });

  it('stackOnto moves a widget out of one stack onto another widget', () => {
    expect(stackOnto([m('p'), m('q', true), m('t')], m('q', true), 1, 2, 'below')).toEqual([m('p'), m('t'), m('q', true)]);
    expect(stackOnto([m('p'), m('q', true), m('t')], m('p'), 0, 2, 'below')).toEqual([m('q'), m('t'), m('p', true)]);
  });

  it('stackOnto refuses a target in a stack, an L widget on either side and the widget itself', () => {
    const stacked = [m('p'), m('q', true), m('t')];
    expect(stackOnto(stacked, m('t'), 2, 0, 'below')).toEqual(stacked);
    expect(stackOnto(stacked, m('t'), 2, 1, 'above')).toEqual(stacked);
    expect(stackOnto([{ id: 'p', size: 'l' }, m('q')], m('q'), 1, 0, 'below')).toEqual([{ id: 'p', size: 'l' }, m('q')]);
    expect(stackOnto([m('p'), m('q')], { id: 'r', size: 'l' }, undefined, 0, 'below')).toEqual([m('p'), m('q')]);
    expect(stackOnto([m('p'), m('q')], m('p'), 0, 0, 'below')).toEqual([m('p'), m('q')]);
  });

  it('canTakeStack: only a single widget below L takes a second one', () => {
    const layout = [m('p'), m('q', true), m('t'), { id: 'r', size: 'l' as const }];
    expect(layout.map((_, i) => canTakeStack(layout, i))).toEqual([false, false, true, false]);
  });

  it('releaseStack takes a stacked widget out of its stack', () => {
    const layout = [m('p'), m('q', true)];
    expect(releaseStack(layout, 1)).toEqual([m('p'), m('q')]);
    expect(releaseStack(layout, 0)).toEqual(layout);
  });

  it('moving the neighbour keeps the stack, so it stands left or right of it', () => {
    const right = [m('t'), m('p'), m('q', true)];
    const left = [m('p'), m('q', true), m('t')];
    expect(moveWidget(right, 0, 2)).toEqual(left);
    expect(moveWidget(left, 2, 0)).toEqual(right);
  });

  it('stepTarget passes a neighbouring stack as a whole in both directions', () => {
    const right = [m('t'), m('p'), m('q', true)];
    const left = [m('p'), m('q', true), m('t')];
    expect(moveWidget(right, 0, stepTarget(right, 0, 1))).toEqual(left);
    expect(moveWidget(left, 2, stepTarget(left, 2, -1))).toEqual(right);
  });

  it('stepTarget moves one place next to single widgets and out of a stack', () => {
    const layout = [m('p'), m('q', true), m('t')];
    expect(stepTarget(layout, 2, -1)).toBe(0);
    expect(stepTarget([m('p'), m('q'), m('t')], 0, 1)).toBe(1);
    expect(stepTarget([m('p'), m('q'), m('t')], 2, -1)).toBe(1);
    expect(moveWidget(layout, 1, stepTarget(layout, 1, 1))).toEqual([m('p'), m('t'), m('q')]);
  });

  it('stepTarget keeps the stack flag in the stored layout the phone shows', () => {
    const layout = [m('t'), m('p'), m('q', true)];
    const next = moveWidget(layout, 0, stepTarget(layout, 0, 1));
    expect(next.filter((item) => item.stacked)).toEqual([m('q', true)]);
    expect(next.map((item) => item.id)).toEqual(['p', 'q', 't']);
  });

  it('layoutsEqual compares ids, sizes and stack flags in order', () => {
    expect(layoutsEqual([m('p'), m('q', true)], [m('p'), { id: 'q', size: 'm', stacked: true }])).toBe(true);
    expect(layoutsEqual([m('p'), m('q')], [m('p'), m('q', true)])).toBe(false);
    expect(layoutsEqual([m('p'), m('q')], [m('q'), m('p')])).toBe(false);
    expect(layoutsEqual([m('p')], [{ id: 'p', size: 's' }])).toBe(false);
    expect(layoutsEqual([m('p')], [m('p'), m('q')])).toBe(false);
  });

  it('moving a widget out of or into a stack releases it', () => {
    const layout = [m('p'), m('q', true), m('t')];
    expect(moveWidget(layout, 0, 2)).toEqual([m('q'), m('t'), m('p')]);
    expect(moveWidget(layout, 1, 2)).toEqual([m('p'), m('t'), m('q')]);
    expect(moveWidget(layout, 2, 1)).toEqual([m('p'), m('t'), m('q')]);
    expect(moveWidget(layout, 1, 1)).toEqual(layout);
  });

  it('removing the upper widget releases the lower one; a new widget starts alone and splits no stack', () => {
    const layout = [m('p'), m('q', true), m('t')];
    expect(removeWidget(layout, 0)).toEqual([m('q'), m('t')]);
    expect(removeWidget(layout, 1)).toEqual([m('p'), m('t')]);
    expect(insertWidget(layout, m('r'), 1)).toEqual([m('p'), m('r'), m('q'), m('t')]);
    expect(insertWidget(layout, m('r', true), 3)).toEqual([...layout, m('r')]);
  });

  it('an L size releases the stack', () => {
    const layout = [m('p'), m('q', true)];
    expect(resizeWidget(layout, 1, 'l', W)).toEqual([m('p'), { id: 'q', size: 'l' }]);
    expect(resizeWidget(layout, 0, 'l', W)).toEqual([{ id: 'p', size: 'l' }, m('q')]);
  });

  it('groupStacks joins an entry to the one before it, two at most and never across a refused pair', () => {
    const entries = ['a', 'b*', 'ph', 'c*', 'd', 'e*', 'f*'];
    const joins = (entry: string, previous: string) => entry.endsWith('*') && previous !== 'ph';
    expect(groupStacks(entries, joins)).toEqual([['a', 'b*'], ['ph'], ['c*'], ['d', 'e*'], ['f*']]);
    expect(groupStacks([], joins)).toEqual([]);
  });

  it('stackSize is the larger size of the stack', () => {
    expect(stackSize(['s', 'm'])).toBe('m');
    expect(stackSize(['m', 's'])).toBe('m');
    expect(stackSize(['s'])).toBe('s');
  });

  it('never mutates the input', () => {
    const layout = [m('p'), m('q', true), m('t')];
    const snapshot = JSON.stringify(layout);
    stackOnto(layout, m('t'), 2, 0, 'below');
    releaseStack(layout, 1);
    moveWidget(layout, 0, 2);
    removeWidget(layout, 0);
    insertWidget(layout, m('r'), 1);
    expect(JSON.stringify(layout)).toBe(snapshot);
  });
});
