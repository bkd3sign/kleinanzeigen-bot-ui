import { describe, it, expect } from 'vitest';
import { familyOf } from '../layout';
import { DATA_SOURCE_LABELS, DATA_SOURCE_REFRESH, DEFAULT_LAYOUT, WIDGET_CATEGORY_LABELS, WIDGET_META, sourceOf, sourcesOf } from '../widget-meta';
import type { WidgetSize } from '../widget-types';

const ALL_SIZES: WidgetSize[] = ['s', 'm', 'l'];
const KEBAB = /^[a-z]+(-[a-z]+)*$/;
const families = [...new Set(WIDGET_META.map((w) => w.family))];

describe('WIDGET_META', () => {
  it('has unique kebab-case ids', () => {
    const ids = WIDGET_META.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(KEBAB);
  });

  it('keeps the 21 dashboard cards as families, 7 of them with a second look and one with three', () => {
    expect(families).toHaveLength(21);
    expect(families.filter((family) => familyOf(WIDGET_META, family).length === 2)).toHaveLength(7);
    expect(families.filter((family) => familyOf(WIDGET_META, family).length === 3)).toEqual(['reputation']);
  });

  it('offers a non-empty size list that contains the default size', () => {
    for (const w of WIDGET_META) {
      expect(w.sizes.length, w.id).toBeGreaterThan(0);
      expect(w.sizes, w.id).toContain(w.defaultSize);
    }
  });

  it('has exactly one sizeNotes sentence per offered size and none for other sizes', () => {
    for (const w of WIDGET_META) {
      for (const size of ALL_SIZES) {
        if (w.sizes.includes(size)) expect(w.sizeNotes[size]?.trim(), `${w.id}/${size}`).toBeTruthy();
        else expect(w.sizeNotes[size], `${w.id}/${size}`).toBeUndefined();
      }
    }
  });

  it('declares no minimum widths: the chosen size decides the content on every device', () => {
    for (const w of WIDGET_META) expect('minWidth' in w, w.id).toBe(false);
  });

  it('keeps former ids unique and apart from the live ids', () => {
    const ids = new Set(WIDGET_META.map((w) => w.id));
    const former = WIDGET_META.flatMap((w) => w.formerIds ?? []);
    expect(new Set(former).size).toBe(former.length);
    for (const id of former) expect(ids.has(id), id).toBe(false);
  });

  it('groups looks into families: the first look carries the family id, the others „<family>-<look>“', () => {
    for (const family of families) {
      const members = familyOf(WIDGET_META, family);
      expect(members[0].id, family).toBe(family);
      for (const member of members.slice(1)) expect(member.id, family).toBe(`${family}-${member.look}`);
      const looks = members.map((m) => m.look);
      expect(new Set(looks).size, family).toBe(looks.length);
      const labels = members.map((m) => m.lookLabel.trim());
      expect(new Set(labels).size, family).toBe(labels.length);
      for (const member of members) {
        expect(member.look, member.id).toMatch(KEBAB);
        expect(member.lookLabel.trim(), member.id).toBeTruthy();
        expect([member.title, member.category], member.id).toEqual([members[0].title, members[0].category]);
      }
      if (members.length === 1) expect([members[0].look, members[0].lookLabel], family).toEqual(['default', 'Standard']);
    }
  });

  it('keeps the members of a family next to each other', () => {
    const order = WIDGET_META.map((w) => w.family);
    for (const family of families) {
      const first = order.indexOf(family);
      const last = order.lastIndexOf(family);
      expect(order.slice(first, last + 1).every((f) => f === family), family).toBe(true);
    }
  });

  it('labels every category and data source it uses', () => {
    for (const w of WIDGET_META) {
      expect(WIDGET_CATEGORY_LABELS[w.category], w.id).toBeTruthy();
      expect(w.data.length, w.id).toBeGreaterThan(0);
      for (const source of sourcesOf(w)) expect(DATA_SOURCE_LABELS[source] && DATA_SOURCE_REFRESH[source], w.id).toBeTruthy();
    }
  });

  it('names the source of an input and lists each source once', () => {
    expect(sourceOf('ad-stats/totals')).toBe('stats');
    expect(sourceOf('live:schedules')).toBe('schedules');
    expect(sourceOf('jobs/summary')).toBe('jobs');
    expect(sourcesOf({ data: ['ads', 'ad-stats/current', 'ad-stats/totals', 'price-suggestions/latest'] })).toEqual(['ads', 'stats']);
  });
});

describe('DEFAULT_LAYOUT', () => {
  it('lists every placed family once with a size it offers', () => {
    expect(new Set(DEFAULT_LAYOUT.map((w) => w.id)).size).toBe(DEFAULT_LAYOUT.length);
    for (const item of DEFAULT_LAYOUT) {
      const meta = WIDGET_META.find((w) => w.id === item.id);
      expect(meta, item.id).toBeTruthy();
      expect(meta?.sizes, item.id).toContain(item.size);
    }
  });
});
