import { moveItem } from '@/lib/array-move';
import type { Layout, LayoutItem, WidgetMeta, WidgetSize } from './widget-types';

const ORDER: readonly WidgetSize[] = ['s', 'm', 'l'];

function isWidgetSize(value: unknown): value is WidgetSize {
  return value === 's' || value === 'm' || value === 'l';
}

/** The offered size closest to `size`; a tie goes to the larger one. */
export function nearestSize(offered: readonly WidgetSize[], size: WidgetSize): WidgetSize {
  const at = ORDER.indexOf(size);
  return [...offered].sort((a, b) => Math.abs(ORDER.indexOf(a) - at) - Math.abs(ORDER.indexOf(b) - at) || ORDER.indexOf(b) - ORDER.indexOf(a))[0] ?? size;
}

/**
 * Turn stored data into a valid layout: a former id (`formerIds`) becomes its renamed widget; unknown ids, duplicates
 * and a second look of a family go; a size the widget does not offer falls back to its default. Anything that is not
 * an array yields a copy of `fallback`.
 */
export function normalizeLayout(raw: unknown, widgets: readonly WidgetMeta[], fallback: Layout): Layout {
  if (!Array.isArray(raw)) return fallback.map((item) => ({ ...item }));
  const byId = new Map(widgets.flatMap((w) => (w.formerIds ?? []).map((old) => [old, w] as const)));
  for (const w of widgets) byId.set(w.id, w);
  const families = new Set<string>();
  const layout: Layout = [];
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null || !('id' in entry)) continue;
    const id = entry.id;
    const widget = typeof id === 'string' ? byId.get(id) : undefined;
    if (!widget || families.has(widget.family)) continue;
    families.add(widget.family);
    const size = 'size' in entry ? entry.size : undefined;
    const item: LayoutItem = { id: widget.id, size: isWidgetSize(size) && widget.sizes.includes(size) ? size : widget.defaultSize };
    if ('stacked' in entry && entry.stacked === true) item.stacked = true;
    layout.push(item);
  }
  return cleanStacks(layout);
}

/** The looks of the family `id` belongs to, in meta order; empty for an unknown id. */
export function familyOf<W extends Pick<WidgetMeta, 'id' | 'family'>>(widgets: readonly W[], id: string): W[] {
  const family = widgets.find((w) => w.id === id)?.family;
  return family === undefined ? [] : widgets.filter((w) => w.family === family);
}

/** Board index of the look of `id`'s family (the board holds one look per family); -1 when none is placed. */
export function familyIndex(layout: Layout, id: string, widgets: readonly WidgetMeta[]): number {
  const looks = new Set(familyOf(widgets, id).map((look) => look.id));
  return layout.findIndex((item) => looks.has(item.id));
}

/**
 * Put the look `toId` at `index` in place of another look of its family: it keeps the place and the stack and moves
 * to the nearest size it offers. Another family and unknown ids leave the layout as it is.
 */
export function switchLook(layout: Layout, index: number, toId: string, widgets: readonly WidgetMeta[]): Layout {
  const item = layout[index];
  const target = widgets.find((w) => w.id === toId);
  if (!item || !target || !familyOf(widgets, item.id).includes(target)) return [...layout];
  const size = target.sizes.includes(item.size) ? item.size : nearestSize(target.sizes, item.size);
  return cleanStacks(layout.map((entry, i) => (i === index ? { ...entry, id: toId, size } : entry)));
}

const unstacked = ({ stacked: _, ...item }: LayoutItem): LayoutItem => item;

/** Whether a stacked item at `index` is valid: below a widget that is not stacked itself, neither of them at L. */
function stackFits(layout: Layout, index: number): boolean {
  const item = layout[index];
  const above = layout[index - 1];
  return Boolean(item && above && !above.stacked && item.size !== 'l' && above.size !== 'l');
}

/** Drop every stack flag the rules refuse: on the first item, a third widget, a pair with an L widget. */
function cleanStacks(layout: Layout): Layout {
  const clean: Layout = [];
  for (const item of layout) {
    clean.push(item);
    if (item.stacked && !stackFits(clean, clean.length - 1)) clean[clean.length - 1] = unstacked(item);
  }
  return clean;
}

/** Release the item at `index` from the widget above it, when it was stacked. */
const releaseAt = (layout: Layout, index: number): Layout => (layout[index]?.stacked ? layout.map((item, i) => (i === index ? unstacked(item) : item)) : layout);

export type StackPosition = 'above' | 'below';

/** Whether the widget at `index` can take a second widget above or below it: it stands alone and is not L. */
export function canTakeStack(layout: Layout, index: number): boolean {
  const item = layout[index];
  return Boolean(item && !item.stacked && !layout[index + 1]?.stacked && item.size !== 'l');
}

/**
 * Stack `item` above or below the widget at `target`; `from` is its board index when it moves, absent for a new widget.
 * A target that cannot take a stack, an L widget and a drop onto itself leave the layout unchanged.
 */
export function stackOnto(layout: Layout, item: LayoutItem, from: number | undefined, target: number, position: StackPosition): Layout {
  if (!canTakeStack(layout, target) || item.size === 'l' || from === target) return [...layout];
  const rest = from === undefined ? layout : removeWidget(layout, from);
  const at = from !== undefined && from < target ? target - 1 : target;
  // Either way the lower one of the pair lands at `at + 1` and carries the flag
  const placed = insertWidget(rest, item, position === 'below' ? at + 1 : at);
  return placed.map((entry, i) => (i === at + 1 ? { ...entry, stacked: true } : entry));
}

/** Take the widget at `index` out of its stack; it keeps its place in the list. */
export function releaseStack(layout: Layout, index: number): Layout {
  return [...releaseAt(layout, index)];
}

/** Board cells in order: an entry joins the one before it (a stack of two) when `joinsPrevious` allows it. */
export function groupStacks<T>(entries: readonly T[], joinsPrevious: (entry: T, previous: T) => boolean): T[][] {
  const groups: T[][] = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last?.length === 1 && joinsPrevious(entry, last[0])) last.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

/** The size a stack takes on the grid: the larger one of its widgets. */
export function stackSize(sizes: readonly WidgetSize[]): WidgetSize {
  return sizes.reduce((largest, size) => (ORDER.indexOf(size) > ORDER.indexOf(largest) ? size : largest), sizes[0] ?? 's');
}

/** Insert `item` at `index`, clamped to the list bounds; it starts alone and releases a widget stacked at that place. */
export function insertWidget(layout: Layout, item: LayoutItem, index: number): Layout {
  const at = Math.min(Math.max(index, 0), layout.length);
  const rest = releaseAt(layout, at);
  return [...rest.slice(0, at), unstacked(item), ...rest.slice(at)];
}

/** Move the widget at `from` to `to`; it leaves its stack, and no widget ends up stacked under a foreign one. */
export function moveWidget(layout: Layout, from: number, to: number): Layout {
  if (from === to || !layout[from] || to < 0 || to >= layout.length) return [...layout];
  const released = releaseAt(releaseAt(layout, from), from + 1);
  return releaseAt(moveItem(released, from, to), to + 1);
}

/** Index one step up or down; a neighbouring stack is passed as a whole. */
export function stepTarget(layout: Layout, index: number, delta: -1 | 1): number {
  if (delta === 1 && !layout[index + 1]?.stacked && layout[index + 2]?.stacked) return index + 2;
  if (delta === -1 && !layout[index]?.stacked && layout[index - 1]?.stacked) return index - 2;
  return index + delta;
}

/** Whether two layouts hold the same widgets, sizes and stacks in the same order. */
export function layoutsEqual(a: Layout, b: Layout): boolean {
  return a.length === b.length && a.every((item, i) => item.id === b[i].id && item.size === b[i].size && (item.stacked === true) === (b[i].stacked === true));
}

/** Change the size at `index`; sizes the widget does not offer leave the layout unchanged. */
export function resizeWidget(layout: Layout, index: number, size: WidgetSize, widgets: readonly WidgetMeta[]): Layout {
  const item = layout[index];
  const widget = item ? widgets.find((w) => w.id === item.id) : undefined;
  if (!item || !widget || !widget.sizes.includes(size)) return [...layout];
  return cleanStacks(layout.map((entry, i) => (i === index ? { ...entry, size } : entry)));
}

/** Remove the widget at `index`; a widget stacked under it stays on the board on its own. */
export function removeWidget(layout: Layout, index: number): Layout {
  if (!layout[index]) return [...layout];
  return releaseAt(layout.filter((_, i) => i !== index), index);
}

const GRID_COLUMNS = 12;
export type BoardDevice = 'desktop' | 'wideTablet' | 'tablet';
/** Grid columns a size asks for when rows are packed: desktops S a third, M a half; tablets S and M a half; L the full width. */
const BASE_SPANS: Readonly<Record<BoardDevice, Readonly<Record<WidgetSize, number>>>> = {
  desktop: { s: 4, m: 6, l: 12 },
  wideTablet: { s: 6, m: 6, l: 12 },
  tablet: { s: 6, m: 6, l: 12 },
};
/** On desktops and wide tablets an S next to an M keeps a third. */
const S_BESIDE_LARGER = 4;

/** Split `total` columns in proportion to `weights` (largest remainder; ties go to the earlier widget). */
function share(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, w) => acc + w, 0);
  const exact = weights.map((w) => (total * w) / sum);
  const spans = exact.map(Math.floor);
  let left = total - spans.reduce((acc, n) => acc + n, 0);
  const byRemainder = exact.map((value, i) => ({ i, rest: value - spans[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of byRemainder) {
    if (left === 0) break;
    spans[i] += 1;
    left -= 1;
  }
  return spans;
}

/**
 * Grid columns per widget, in board order: rows are packed like the grid places them (a widget that does not fit
 * starts the next row; tablets hold two widgets a row at most). A shared row spans the full width: on desktops and
 * wide tablets an S beside an M keeps a third and the M takes the rest; tablets and rows of S only share it evenly.
 * A widget alone in its row keeps its own span on desktops and takes the full width on tablets.
 */
export function rowSpans(sizes: readonly WidgetSize[], device: BoardDevice = 'desktop'): number[] {
  const base = BASE_SPANS[device];
  const spans: number[] = [];
  let row: WidgetSize[] = [];
  const closeRow = () => {
    if (row.length === 0) return;
    if (row.length === 1) {
      spans.push(device === 'desktop' ? base[row[0]] : GRID_COLUMNS);
      return;
    }
    const smalls = row.filter((size) => size === 's').length;
    if (smalls === row.length || device === 'tablet') {
      spans.push(...share(GRID_COLUMNS, row.map((size) => base[size])));
      return;
    }
    const larger = share(GRID_COLUMNS - smalls * S_BESIDE_LARGER, row.filter((size) => size !== 's').map((size) => base[size]));
    let next = 0;
    spans.push(...row.map((size) => (size === 's' ? S_BESIDE_LARGER : larger[next++])));
  };
  let used = 0;
  for (const size of sizes) {
    if (used + base[size] > GRID_COLUMNS) {
      closeRow();
      row = [];
      used = 0;
    }
    row.push(size);
    used += base[size];
  }
  closeRow();
  return spans;
}
