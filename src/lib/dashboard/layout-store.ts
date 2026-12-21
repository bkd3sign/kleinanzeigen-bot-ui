import { getSetting, getSettingRevision, setSetting } from '@/lib/store/settings';
import { normalizeLayout } from './layout';
import { catalogFamilies, normalizeSeen } from './seen-widgets';
import { DEFAULT_LAYOUT, WIDGET_META } from './widget-meta';
import type { Layout } from './widget-types';

const LAYOUT_KEY = 'dashboard.layout';
const SEEN_KEY = 'dashboard.seenWidgets';

export interface DashboardState {
  layout: Layout;
  /** Family ids the user has seen in the library */
  seen_widgets: string[];
  /** Version of the arrangement; a save carrying another one is refused */
  revision: number;
}

/**
 * The workspace's widget arrangement and seen families. Nothing stored means the default arrangement, and the whole
 * catalog counts as seen so nothing that already exists shows as new. Reading never writes.
 */
export function loadDashboard(workspace: string): DashboardState {
  const stored = getSetting<Layout | null>(workspace, LAYOUT_KEY);
  const seen = getSetting<string[] | null>(workspace, SEEN_KEY);
  return {
    layout: normalizeLayout(stored, WIDGET_META, DEFAULT_LAYOUT),
    seen_widgets: seen ? normalizeSeen(seen, WIDGET_META) : catalogFamilies(WIDGET_META),
    revision: getSettingRevision(workspace, LAYOUT_KEY),
  };
}

/**
 * Normalize and store the arrangement. `seen` replaces the seen list; without it the stored list stays (none stored
 * yet gets the whole catalog, as `loadDashboard` shows it). `expectedRevision` makes a save from a stale view fail
 * with a StaleRevisionError. Returns what was stored.
 */
export async function saveDashboard(
  workspace: string,
  layout: Layout,
  seen?: readonly string[],
  expectedRevision?: number,
): Promise<DashboardState> {
  const stored = normalizeLayout(layout, WIDGET_META, DEFAULT_LAYOUT);
  const { revision } = await setSetting(workspace, LAYOUT_KEY, stored, expectedRevision);
  const previous = getSetting<string[] | null>(workspace, SEEN_KEY);
  const seen_widgets = seen ? normalizeSeen(seen, WIDGET_META) : previous ? normalizeSeen(previous, WIDGET_META) : catalogFamilies(WIDGET_META);
  if (seen || !previous) await setSetting(workspace, SEEN_KEY, seen_widgets);
  return { layout: stored, seen_widgets, revision };
}
