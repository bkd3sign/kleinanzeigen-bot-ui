// Which ads a `publish`/`update` run touches for an `--ads=` value, as far as the list data tells. The run
// dialog (confirmOutdatedRun) checks exactly these ads against the catalog before the job starts.

import type { AdListItem } from '@/types/ad';
import { getNextRepubDate } from './status';

/** Fallback of the bot's `republication_interval` when neither the ad nor the config sets one. */
export const DEFAULT_REPUBLICATION_INTERVAL = 7;

export interface RunTargetOptions {
  now?: Date;
  /** `ad_defaults.republication_interval` of the config; ads without their own interval use it. */
  defaultInterval?: number | null;
}

const KEYWORDS: Record<string, true> = { all: true, new: true, changed: true, due: true };

/** The bot skips inactive and archived ads, also when they are named by ID. */
const isRunnable = (ad: AdListItem): boolean => ad.active !== false && !ad.is_archived;

/**
 * Due like the bot's `is_ad_due_for_republication`: never published, no usable date at all, or at least
 * `interval` days since the last publish/update (`created_on` when never updated).
 */
function isDue(ad: AdListItem, now: Date, defaultInterval: number): boolean {
  if (!ad.id) return true;
  const interval = ad.republication_interval ?? defaultInterval;
  const next = getNextRepubDate({ ...ad, republication_interval: interval });
  return next === null || next.getTime() <= now.getTime();
}

function targetsOfToken(command: 'publish' | 'update', token: string, ads: AdListItem[], now: Date, defaultInterval: number): AdListItem[] {
  const published = (ad: AdListItem) => !!ad.id;
  const forCommand = (ad: AdListItem) => command === 'publish' || published(ad);
  const runnable = ads.filter((ad) => isRunnable(ad) && forCommand(ad));
  switch (token) {
    case 'all': return runnable;
    case 'new': return runnable.filter((ad) => !published(ad));
    case 'changed': return runnable.filter((ad) => published(ad) && ad.is_changed);
    case 'due': return runnable.filter((ad) => isDue(ad, now, defaultInterval));
    default: return runnable.filter((ad) => published(ad) && String(ad.id) === token);
  }
}

/**
 * Ads the run touches. Comma-separated values are split; every keyword (`all`, `new`, `changed`, `due`) and every ID adds its ads:
 * `all` = every active ad, `new` = active ads never published, `changed` = published ads whose content changed („Geändert“), `due` = see
 * isDue, else an ID. `update` only ever touches published ads.
 */
export function runTargets(command: 'publish' | 'update', adsOption: string, ads: AdListItem[], options: RunTargetOptions = {}): AdListItem[] {
  const now = options.now ?? new Date();
  const defaultInterval = options.defaultInterval ?? DEFAULT_REPUBLICATION_INTERVAL;
  const tokens = adsOption.split(',').map((t) => t.trim()).filter(Boolean);
  // The bot refuses a selector that mixes keywords and IDs: there is no run to check.
  const keywords = tokens.filter((t) => Object.hasOwn(KEYWORDS, t));
  if (keywords.length > 0 && keywords.length < tokens.length) return [];
  const hit = new Set<AdListItem>();
  for (const token of tokens) for (const ad of targetsOfToken(command, token, ads, now, defaultInterval)) hit.add(ad);
  return ads.filter((ad) => hit.has(ad));
}
