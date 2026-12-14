import { describe, it, expect, vi, afterEach } from 'vitest';
import { getNextRepubDate, getExpiryDate, formatExpiry, expiryTitle, parseKaDate, formatKaDate, statsFor, isExpired, isExpiringSoon, getExpiryDaysLeft, isLiveDeletable, getStatusLabel, getStatusVariant, statusBadgeText, catalogSecondaryLabel, reservedTitleHint, statusTitle, waitingHint, STATUS_ORDER, syncStatusStats, isOnlineOnKA, isReserved, kaStateFor, SYNC_STATUS_HINT } from '../status';
import type { AdStatsEntry } from '@/types/stats';
import type { AdListItem } from '@/types/ad';

function makeAd(overrides: Partial<AdListItem> = {}): AdListItem {
  return {
    file: 'ad_test.yaml',
    title: 'Test',
    active: true,
    price_reduction_count: 0,
    ...overrides,
  } as AdListItem;
}

describe('formatKaDate', () => {
  it('formats as D.M.YYYY without padding', () => {
    expect(formatKaDate(new Date(2026, 5, 1))).toBe('1.6.2026');
    expect(formatKaDate(new Date(2026, 11, 24))).toBe('24.12.2026');
  });

  it('round-trips with parseKaDate', () => {
    expect(formatKaDate(parseKaDate('3.2.2027') as Date)).toBe('3.2.2027');
  });
});

describe('statsFor', () => {
  const stats = { ads: { '5': { state: 'active' } } } as unknown as Parameters<typeof statsFor>[1];

  it('returns the entry of a known id', () => {
    expect(statsFor({ id: 5 }, stats)?.state).toBe('active');
  });

  it('returns undefined for drafts, unknown ids and missing stats', () => {
    expect(statsFor({}, stats)).toBeUndefined();
    expect(statsFor({ id: 6 }, stats)).toBeUndefined();
    expect(statsFor({ id: 5 }, undefined)).toBeUndefined();
  });
});

describe('getNextRepubDate', () => {
  it('returns null when no base date', () => {
    expect(getNextRepubDate(makeAd({ republication_interval: 7 }))).toBeNull();
  });

  it('returns null when no interval', () => {
    expect(getNextRepubDate(makeAd({ updated_on: '2026-01-01T00:00:00Z' }))).toBeNull();
  });

  it('returns null for invalid date', () => {
    expect(getNextRepubDate(makeAd({ updated_on: 'not-a-date', republication_interval: 7 }))).toBeNull();
  });

  it('calculates from updated_on + interval (bot due at ad_age >= interval, fix #1099)', () => {
    const ad = makeAd({ updated_on: '2026-01-01T00:00:00Z', republication_interval: 7 });
    const result = getNextRepubDate(ad);
    // Bot: ad_age.days >= 7 → earliest at day 7 → Jan 1 + 7 = Jan 8
    expect(result).toEqual(new Date('2026-01-08T00:00:00Z'));
  });

  it('falls back to created_on when no updated_on', () => {
    const ad = makeAd({ created_on: '2026-03-10T12:00:00Z', republication_interval: 14 });
    const result = getNextRepubDate(ad);
    // Mar 10 + 14d = Mar 24
    expect(result).toEqual(new Date('2026-03-24T12:00:00Z'));
  });

  it('prefers updated_on over created_on', () => {
    const ad = makeAd({
      created_on: '2026-01-01T00:00:00Z',
      updated_on: '2026-02-01T00:00:00Z',
      republication_interval: 7,
    });
    const result = getNextRepubDate(ad);
    // Feb 1 + 7d = Feb 8
    expect(result).toEqual(new Date('2026-02-08T00:00:00Z'));
  });
});

describe('getExpiryDate', () => {
  it('returns null when no base date', () => {
    expect(getExpiryDate(makeAd())).toBeNull();
  });

  it('returns null for invalid date', () => {
    expect(getExpiryDate(makeAd({ updated_on: 'not-a-date' }))).toBeNull();
  });

  it('calculates updated_on + 60 days as an estimate', () => {
    const ad = makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z' });
    expect(getExpiryDate(ad)).toEqual({ date: new Date('2026-03-02T00:00:00Z'), source: 'estimate' });
  });

  it('falls back to created_on', () => {
    const ad = makeAd({ id: 1, created_on: '2026-01-01T00:00:00Z' });
    expect(getExpiryDate(ad)).toEqual({ date: new Date('2026-03-02T00:00:00Z'), source: 'estimate' });
  });

  it('prefers updated_on over created_on', () => {
    const ad = makeAd({ id: 1, created_on: '2026-01-01T00:00:00Z', updated_on: '2026-02-01T00:00:00Z' });
    expect(getExpiryDate(ad)).toEqual({ date: new Date('2026-04-02T00:00:00Z'), source: 'estimate' });
  });

  it('is null for a draft (no id): it has no end date at all', () => {
    expect(getExpiryDate(makeAd({ created_on: '2026-01-01T00:00:00Z', updated_on: '2026-02-01T00:00:00Z' }))).toBeNull();
  });
});

describe('getExpiryDate without a live date', () => {
  it('is null for an online-confirmed ad (never expires)', () => {
    expect(getExpiryDate(makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z', is_online: true }))).toBeNull();
  });

  it('is updated_on + 60 days (estimate) for an offline ad', () => {
    expect(getExpiryDate(makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z', is_online: false }))).toEqual({ date: new Date('2026-03-02T00:00:00Z'), source: 'estimate' });
  });

  it('prefers the live date even for an online ad and marks it live', () => {
    const stats = { views: 0, watchlist: 0, replies: 0, state: 'active', expires_at: '21.06.2026', activated_at: null };
    expect(getExpiryDate(makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z', is_online: true }), stats)).toEqual({ date: new Date(2026, 5, 21), source: 'live' });
  });
});

describe('expiry display', () => {
  it('shows a live date plain and an estimated one with the marker', () => {
    expect(formatExpiry({ date: new Date(2026, 5, 21), source: 'live' })).toBe('21.6.2026');
    expect(formatExpiry({ date: new Date(2026, 5, 21), source: 'estimate' })).toBe('21.6.2026 (geschätzt)');
  });

  it('explains the estimate only for estimated dates', () => {
    const live = { date: new Date(2026, 5, 21), source: 'live' } as const;
    const estimate = { date: new Date(2026, 5, 21), source: 'estimate' } as const;
    expect(expiryTitle(live, makeAd({ id: 1 }))).toBeUndefined();
    expect(expiryTitle(estimate, makeAd({ id: 1 }))).toBe('Kein Live-Datum von Kleinanzeigen – wird beim nächsten Abgleich ersetzt');
  });

  it('promises no replacement for an orphaned ad: a sync only confirms it is gone', () => {
    const estimate = { date: new Date(2026, 5, 21), source: 'estimate' } as const;
    expect(expiryTitle(estimate, makeAd({ id: 1, is_orphaned: true }))).toBe('Kein Live-Datum von Kleinanzeigen');
  });
});

describe('status labels with a live date stay unchanged', () => {
  const live = (expires_at: string) => ({ views: 0, watchlist: 0, replies: 0, state: 'active', expires_at, activated_at: null });
  const daysAhead = (n: number) => {
    const d = new Date(Date.now() + n * 86400000);
    return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
  };

  it('Aktiv / Läuft bald ab follow the live end date; Abgelaufen needs a KA state that is not listed', () => {
    const ad = makeAd({ id: 1, created_on: '2020-01-01T00:00:00Z', updated_on: '2020-01-01T00:00:00Z', is_online: true });
    expect(getStatusLabel(ad, live(daysAhead(30)))).toBe('Aktiv');
    expect(getStatusLabel(ad, live(daysAhead(3)))).toBe('Läuft bald ab');
    expect(getStatusLabel(ad, { ...live(daysAhead(-3)), state: 'expired' })).toBe('Abgelaufen');
  });

  it('KA state active/paused beats a passed end date: no „Abgelaufen“, still online', () => {
    const ad = makeAd({ id: 1, created_on: '2020-01-01T00:00:00Z', updated_on: '2020-01-01T00:00:00Z', is_online: true });
    expect(isExpired(ad, live(daysAhead(-3)))).toBe(false);
    expect(getStatusLabel(ad, live(daysAhead(-3)))).toBe('Aktiv');
    expect(getStatusLabel(ad, { ...live(daysAhead(-3)), state: 'paused' })).toBe('Reserviert');
  });

  it('without a live state the date decides as before', () => {
    const ad = makeAd({ id: 1, created_on: '2020-01-01T00:00:00Z', updated_on: '2020-01-01T00:00:00Z', is_online: false });
    expect(isExpired(ad)).toBe(true);
  });

  it('Reserviert beats the live date', () => {
    const ad = makeAd({ id: 1, is_online: true });
    expect(getStatusLabel(ad, { ...live(daysAhead(3)), state: 'paused' })).toBe('Reserviert');
  });
});

describe('parseKaDate', () => {
  it('rejects impossible dates instead of rolling over', () => {
    expect(parseKaDate('31.02.2026')).toBeNull();
    expect(parseKaDate('29.02.2026')).toBeNull();
  });

  it('accepts real dates incl. leap day', () => {
    expect(parseKaDate('29.02.2024')).toEqual(new Date(2024, 1, 29));
    expect(parseKaDate('1.3.2026')).toEqual(new Date(2026, 2, 1));
  });
});

describe('isExpired', () => {
  afterEach(() => vi.useRealTimers());

  it('returns false for drafts (no id)', () => {
    const ad = makeAd({ updated_on: '2020-01-01T00:00:00Z' });
    expect(isExpired(ad)).toBe(false);
  });

  it('returns false when no base date', () => {
    const ad = makeAd({ id: 123 });
    expect(isExpired(ad)).toBe(false);
  });

  it('returns true when past 60 days', () => {
    vi.useFakeTimers({ now: new Date('2026-04-01T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Jan 1 + 60d = Mar 2. Now: Apr 1. Expired.
    expect(isExpired(ad)).toBe(true);
  });

  it('returns false when within 60 days', () => {
    vi.useFakeTimers({ now: new Date('2026-02-15T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Feb 15. Not expired.
    expect(isExpired(ad)).toBe(false);
  });

  it('returns true exactly at 60 days', () => {
    vi.useFakeTimers({ now: new Date('2026-03-02T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2 00:00. Now: Mar 2 00:00. Expired.
    expect(isExpired(ad)).toBe(true);
  });
});

describe('isExpiringSoon', () => {
  afterEach(() => vi.useRealTimers());

  it('returns false for drafts', () => {
    vi.useFakeTimers({ now: new Date('2026-02-25T00:00:00Z') });
    const ad = makeAd({ updated_on: '2026-01-01T00:00:00Z' });
    expect(isExpiringSoon(ad)).toBe(false);
  });

  it('returns true within 7 days of 60-day expiry', () => {
    vi.useFakeTimers({ now: new Date('2026-02-25T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Feb 25. 5 days left → within 7-day window.
    expect(isExpiringSoon(ad)).toBe(true);
  });

  it('returns false when more than 7 days left', () => {
    vi.useFakeTimers({ now: new Date('2026-02-15T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Feb 15. 15 days left → outside window.
    expect(isExpiringSoon(ad)).toBe(false);
  });

  it('returns false when already expired', () => {
    vi.useFakeTimers({ now: new Date('2026-04-01T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Apr 1. Already expired → not "expiring soon".
    expect(isExpiringSoon(ad)).toBe(false);
  });

  it('returns true at exactly 7 days before expiry', () => {
    vi.useFakeTimers({ now: new Date('2026-02-23T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Feb 23. Exactly 7 days → within window.
    expect(isExpiringSoon(ad)).toBe(true);
  });
});

// KA's management API reports the real end date (stats.expires_at, "D.M.YYYY"). A renewed or
// re-downloaded ad keeps its old created_on/updated_on, so the 60-day math alone misreads it.
describe('expiry from the live end date', () => {
  afterEach(() => vi.useRealTimers());
  const stats = (expires_at: string | null) => ({ views: 0, watchlist: 0, replies: 0, state: 'active', expires_at, activated_at: null });
  const oldAd = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z' }); // date math: expired since Mar 2

  it('uses the live end date for the expiry date', () => {
    expect(getExpiryDate(oldAd, stats('21.06.2026'))).toEqual({ date: new Date(2026, 5, 21), source: 'live' });
  });

  it('falls back to the date math when the live date is missing or malformed', () => {
    expect(getExpiryDate(oldAd, stats(null))).toEqual({ date: new Date('2026-03-02T00:00:00Z'), source: 'estimate' });
    expect(getExpiryDate(oldAd, stats('bald'))).toEqual({ date: new Date('2026-03-02T00:00:00Z'), source: 'estimate' });
  });

  it('is not expired while KA still lists the ad, even when the date math says so', () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 10, 12) });
    expect(isExpired(oldAd, stats('21.06.2026'))).toBe(false);
    expect(getStatusLabel(oldAd, stats('21.06.2026'))).toBe('Aktiv');
  });

  it('counts the end date itself as still online and expiring soon', () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 21, 18) });
    expect(isExpired(oldAd, stats('21.06.2026'))).toBe(false);
    expect(isExpiringSoon(oldAd, stats('21.06.2026'))).toBe(true);
    expect(getExpiryDaysLeft(oldAd, stats('21.06.2026'))).toBe(1);
  });

  it('is expired the day after the live end date when KA reports the ad as expired', () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 22, 8) });
    expect(isExpired(oldAd, { ...stats('21.06.2026'), state: 'expired' })).toBe(true);
  });

  it('is not expired the day after the live end date while KA still says active', () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 22, 8) });
    expect(isExpired(oldAd, stats('21.06.2026'))).toBe(false);
  });

  // 25.10.2026 has 25 hours in Europe/Berlin: end date + 24 h would end the day at 23:00.
  it('keeps the whole end date online on a DST change day', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 25, 23, 30) });
    expect(isExpired(oldAd, { ...stats('25.10.2026'), state: 'expired' })).toBe(false);
  });

  // Without stats (e.g. no KA session yet) a downloaded ad keeps its original created_on/updated_on;
  // if the last download confirmed it online, it is not expired.
  it('never marks an online-confirmed ad without a live end date as expired or expiring', () => {
    vi.useFakeTimers({ now: new Date('2026-04-01T00:00:00Z') });
    const ad = makeAd({ id: 123, updated_on: '2026-01-01T00:00:00Z', is_online: true });
    expect(isExpired(ad)).toBe(false);
    expect(isExpiringSoon(ad)).toBe(false);
    expect(getStatusLabel(ad)).toBe('Aktiv');
  });

  it('still trusts a passed live end date for an online-confirmed ad whose KA state is not listed', () => {
    vi.useFakeTimers({ now: new Date(2026, 10, 8, 12) });
    expect(isExpired(makeAd({ id: 1, is_online: true }), { ...stats('01.11.2026'), state: 'expired' })).toBe(true);
  });
});

describe('getStatusLabel', () => {
  it('returns Entwurf for an ad without id', () => {
    expect(getStatusLabel(makeAd())).toBe('Entwurf');
  });

  it('returns Reserviert when stats report paused', () => {
    expect(getStatusLabel(makeAd({ id: 1 }), { state: 'paused' } as never)).toBe('Reserviert');
  });

  it('ignores "reserviert" in the title — only the KA state counts', () => {
    expect(getStatusLabel(makeAd({ id: 1, active: true, title: 'Fahrrad (reserviert)' }), { state: 'active' } as never)).toBe('Aktiv');
  });

  it('a reserved ad stays Reserviert although the sync flagged it inactive', () => {
    expect(getStatusLabel(makeAd({ id: 1, active: false }), { state: 'paused' } as never)).toBe('Reserviert');
  });

  it('returns Verwaist for an orphaned ad even when also inactive (orphaned wins over Inaktiv)', () => {
    expect(getStatusLabel(makeAd({ id: 1, active: false, is_orphaned: true }))).toBe('Verwaist');
  });

  it('returns Inaktiv for an inactive ad that is still online (not orphaned)', () => {
    expect(getStatusLabel(makeAd({ id: 1, active: false, is_orphaned: false }))).toBe('Inaktiv');
  });

  it('returns Aktiv for an active, online, unchanged ad', () => {
    expect(getStatusLabel(makeAd({ id: 1, active: true, is_orphaned: false }))).toBe('Aktiv');
  });

  describe('catalog issues', () => {
    const outdated = [{ kind: 'category-missing' as const }];
    const incomplete = [{ kind: 'required-missing' as const, key: 'schaden_s', label: 'Fahrzeugzustand' }];

    it('returns Veraltet for an ad whose category is gone', () => {
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: outdated }))).toBe('Veraltet');
    });

    it('returns Unvollständig for an ad with an empty required field', () => {
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: incomplete }))).toBe('Unvollständig');
    });

    it('Verwaist beats Veraltet beats Unvollständig beats Inaktiv', () => {
      const ad = makeAd({ id: 1, active: false, is_orphaned: true, catalog_issues: [...outdated, ...incomplete] });
      expect(getStatusLabel(ad)).toBe('Verwaist');
      expect(getStatusLabel({ ...ad, is_orphaned: false })).toBe('Veraltet');
      expect(getStatusLabel({ ...ad, is_orphaned: false, catalog_issues: incomplete })).toBe('Unvollständig');
      expect(getStatusLabel({ ...ad, is_orphaned: false, catalog_issues: [] })).toBe('Inaktiv');
    });

    it('keeps one order for badge, sort and filter', () => {
      expect(STATUS_ORDER).toEqual(['Wartet', 'Entwurf', 'Reserviert', 'Verwaist', 'Veraltet', 'Unvollständig', 'Inaktiv', 'Abgelaufen', 'Läuft bald ab', 'Geändert', 'Aktiv']);
    });

    it('names the reasons in the badge tooltip', () => {
      expect(statusTitle(makeAd({ id: 1, catalog_issues: [...outdated, ...incomplete] }), 'Veraltet')).toBe('Kategorie gibt es nicht mehr – bitte neu wählen');
      expect(statusTitle(makeAd({ id: 1, catalog_issues: incomplete }), 'Unvollständig')).toBe('Pflichtfeld ‚Fahrzeugzustand‘ fehlt');
    });

    it('an ad with Versand in a category without it is Unvollständig and says why', () => {
      const shipping = [{ kind: 'shipping-not-offered' as const, message: 'In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand.' }];
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: shipping }))).toBe('Unvollständig');
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: [...outdated, ...shipping] }))).toBe('Veraltet');
      expect(statusTitle(makeAd({ id: 1, catalog_issues: shipping }), 'Unvollständig')).toBe('In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand.');
    });

    it('an outdated Entwurf says why it is in the Veraltet filter', () => {
      const draft = makeAd({ catalog_issues: outdated });
      expect(getStatusLabel(draft)).toBe('Entwurf');
      expect(statusTitle(draft, 'Entwurf')).toBe('Kategorie gibt es nicht mehr – bitte neu wählen');
    });

    it('a hidden catalog problem gets a second badge, a visible one does not', () => {
      const draft = makeAd({ catalog_issues: outdated });
      expect(catalogSecondaryLabel(draft, 'Entwurf')).toBe('Veraltet');
      expect(catalogSecondaryLabel(makeAd({ catalog_issues: incomplete }), 'Entwurf')).toBe('Unvollständig');
      expect(catalogSecondaryLabel(makeAd({ catalog_issues: [...incomplete, ...outdated] }), 'Reserviert')).toBe('Veraltet');
      expect(catalogSecondaryLabel(draft, 'Veraltet')).toBeNull();
      expect(catalogSecondaryLabel(makeAd({ catalog_issues: incomplete }), 'Unvollständig')).toBeNull();
      expect(catalogSecondaryLabel(makeAd({ id: 1 }), 'Aktiv')).toBeNull();
    });
  });

  describe('queued ads', () => {
    const queued = { queued: true };

    it('a queued draft shows Wartet', () => {
      expect(getStatusLabel(makeAd(queued))).toBe('Wartet');
    });

    it('a queued reserved or inactive ad shows Wartet', () => {
      expect(getStatusLabel(makeAd({ id: 1, ...queued }), { state: 'paused' } as never)).toBe('Wartet');
      expect(getStatusLabel(makeAd({ id: 1, active: false, ...queued }))).toBe('Wartet');
    });

    it('a queued orphaned, outdated or incomplete ad shows its problem, not Wartet', () => {
      expect(getStatusLabel(makeAd({ id: 1, is_orphaned: true, ...queued }))).toBe('Verwaist');
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: [{ kind: 'category-missing' }], ...queued }))).toBe('Veraltet');
      expect(getStatusLabel(makeAd({ id: 1, catalog_issues: [{ kind: 'required-missing', key: 'k', label: 'L' }], ...queued }))).toBe('Unvollständig');
    });

    it('an ad that is not queued is not Wartet', () => {
      expect(getStatusLabel(makeAd({ id: 1, queued: false }))).toBe('Aktiv');
    });

    it('the badge is info and names the start only when one is planned', () => {
      expect(getStatusVariant('Wartet')).toBe('info');
      const start = new Date(2026, 11, 14, 15, 0).toISOString();
      expect(statusBadgeText({ queued_start_at: start }, 'Wartet')).toBe('Wartet · 15:00');
      expect(statusBadgeText({}, 'Wartet')).toBe('Wartet');
      expect(statusBadgeText({ queued_start_at: start }, 'Aktiv')).toBe('Aktiv');
    });

    it('the tooltip names the start of the next batch, and explains the wait for later ads', () => {
      const start = new Date(2026, 11, 14, 15, 0).toISOString();
      expect(statusTitle(makeAd({ queued: true, queued_start_at: start }), 'Wartet')).toBe('In der Warteschlange. Startet um 15:00, sobald im Zeitfenster Platz ist.');
      expect(statusTitle(makeAd({ queued: true }), 'Wartet')).toBe('In der Warteschlange. Startet nach den Anzeigen davor, sobald die Warteschlange weiterläuft.');
      expect(waitingHint({ queued_start_at: start })).toBe(statusTitle(makeAd({ queued: true, queued_start_at: start }), 'Wartet'));
    });
  });
});

describe('reservedTitleHint', () => {
  it('hints when the title says reserviert but KA lists the ad as active', () => {
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa RESERVIERT' }), { state: 'active' } as never)).toContain('nicht reserviert');
  });

  it('stays silent when KA already reports the ad as reserved or stats are missing', () => {
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa reserviert' }), { state: 'paused' } as never)).toBeUndefined();
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa reserviert' }))).toBeUndefined();
  });

  it('reads the state sync-status wrote into the ad file when no own stats exist', () => {
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa reserviert', online_state: 'active' }))).toContain('nicht reserviert');
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa reserviert', online_state: 'paused' }))).toBeUndefined();
    expect(reservedTitleHint(makeAd({ id: 1, title: 'Sofa reserviert', online_state: 'active' }), { state: 'paused' } as never)).toBeUndefined();
  });
});

describe('getStatusVariant', () => {
  it('maps Verwaist to warning (not danger)', () => {
    expect(getStatusVariant('Verwaist')).toBe('warning');
  });

  it('maps Inaktiv to danger', () => {
    expect(getStatusVariant('Inaktiv')).toBe('danger');
  });

  it('maps every status label to a variant; Veraltet and Unvollständig warn', () => {
    for (const l of STATUS_ORDER) expect(typeof getStatusVariant(l)).toBe('string');
    expect(getStatusVariant('Veraltet')).toBe('warning');
    expect(getStatusVariant('Unvollständig')).toBe('warning');
  });
});

describe('isLiveDeletable', () => {
  it('hides delete for drafts (no id)', () => {
    expect(isLiveDeletable(makeAd())).toBe(false);
  });

  it('hides delete for orphaned ads even when also inactive (gone from KA)', () => {
    // getStatusLabel would label this "Inaktiv", but it is actually gone from KA.
    expect(isLiveDeletable(makeAd({ id: 123, active: false, is_orphaned: true }))).toBe(false);
  });

  it('offers delete for inactive-but-online ads (e.g. reserved): the bot acts on explicit IDs', () => {
    expect(isLiveDeletable(makeAd({ id: 123, active: false, is_orphaned: false }))).toBe(true);
  });
});

describe('getExpiryDaysLeft', () => {
  afterEach(() => vi.useRealTimers());

  it('returns 0 when no base date', () => {
    expect(getExpiryDaysLeft(makeAd())).toBe(0);
  });

  it('returns positive days when not expired', () => {
    vi.useFakeTimers({ now: new Date('2026-02-01T00:00:00Z') });
    const ad = makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Feb 1. 29 days left.
    expect(getExpiryDaysLeft(ad)).toBe(29);
  });

  it('returns negative days when overdue', () => {
    vi.useFakeTimers({ now: new Date('2026-04-01T00:00:00Z') });
    const ad = makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2. Now: Apr 1. 30 days overdue.
    expect(getExpiryDaysLeft(ad)).toBe(-30);
  });

  it('rounds up partial days', () => {
    vi.useFakeTimers({ now: new Date('2026-02-28T12:00:00Z') });
    const ad = makeAd({ id: 1, updated_on: '2026-01-01T00:00:00Z' });
    // Expiry: Mar 2 00:00. Now: Feb 28 12:00. 1.5 days → ceil → 2.
    expect(getExpiryDaysLeft(ad)).toBe(2);
  });
});

describe('sync-status fallback (online_state/expires_on from the ad file)', () => {
  afterEach(() => vi.useRealTimers());
  const now = () => vi.useFakeTimers({ now: new Date(2026, 11, 5, 12) });
  const own = (state: string, expires_at: string | null = null): AdStatsEntry =>
    ({ views: 4, watchlist: 1, replies: 0, state, expires_at, activated_at: null });

  it('names a reserved ad from the file when the own sync has no entry, and says so in the tooltip', () => {
    const ad = makeAd({ id: 7, online_state: 'paused', expires_on: '2027-01-30' });
    expect(getStatusLabel(ad)).toBe('Reserviert');
    expect(statusTitle(ad, 'Reserviert')).toBe(SYNC_STATUS_HINT);
  });

  it('never overrides an entry of the own sync', () => {
    now();
    const ad = makeAd({ id: 7, online_state: 'paused', expires_on: '2026-12-01' });
    const stats = own('active', '30.1.2027');
    expect(getStatusLabel(ad, stats)).toBe('Aktiv');
    expect(statusTitle(ad, 'Aktiv', stats)).toBeUndefined();
    expect(isOnlineOnKA(ad, { last_updated: null, ads: { '7': stats } })).toBe(true);
  });

  it('uses the end date the bot wrote: past is expired, near is expiring, far is active', () => {
    now();
    expect(getStatusLabel(makeAd({ id: 1, online_state: 'active', expires_on: '2026-12-04' }))).toBe('Abgelaufen');
    expect(getStatusLabel(makeAd({ id: 1, online_state: 'active', expires_on: '2026-12-08' }))).toBe('Läuft bald ab');
    const far = makeAd({ id: 1, online_state: 'active', expires_on: '2027-01-30' });
    expect(getStatusLabel(far)).toBe('Aktiv');
    expect(statusTitle(far, 'Aktiv')).toBe(SYNC_STATUS_HINT);
    expect(getExpiryDate(far)).toEqual({ date: new Date(2027, 0, 30), source: 'live' });
  });

  it('keeps the ad online on its state when the bot wrote no end date, even if the 60-day estimate has passed', () => {
    now();
    const ad = makeAd({ id: 1, online_state: 'active', updated_on: '2026-06-01T00:00:00Z' });
    expect(isExpired(ad)).toBe(false);
    expect(isOnlineOnKA(ad)).toBe(true);
  });

  it('counts an ad as online only while the file date is not past', () => {
    now();
    expect(isOnlineOnKA(makeAd({ id: 1, online_state: 'active', expires_on: '2027-01-30' }))).toBe(true);
    expect(isOnlineOnKA(makeAd({ id: 1, online_state: 'active', expires_on: '2026-12-04' }))).toBe(false);
    expect(isOnlineOnKA(makeAd({ id: 1, online_state: 'inactive', expires_on: '2027-01-30' }))).toBe(false);
  });

  it('builds no entry without id, ignores a malformed date; without online_state the end date still flows', () => {
    expect(syncStatusStats({ online_state: 'active' })).toBeUndefined();
    expect(syncStatusStats({ id: 1, expires_on: '2027-01-30' })).toMatchObject({ state: '', expires_at: '30.1.2027' });
    expect(syncStatusStats({ id: 1, expires_on: '30.01.2027' })).toBeUndefined();
    expect(syncStatusStats({ id: 1, online_state: 'active', expires_on: '30.01.2027' })?.expires_at).toBeNull();
    expect(statsFor(makeAd({ id: 1, online_state: 'active' }), { ads: {} })).toBeUndefined();
    // Date-only fallback: expiry falls back, state-based decisions stay unknown
    expect(kaStateFor(makeAd({ id: 1, expires_on: '2027-01-30' }), { ads: {} })).toBeUndefined();
    expect(isReserved(makeAd({ id: 1, expires_on: '2027-01-30' }))).toBe(false);
    expect(getExpiryDate(makeAd({ id: 1, expires_on: '2027-01-30' }))?.source).toBe('live');
    const past = makeAd({ id: 1, expires_on: '2026-11-30' });
    expect(getStatusLabel(past, syncStatusStats(past))).toBe('Abgelaufen');
    expect(statusTitle(past, 'Abgelaufen')).toBe(SYNC_STATUS_HINT);
  });

  it('treats a reserved ad from the file as reserved everywhere: badge, row styling and menu state agree', () => {
    const ad = makeAd({ id: 7, online_state: 'paused' });
    expect(isReserved(ad)).toBe(true);
    expect(kaStateFor(ad, { ads: {} })).toBe('paused');
    expect(isReserved(ad, own('active'))).toBe(false);
    expect(kaStateFor(ad, { ads: { '7': own('active') } })).toBe('active');
  });

  it('names sync-status in the tooltip only for the labels its values decided', () => {
    now();
    expect(statusTitle(makeAd({ id: 1, online_state: 'inactive', expires_on: '2027-01-30' }), 'Aktiv')).toBeUndefined();
    const estimated = makeAd({ id: 1, online_state: 'active', updated_on: '2026-10-10T00:00:00Z' });
    expect(statusTitle(estimated, 'Läuft bald ab')).toBeUndefined();
    expect(statusTitle(makeAd({ id: 1, online_state: 'active', expires_on: '2026-12-08' }), 'Läuft bald ab')).toBe(SYNC_STATUS_HINT);
  });
});
