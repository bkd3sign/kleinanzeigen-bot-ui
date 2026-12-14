import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('../widget-meta', () => {
  const widget = (id: string, family: string, formerIds?: string[]) => ({
    id, family, formerIds, look: 'default', lookLabel: 'Standard', title: id, category: 'overview', description: '', helps: '',
    sizes: ['s', 'm'], defaultSize: 'm', sizeNotes: {}, needs: [],
  });
  return {
    WIDGET_META: [widget('alpha', 'alpha'), widget('alpha-alt', 'alpha'), widget('beta', 'beta', ['beta-old']), widget('gamma', 'gamma')],
    DEFAULT_LAYOUT: [{ id: 'alpha', size: 'm' }],
  };
});

import { loadDashboard, saveDashboard } from '../layout-store';

const CATALOG = ['alpha', 'beta', 'gamma'];
const DEFAULT = [{ id: 'alpha', size: 'm' }];

let ws: string;
const file = () => path.join(ws, '.dashboard-layout.json');
const stored = () => JSON.parse(fs.readFileSync(file(), 'utf-8'));

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-layout-'));
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('layout store', () => {
  it('returns the default layout and stores the catalog as seen when no file exists', () => {
    expect(loadDashboard(ws)).toEqual({ layout: DEFAULT, seen_widgets: CATALOG });
    // The arrangement stays unset: only the seen list is written
    expect(stored()).toEqual({ seen_widgets: CATALOG });
  });

  it('keeps an unreadable file untouched and shows nothing as new', () => {
    fs.writeFileSync(file(), '{not json');
    expect(loadDashboard(ws)).toEqual({ layout: DEFAULT, seen_widgets: CATALOG });
    expect(fs.readFileSync(file(), 'utf-8')).toBe('{not json');
  });

  it('adds the seen list to an old file and leaves its layout as it was', () => {
    fs.writeFileSync(file(), JSON.stringify({ layout: [{ id: 'gamma', size: 's' }] }));
    expect(loadDashboard(ws)).toEqual({ layout: [{ id: 'gamma', size: 's' }], seen_widgets: CATALOG });
    expect(stored()).toEqual({ layout: [{ id: 'gamma', size: 's' }], seen_widgets: CATALOG });
  });

  it('returns the stored seen list and does not rewrite the file', () => {
    const content = JSON.stringify({ layout: [], seen_widgets: ['alpha'] });
    fs.writeFileSync(file(), content);
    expect(loadDashboard(ws)).toEqual({ layout: [], seen_widgets: ['alpha'] });
    expect(fs.readFileSync(file(), 'utf-8')).toBe(content);
  });

  it('maps a renamed family through formerIds and ignores unknown ids', () => {
    fs.writeFileSync(file(), JSON.stringify({ layout: [], seen_widgets: ['beta-old', 'alpha-alt', 'removed', 7] }));
    expect(loadDashboard(ws).seen_widgets).toEqual(['beta', 'alpha']);
  });

  it('round-trips a saved layout', () => {
    const layout = [{ id: 'gamma', size: 'm' as const }, { id: 'alpha', size: 's' as const }];
    expect(saveDashboard(ws, layout).layout).toEqual(layout);
    expect(loadDashboard(ws).layout).toEqual(layout);
  });

  it('normalizes before writing', () => {
    const result = saveDashboard(ws, [{ id: 'gone', size: 's' }, { id: 'alpha', size: 'm' }, { id: 'alpha-alt', size: 's' }]);
    expect(result.layout).toEqual([{ id: 'alpha', size: 'm' }]);
    expect(stored().layout).toEqual([{ id: 'alpha', size: 'm' }]);
  });

  it('keeps an empty board empty', () => {
    saveDashboard(ws, []);
    expect(loadDashboard(ws).layout).toEqual([]);
  });

  it('keeps the stored seen list when a save carries none, and replaces it when it does', () => {
    fs.writeFileSync(file(), JSON.stringify({ layout: [], seen_widgets: ['alpha'] }));
    expect(saveDashboard(ws, []).seen_widgets).toEqual(['alpha']);
    expect(stored().seen_widgets).toEqual(['alpha']);
    expect(saveDashboard(ws, [], ['alpha', 'beta-old', 'nope']).seen_widgets).toEqual(['alpha', 'beta']);
    expect(stored().seen_widgets).toEqual(['alpha', 'beta']);
  });

  it('a save without a seen list on a file without one marks the catalog seen', () => {
    saveDashboard(ws, []);
    expect(stored().seen_widgets).toEqual(CATALOG);
  });
});
