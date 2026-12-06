import { describe, it, expect, vi, afterEach } from 'vitest';
import { isOnlineOnKA, isExpired, getStatusLabel, statsFor } from '../status';
import { onlineTile } from '../online-tile';
import { NO_SYNC_LABEL } from '@/lib/stats/sync-labels';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const ad = (o: Partial<AdListItem>): AdListItem => ({ file: 'a.yaml', title: 'T', active: true, ...o }) as AdListItem;
const entry = (state: string, expiresAt: string | null = null) => ({ state, views: 0, watchlist: 0, replies: 0, expires_at: expiresAt, activated_at: null });

function stats(states: Record<string, string>, lastUpdated: string | null = '2026-11-26T11:48:00Z', expires: Record<string, string> = {}): StatsResponse {
  return {
    last_updated: lastUpdated,
    syncing: false,
    sync_status: null,
    ads: Object.fromEntries(Object.entries(states).map(([id, s]) => [id, entry(s, expires[id] ?? null)])),
  };
}

const ADS = [
  ad({ id: 1 }), // active on KA
  ad({ id: 2 }), // reserved on KA (paused) – counts as online
  ad({ id: 3 }), // expired on KA
  ad({ id: 4, is_orphaned: true }), // gone from KA, no stats entry
  ad({ id: 5, active: false }), // inactive locally but id known, not in stats
  ad({}), // draft
];
const STATS = stats({ '1': 'active', '2': 'paused', '3': 'expired' });

afterEach(() => vi.useRealTimers());

describe('isOnlineOnKA', () => {
  it('is true for active and reserved (paused), false for everything else', () => {
    expect(ADS.map((a) => isOnlineOnKA(a, STATS))).toEqual([true, true, false, false, false, false]);
  });

  it('is false without stats', () => {
    expect(isOnlineOnKA(ad({ id: 1 }), undefined)).toBe(false);
  });

  describe('live end date in the past: Kleinanzeigen\'s state wins', () => {
    const at = () => vi.useFakeTimers({ now: new Date(2026, 10, 26, 12, 0, 0) });
    const s = () => stats({ '1': 'active', '2': 'paused', '3': 'expired' }, undefined, { '1': '20.11.2026', '2': '20.11.2026', '3': '20.11.2026' });

    it('counts active and reserved ads as online and never marks them „Abgelaufen“', () => {
      at();
      for (const id of [1, 2]) {
        const a = ad({ id });
        expect(isOnlineOnKA(a, s())).toBe(true);
        expect(isExpired(a, s().ads[String(id)])).toBe(false);
        expect(getStatusLabel(a, s().ads[String(id)])).not.toBe('Abgelaufen');
      }
    });

    it('does not count an ad Kleinanzeigen reports as expired, and the badge says „Abgelaufen“', () => {
      at();
      const a = ad({ id: 3 });
      expect(isOnlineOnKA(a, s())).toBe(false);
      expect(getStatusLabel(a, s().ads['3'])).toBe('Abgelaufen');
    });

    it('keeps the date-based answer for an ad without any live state', () => {
      at();
      expect(isExpired(ad({ id: 9, updated_on: '2020-01-01T00:00:00Z' }))).toBe(true);
    });

    it('fresh snapshot (at or after the end date): KA active + past date → Aktiv and online', () => {
      at();
      const a = ad({ id: 1 });
      const fresh = stats({ '1': 'active' }, '2026-11-26T11:48:00Z', { '1': '20.11.2026' });
      expect(isOnlineOnKA(a, fresh)).toBe(true);
      expect(getStatusLabel(a, statsFor(a, fresh))).toBe('Aktiv');
    });

    it('stale snapshot (older than the end date): the date applies — Abgelaufen, not online, expired for the menu', () => {
      at();
      const a = ad({ id: 1 });
      const stale = stats({ '1': 'active' }, '2026-11-15T10:00:00Z', { '1': '20.11.2026' });
      expect(isOnlineOnKA(a, stale)).toBe(false);
      expect(isExpired(a, statsFor(a, stale))).toBe(true);
      expect(getStatusLabel(a, statsFor(a, stale))).toBe('Abgelaufen');
    });

    it('tile and list agree on both', () => {
      at();
      const mixed = [ad({ id: 1 }), ad({ id: 2 })];
      for (const last of ['2026-11-26T11:48:00Z', '2026-11-15T10:00:00Z']) {
        const s = stats({ '1': 'active', '2': 'active' }, last, { '1': '20.11.2026', '2': '3.12.2026' });
        expect(onlineTile(mixed, s, Date.now()).count).toBe(mixed.filter((a) => isOnlineOnKA(a, s)).length);
      }
      // end date 3.12. is not past: online under either snapshot
      expect(isOnlineOnKA(mixed[1], stats({ '2': 'active' }, '2026-11-15T10:00:00Z', { '2': '3.12.2026' }))).toBe(true);
    });
  });
});

describe('onlineTile', () => {
  it('counts exactly the ads the status=online list shows', () => {
    const tile = onlineTile(ADS, STATS, NOW);
    expect(tile.count).toBe(ADS.filter((a) => isOnlineOnKA(a, STATS)).length);
    expect(tile.count).toBe(2);
  });

  it('names the source and the age of the data, in two parts the tile may wrap between', () => {
    expect(onlineTile(ADS, STATS, NOW).sub).toEqual(['laut Kleinanzeigen,', 'Stand: vor 12 Min']);
  });

  it('shows no count and a tooltip while there was no sync yet', () => {
    const tile = onlineTile(ADS, stats({}, null), NOW);
    expect(tile.count).toBeNull();
    expect(tile.title).toBe(NO_SYNC_LABEL);
    expect(NO_SYNC_LABEL).toBe('Noch kein Abgleich mit Kleinanzeigen');
    expect(tile.sub).toBeUndefined();
  });

  it('shows no count before the stats arrived, without claiming a missing sync', () => {
    const tile = onlineTile(ADS, undefined, NOW);
    expect(tile.count).toBeNull();
    expect(tile.title).toBeUndefined();
  });

  it('counts 0 (not „–“) when a sync happened and nothing is online', () => {
    expect(onlineTile(ADS, stats({ '3': 'expired' }), NOW).count).toBe(0);
  });

  describe('online ads without a local file', () => {
    const withTitles = (list: Record<string, { state: string; title?: string; url?: string | null }>): StatsResponse => {
      const s = stats({});
      for (const [id, e] of Object.entries(list)) s.ads[id] = { ...entry(e.state), title: e.title, url: e.url };
      return s;
    };

    it('adds them to the count and says how many only exist on Kleinanzeigen', () => {
      const tile = onlineTile(ADS, withTitles({ '1': { state: 'active' }, '99': { state: 'active', title: 'Fremd' } }), NOW);
      expect(tile.count).toBe(2);
      expect(tile.kaOnlyNote).toBe('davon 1 nur auf Kleinanzeigen');
      expect(tile.duplicates).toBeUndefined();
    });

    it('ignores expired and deleted ones', () => {
      const tile = onlineTile(ADS, withTitles({ '98': { state: 'expired' }, '97': { state: 'deleted' } }), NOW);
      expect(tile.count).toBe(0);
      expect(tile.kaOnlyNote).toBeUndefined();
    });

    it('names a duplicate whose title equals a local ad (case and spaces ignored), with its link', () => {
      const local = [ad({ id: 1, title: 'Hemd kariert' })];
      const s = withTitles({ '1': { state: 'active', title: 'Hemd kariert' }, '99': { state: 'active', title: ' hemd KARIERT ', url: 'https://www.kleinanzeigen.de/s-anzeige/x/99' }, '98': { state: 'active', title: 'Etwas anderes' } });
      const tile = onlineTile(local, s, NOW);
      expect(tile.count).toBe(3);
      expect(tile.kaOnlyNote).toBe('davon 2 nur auf Kleinanzeigen');
      expect(tile.duplicates).toEqual([{ title: 'hemd KARIERT', url: 'https://www.kleinanzeigen.de/s-anzeige/x/99' }]);
    });

    it('has no duplicate for entries synced before titles were stored', () => {
      const tile = onlineTile([ad({ id: 1, title: 'T' })], withTitles({ '99': { state: 'active' } }), NOW);
      expect(tile.kaOnlyNote).toBe('davon 1 nur auf Kleinanzeigen');
      expect(tile.duplicates).toBeUndefined();
    });

    it('is no duplicate of a local draft or an expired local copy: only an online local ad has „the other live copy“', () => {
      const s = withTitles({ '2': { state: 'expired', title: 'Hemd' }, '99': { state: 'active', title: 'Hemd' } });
      const tile = onlineTile([ad({ title: 'Hemd' }), ad({ id: 2, title: 'Hemd' })], s, NOW);
      expect(tile.kaOnlyNote).toBe('davon 1 nur auf Kleinanzeigen');
      expect(tile.duplicates).toBeUndefined();
    });
  });
});
