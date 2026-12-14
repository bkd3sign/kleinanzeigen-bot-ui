import fs from 'fs';
import path from 'path';
import { writeFileAtomicSync } from '@/lib/security/private-file';
import { normalizeLayout } from './layout';
import { catalogFamilies, normalizeSeen } from './seen-widgets';
import { DEFAULT_LAYOUT, WIDGET_META } from './widget-meta';
import type { Layout } from './widget-types';

const FILE = '.dashboard-layout.json';

export interface DashboardState {
  layout: Layout;
  /** Family ids the user has seen in the library */
  seen_widgets: string[];
}

type Stored = Record<string, unknown>;

/** The parsed file: `null` for none, `undefined` when it exists but is unreadable. */
function readStored(workspace: string): Stored | null | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(workspace, FILE), 'utf-8');
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined;
  }
  try {
    const raw: unknown = JSON.parse(text);
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Stored) : undefined;
  } catch {
    return undefined;
  }
}

const write = (workspace: string, content: Stored) =>
  writeFileAtomicSync(path.join(workspace, FILE), JSON.stringify(content, null, 2));

/**
 * The workspace's widget arrangement and seen families. A file without a seen list (every existing user, or none at
 * all) gets the current catalog stored as seen, so nothing that already exists shows as new; the arrangement itself
 * stays untouched (a missing one still means the default). An unreadable file is left alone.
 */
export function loadDashboard(workspace: string): DashboardState {
  const stored = readStored(workspace);
  if (stored === undefined) {
    return { layout: normalizeLayout(null, WIDGET_META, DEFAULT_LAYOUT), seen_widgets: catalogFamilies(WIDGET_META) };
  }
  const layout = normalizeLayout(stored?.layout, WIDGET_META, DEFAULT_LAYOUT);
  if (stored && Array.isArray(stored.seen_widgets)) {
    return { layout, seen_widgets: normalizeSeen(stored.seen_widgets, WIDGET_META) };
  }
  const seen_widgets = catalogFamilies(WIDGET_META);
  write(workspace, { ...stored, seen_widgets });
  return { layout, seen_widgets };
}

/**
 * Normalize and store the arrangement atomically. `seen` replaces the seen list; without it the stored list stays
 * (a file without one gets the whole catalog, as `loadDashboard` would). Returns what was stored.
 */
export function saveDashboard(workspace: string, layout: Layout, seen?: readonly string[]): DashboardState {
  const stored = normalizeLayout(layout, WIDGET_META, DEFAULT_LAYOUT);
  const previous = readStored(workspace)?.seen_widgets;
  const seen_widgets = seen
    ? normalizeSeen(seen, WIDGET_META)
    : Array.isArray(previous) ? normalizeSeen(previous, WIDGET_META) : catalogFamilies(WIDGET_META);
  write(workspace, { layout: stored, seen_widgets });
  return { layout: stored, seen_widgets };
}
