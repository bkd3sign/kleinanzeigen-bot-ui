import { currentStats } from '@/lib/stats/current-stats';
import type { CurrentStats } from '@/types/stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { hasStats } from './ad-stats';

// Kept apart from `ad-stats.ts`: the stats loader reads that file, so it cannot import the loader back.

/** The current values of every ad, as the stats route serves them (without the sync state). */
export function readCurrentStats(ws: string): CurrentStats {
  return hasStats(ws) ? currentStats(loadStats(ws)) : { last_updated: null, ads: {} };
}
