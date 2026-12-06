import { describe, it, expect } from 'vitest';
import type { StatsResponse } from '@/types/stats';
import { countedAds, uncountedNote, uncountedReason } from '../counted-ads';
import { ad } from './fixtures';

const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const stats = (entries: Record<string, string>): StatsResponse => ({
  last_updated: daysAgo(0),
  syncing: false,
  sync_status: 'ok',
  ads: Object.fromEntries(Object.entries(entries).map(([id, state]) => [id, { state, views: 0, watchlist: 0, replies: 0, expires_at: null, activated_at: null }])),
});

describe('uncountedReason', () => {
  it('counts active, reserved and changed ads', () => {
    const data = stats({ '1': 'active', '2': 'paused' });
    expect(uncountedReason(ad({ id: 1, updated_on: daysAgo(3) }), data)).toBeNull();
    expect(uncountedReason(ad({ id: 2, updated_on: daysAgo(3) }), data)).toBeNull();
    expect(uncountedReason(ad({ id: 3, updated_on: daysAgo(3), is_changed: true }))).toBeNull();
  });

  it('leaves out drafts, orphaned, deactivated and expired ads, in the order of the status badge', () => {
    expect(uncountedReason(ad({}))).toBe('draft');
    expect(uncountedReason(ad({ id: 1, is_orphaned: true, active: false }))).toBe('orphaned');
    expect(uncountedReason(ad({ id: 1, active: false }))).toBe('inactive');
    expect(uncountedReason(ad({ is_archived: true }))).toBe('inactive');
    expect(uncountedReason(ad({ id: 1, updated_on: daysAgo(90) }))).toBe('expired');
  });

  it('keeps an ad past its computed end date that Kleinanzeigen still lists after that date', () => {
    const data = stats({ '1': 'active' });
    data.ads['1'].snapshot_at = daysAgo(0);
    expect(uncountedReason(ad({ id: 1, updated_on: daysAgo(90) }), data)).toBeNull();
  });
});

describe('countedAds and uncountedNote', () => {
  it('splits the ads and names the left-out ones per reason', () => {
    const { counted, uncounted } = countedAds([
      ad({ id: 1, updated_on: daysAgo(1), file: 'a' }),
      ad({ file: 'draft-1' }),
      ad({ file: 'draft-2' }),
      ad({ id: 4, is_orphaned: true, file: 'o' }),
      ad({ id: 5, updated_on: daysAgo(90), file: 'e' }),
    ]);
    expect(counted.map((a) => a.file)).toEqual(['a']);
    expect(uncounted).toEqual({ draft: 2, orphaned: 1, expired: 1 });
    expect(uncountedNote(uncounted)).toBe('4 weitere Anzeigen nicht gezählt (2 Entwürfe, 1 verwaist, 1 abgelaufen)');
  });

  it('uses the singular for one ad and says nothing when every ad counts', () => {
    expect(uncountedNote({ inactive: 1 })).toBe('1 weitere Anzeige nicht gezählt (1 deaktiviert)');
    expect(uncountedNote({})).toBeNull();
  });
});
