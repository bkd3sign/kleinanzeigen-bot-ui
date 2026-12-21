// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('../widget-meta', () => {
  const widget = (id: string, family: string, formerIds?: string[]) => ({
    id, family, formerIds, look: 'default', lookLabel: 'Standard', title: id, category: 'overview', description: '', helps: '',
    sizes: ['s', 'm'], defaultSize: 'm', sizeNotes: {}, data: [],
  });
  return {
    WIDGET_META: [widget('alpha', 'alpha'), widget('alpha-alt', 'alpha'), widget('beta', 'beta', ['beta-old']), widget('gamma', 'gamma')],
    DEFAULT_LAYOUT: [{ id: 'alpha', size: 'm' }],
  };
});

import { getSetting, setSetting } from '@/lib/store/settings';
import { StaleRevisionError } from '@/lib/store/types';
import { loadDashboard, saveDashboard } from '../layout-store';
import type { Layout } from '../widget-types';

const CATALOG = ['alpha', 'beta', 'gamma'];
const DEFAULT: Layout = [{ id: 'alpha', size: 'm' }];

let ws: string;

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-layout-'));
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('layout store', () => {
  it('shows the default layout with the catalog as seen and loadDashboard no longer writes on read', () => {
    expect(loadDashboard(ws)).toEqual({ layout: DEFAULT, seen_widgets: CATALOG, revision: 0 });
    expect(fs.existsSync(path.join(ws, '.data'))).toBe(false);
  });

  it('returns the stored seen list and the stored (even empty) layout untouched', async () => {
    await setSetting(ws, 'dashboard.layout', []);
    await setSetting(ws, 'dashboard.seenWidgets', ['alpha']);
    const before = fs.readFileSync(path.join(ws, '.data', 'settings.json'), 'utf-8');
    expect(loadDashboard(ws)).toEqual({ layout: [], seen_widgets: ['alpha'], revision: 1 });
    expect(fs.readFileSync(path.join(ws, '.data', 'settings.json'), 'utf-8')).toBe(before);
  });

  it('maps a renamed family through formerIds and ignores unknown ids', async () => {
    await setSetting(ws, 'dashboard.seenWidgets', ['beta-old', 'alpha-alt', 'removed']);
    expect(loadDashboard(ws).seen_widgets).toEqual(['beta', 'alpha']);
  });

  it('round-trips a saved layout', async () => {
    const layout = [{ id: 'gamma', size: 'm' as const }, { id: 'alpha', size: 's' as const }];
    expect((await saveDashboard(ws, layout)).layout).toEqual(layout);
    expect(loadDashboard(ws).layout).toEqual(layout);
  });

  it('normalizes before writing', async () => {
    const result = await saveDashboard(ws, [{ id: 'gone', size: 's' }, { id: 'alpha', size: 'm' }, { id: 'alpha-alt', size: 's' }]);
    expect(result.layout).toEqual([{ id: 'alpha', size: 'm' }]);
    expect(getSetting(ws, 'dashboard.layout')).toEqual([{ id: 'alpha', size: 'm' }]);
  });

  it('keeps an empty board empty', async () => {
    await saveDashboard(ws, []);
    expect(loadDashboard(ws).layout).toEqual([]);
  });

  it('keeps the stored seen list when a save carries none, and replaces it when it does', async () => {
    await setSetting(ws, 'dashboard.seenWidgets', ['alpha']);
    expect((await saveDashboard(ws, [])).seen_widgets).toEqual(['alpha']);
    expect(getSetting(ws, 'dashboard.seenWidgets')).toEqual(['alpha']);
    expect((await saveDashboard(ws, [], ['alpha', 'beta-old', 'nope'])).seen_widgets).toEqual(['alpha', 'beta']);
    expect(getSetting(ws, 'dashboard.seenWidgets')).toEqual(['alpha', 'beta']);
  });

  it('a save without a seen list while none is stored marks the catalog seen', async () => {
    await saveDashboard(ws, []);
    expect(getSetting(ws, 'dashboard.seenWidgets')).toEqual(CATALOG);
  });

  it('counts the revision up and refuses a save carrying a stale one', async () => {
    const first = await saveDashboard(ws, [], undefined, 0);
    expect(first.revision).toBe(1);
    const second = await saveDashboard(ws, DEFAULT, undefined, first.revision);
    expect(second.revision).toBe(2);
    await expect(saveDashboard(ws, [], undefined, first.revision)).rejects.toThrow(StaleRevisionError);
    expect(loadDashboard(ws)).toMatchObject({ layout: DEFAULT, revision: 2 });
  });

  it('three quick saves that each carry the revision of the one before get no conflict', async () => {
    let revision = loadDashboard(ws).revision;
    for (const size of ['s', 'm', 's'] as const) {
      revision = (await saveDashboard(ws, [{ id: 'alpha', size }], undefined, revision)).revision;
    }
    expect(revision).toBe(3);
  });
});
