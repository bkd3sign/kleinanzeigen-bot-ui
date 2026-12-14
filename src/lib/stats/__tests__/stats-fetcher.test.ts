import { describe, it, expect } from 'vitest';
import { buildStatsEntry, kaSyncMessage } from '../stats-fetcher';

describe('kaSyncMessage', () => {
  it('names the outcome of every sync result for the job log', () => {
    const empty = kaSyncMessage({ status: 'ok', ads: [] });
    expect(empty).toContain('unverändert');
    expect(empty).not.toContain('aktualisiert');
    const two = kaSyncMessage({ status: 'ok', ads: [{ id: 1 }, { id: 2 }] as never });
    expect(two).toContain('2 Anzeigen aktualisiert');
    expect(kaSyncMessage({ status: 'no-session' })).toContain('keine Kleinanzeigen-Sitzung');
    expect(kaSyncMessage({ status: 'expired' })).toContain('Sitzung abgelaufen');
    expect(kaSyncMessage({ status: 'unreachable' })).toContain('nicht erreichbar');
    expect(kaSyncMessage({ status: 'blocked' })).toContain('abgelehnt');
  });

  it('says why a busy browser defers the sync', () => {
    expect(kaSyncMessage({ status: 'deferred' })).toBe(
      'Status-Abgleich wartet: Ein Bot-Lauf nutzt gerade den Browser, ohne Browser lässt Kleinanzeigen keinen Abruf zu – wird nach dem Lauf nachgeholt',
    );
  });
});

describe('buildStatsEntry', () => {
  it('maps all KA management API fields', () => {
    const entry = buildStatsEntry({
      id: 123,
      title: 'Test Anzeige',
      price: '100 € VB',
      category: 'Sport',
      imageCount: 5,
      viewCount: 14,
      watchCount: 3,
      replies: 2,
      state: 'active',
      activationDate: '07.04.2026',
      endDate: '21.06.2026',
    });
    expect(entry).toEqual({
      views: 14,
      watchlist: 3,
      replies: 2,
      state: 'active',
      activated_at: '07.04.2026',
      expires_at: '21.06.2026',
      title: 'Test Anzeige',
      url: null,
    });
  });

  it('links the ad on Kleinanzeigen from its seoUrl path', () => {
    const entry = buildStatsEntry(
      { id: 1, title: 'A', price: '', category: '', imageCount: 0, viewCount: 0, watchCount: 0, replies: 0, state: 'active', seoUrl: '/s-anzeige/a/1-2-3' },
    );
    expect(entry.url).toBe('https://www.kleinanzeigen.de/s-anzeige/a/1-2-3');
  });

  it('uses 0 for missing viewCount, watchCount and replies', () => {
    const entry = buildStatsEntry(
      { id: 456, title: 'X', price: '', category: '', imageCount: 0, viewCount: 0, watchCount: 0, replies: 0, state: 'active' },
    );
    expect(entry.views).toBe(0);
    expect(entry.watchlist).toBe(0);
    expect(entry.replies).toBe(0);
  });

  it('returns null for missing optional date fields', () => {
    const entry = buildStatsEntry(
      { id: 789, title: 'Y', price: '', category: '', imageCount: 0, viewCount: 5, watchCount: 1, replies: 0, state: 'active' },
    );
    expect(entry.activated_at).toBeNull();
    expect(entry.expires_at).toBeNull();
  });

  it('returns null for empty endDate and activationDate strings', () => {
    const entry = buildStatsEntry(
      { id: 789, title: 'Z', price: '', category: '', imageCount: 0, viewCount: 5, watchCount: 1, replies: 0, state: 'active', endDate: '', activationDate: '' },
    );
    expect(entry.expires_at).toBeNull();
    expect(entry.activated_at).toBeNull();
  });

  it('carries the given Kleinanzeigen listing position (ka_order)', () => {
    const entry = buildStatsEntry(
      { id: 1, title: 'A', price: '', category: '', imageCount: 0, viewCount: 0, watchCount: 0, replies: 0, state: 'active' },
      3,
    );
    expect(entry.ka_order).toBe(3);
  });

  it('omits ka_order without a position (not part of the synced listing)', () => {
    const entry = buildStatsEntry(
      { id: 1, title: 'A', price: '', category: '', imageCount: 0, viewCount: 0, watchCount: 0, replies: 0, state: 'active' },
    );
    expect(entry).not.toHaveProperty('ka_order');
  });
});
