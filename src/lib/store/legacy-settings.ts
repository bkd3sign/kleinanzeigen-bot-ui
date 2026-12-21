import { normalizeLayout } from '@/lib/dashboard/layout';
import { catalogFamilies, normalizeSeen } from '@/lib/dashboard/seen-widgets';
import { DEFAULT_LAYOUT, WIDGET_META } from '@/lib/dashboard/widget-meta';
import { readLegacyText } from './legacy-read';
import type { LegacySource } from './types';

// Where single values lived before `settings.json`: one small JSON file each. `read` answers null when the file or
// the value is absent (nothing to move) and throws when the file is broken (the runner quarantines a copy).

type Stored = Record<string, unknown>;

/** The parsed legacy file: null when missing, a throw when it is not a JSON object. */
function readObject(root: string, file: string): Stored | null {
  const text = readLegacyText(root, file);
  if (text === null) return null;
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('not an object');
  return raw as Stored;
}

const countValue = (raw: unknown): number => (Array.isArray(raw) ? raw.length : raw && typeof raw === 'object' ? Object.keys(raw).length : 1);

/** A legacy file holding one value under `field`; `pick` validates it (null = nothing usable). */
function field<T>(file: string, name: string, pick: (value: unknown) => T | null): LegacySource {
  return {
    file,
    read: (root) => {
      const value = readObject(root, file)?.[name];
      return value === undefined ? null : pick(value);
    },
    toTarget: (raw) => raw,
    count: countValue,
  };
}

const DASHBOARD_FILE = '.dashboard-layout.json';

/** A stored arrangement is kept as the board would show it: renamed ids followed, unknown ones dropped, `[]` kept. */
export const dashboardLayoutLegacy: LegacySource = field(DASHBOARD_FILE, 'layout', (raw) =>
  Array.isArray(raw) ? normalizeLayout(raw, WIDGET_META, DEFAULT_LAYOUT) : null,
);

/** A file without a seen list (an old one) counts everything that exists today as seen; no file moves nothing. */
export const dashboardSeenLegacy: LegacySource = {
  file: DASHBOARD_FILE,
  read: (root) => {
    const stored = readObject(root, DASHBOARD_FILE);
    if (!stored) return null;
    return Array.isArray(stored.seen_widgets) ? normalizeSeen(stored.seen_widgets, WIDGET_META) : catalogFamilies(WIDGET_META);
  },
  toTarget: (raw) => raw,
  count: countValue,
};

export const shippingReviewLegacy: LegacySource = field('.shipping-review.json', 'ids', (raw) =>
  Array.isArray(raw) ? raw.filter((id): id is number => typeof id === 'number') : null,
);

/** The whole file is the state (it has no wrapper). */
function wholeObject(file: string): LegacySource {
  return {
    file,
    read: (root) => readObject(root, file),
    toTarget: (raw) => raw,
    count: countValue,
  };
}

export const pushStateLegacy = wholeObject('.push-state.json');
export const pushQuotaWarnLegacy = wholeObject('.push-quota-warn.json');

export const botChannelLegacy = field('.temp/bot-channel.json', 'channel', (v) => (v === 'latest' || v === 'preview' ? v : null));
export const appVersionLegacy = field('.temp/app-version.json', 'version', (v) => (typeof v === 'string' && v ? v : null));
export const autoVisibleLegacy = field('.temp/browser-auto.json', 'visibleUntil', (v) => (typeof v === 'string' && v ? v : null));

/** `{ timestamp, ids }` of the last list of online ads. */
export const lastDownloadLegacy: LegacySource = {
  file: '.last_download_all.json',
  read: (root) => {
    const stored = readObject(root, '.last_download_all.json');
    if (!stored || !Array.isArray(stored.ids)) return null;
    return {
      timestamp: typeof stored.timestamp === 'string' ? stored.timestamp : '',
      ids: stored.ids.filter((id): id is number => typeof id === 'number'),
    };
  },
  toTarget: (raw) => raw,
  count: (raw) => (typeof raw === 'object' && raw !== null && 'ids' in raw && Array.isArray(raw.ids) ? raw.ids.length : 0),
};
