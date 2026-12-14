import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { hintsFor, workItems } from '../work-items';
import { ad } from './fixtures';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const stats = (id: number, expires_at: string, state = 'active'): StatsResponse => ({
  last_updated: '2026-12-02T08:00:00.000Z',
  ads: { [id]: { views: 0, watchlist: 0, replies: 0, state, expires_at, activated_at: null } },
  syncing: false,
  sync_status: 'ok',
});
const labels = (a: AdListItem, s?: StatsResponse) => hintsFor(a, s).map((h) => h.label);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 2, 12));
});
afterEach(() => vi.useRealTimers());

describe('hintsFor', () => {
  it('has nothing to say about a healthy ad', () => {
    expect(hintsFor(ad({ id: 1, price: 20 }), stats(1, '30.12.2026'))).toEqual([]);
  });

  it('names missing photos and text with the action that fixes them', () => {
    const hints = hintsFor(ad({ images: 0, has_description: false }));
    expect(hints.map((h) => [h.label, h.action])).toEqual([['Keine Bilder', 'Bilder'], ['Keine Beschreibung', 'Text']]);
  });

  it('flags orphaned, expired and soon expiring online ads', () => {
    expect(labels(ad({ id: 1, is_orphaned: true }))).toEqual(['Verwaist']);
    expect(labels(ad({ id: 2 }), stats(2, '1.11.2026', 'expired'))).toEqual(['Abgelaufen']);
    expect(hintsFor(ad({ id: 3 }), stats(3, '5.12.2026'))[0]).toMatchObject({ label: 'Läuft bald ab', action: 'Verlängern', variant: 'warning' });
  });

  it('flags outdated before incomplete and gives the catalog reason', () => {
    const outdated = ad({ catalog_issues: [{ kind: 'category-unknown' } as never, { kind: 'required-missing' } as never] });
    expect(labels(outdated)).toEqual(['Veraltet']);
    const incomplete = ad({ catalog_issues: [{ kind: 'required-missing' } as never] });
    expect(labels(incomplete)).toEqual(['Unvollständig']);
    expect(hintsFor(incomplete)[0].detail.length).toBeGreaterThan(0);
  });

  it('names Versand in a category without it as incomplete with the form notice', () => {
    const shipping = ad({ catalog_issues: [{ kind: 'shipping-not-offered', message: 'Kein Versand in dieser Kategorie.' }] });
    expect(hintsFor(shipping)[0]).toMatchObject({ label: 'Unvollständig', action: 'Ergänzen', detail: 'Kein Versand in dieser Kategorie.' });
  });

  it('flags inactive ads but not inactive drafts, and shipping review', () => {
    expect(labels(ad({ id: 4, active: false }))).toEqual(['Inaktiv']);
    expect(labels(ad({ active: false }))).toEqual([]);
    expect(labels(ad({ id: 5, needs_shipping_review: true }))).toEqual(['Versand prüfen']);
  });

  it('flags a price at the minimum of a running reduction and give-aways', () => {
    const atMin = ad({ price: 50, price_reduction_count: 3, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 20, min_price: 20 } });
    expect(labels(atMin)).toEqual(['Preis am Minimum']);
    expect(labels(ad({ price_type: 'GIVE_AWAY' }))).toEqual(['Zu verschenken']);
  });

  describe('price over the Kleinanzeigen suggestion', () => {
    const withSuggestion = (id: number, recommended: number, state = 'active'): StatsResponse => {
      const base = stats(id, '30.12.2026', state);
      base.ads[id].price_suggestion = { recommended, min: recommended - 10, max: recommended + 10, offers: 4, for_input: 'k', fetched_at: '2026-12-01T10:00:00Z' };
      return base;
    };

    it('hints from +10 % with the price action and names the gap in the tooltip', () => {
      const hints = hintsFor(ad({ id: 1, price: 118 }), withSuggestion(1, 100));
      expect(hints).toHaveLength(1);
      expect(hints[0]).toMatchObject({ label: 'Preis über Vorschlag', action: 'Preis', variant: 'warning' });
      expect(hints[0].detail).toContain('+18 %');
      expect(hints[0].detail).toContain('100 €');
      expect(labels(ad({ id: 1, price: 110 }), withSuggestion(1, 100))).toEqual(['Preis über Vorschlag']);
    });

    it('stays quiet below +10 %, below the suggestion, without a suggestion and for ads that are not online', () => {
      expect(labels(ad({ id: 1, price: 109 }), withSuggestion(1, 100))).toEqual([]);
      expect(labels(ad({ id: 1, price: 70 }), withSuggestion(1, 100))).toEqual([]);
      expect(labels(ad({ id: 1, price: 150 }), stats(1, '30.12.2026'))).toEqual([]);
      expect(labels(ad({ price: 150 }), withSuggestion(1, 100))).toEqual([]);
      expect(labels(ad({ id: 1, price: 150, is_orphaned: true }), withSuggestion(1, 100))).toEqual(['Verwaist']);
    });

    it('judges the reduced price of a running price reduction, not the list price', () => {
      const reduced = ad({ id: 1, price: 200, price_reduction_count: 1, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 80, min_price: 20 } });
      expect(labels(reduced, withSuggestion(1, 130))).toEqual([]);
    });

    it('ranks after the minimum price and before give-aways', () => {
      const both = ad({ id: 1, price: 50, price_reduction_count: 3, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 20, min_price: 50 } });
      expect(labels(both, withSuggestion(1, 30))).toEqual(['Preis am Minimum', 'Preis über Vorschlag']);
    });
  });

  it('orders the hints of one ad by urgency', () => {
    expect(labels(ad({ id: 6, is_orphaned: true, images: 0, active: false }))).toEqual(['Verwaist', 'Keine Bilder']);
  });
});

describe('workItems', () => {
  it('lists only ads with hints, most urgent main hint first, then by title', () => {
    const items = workItems([
      ad({ file: 'ok', title: 'Fine', id: 1 }),
      ad({ file: 'b', title: 'B ohne Text', has_description: false }),
      ad({ file: 'c', title: 'A ohne Bild', images: 0 }),
      ad({ file: 'o', title: 'Z verwaist', id: 2, is_orphaned: true }),
      ad({ file: 'd', title: 'A ohne Text', has_description: false }),
    ], stats(1, '30.12.2026'));
    expect(items.map((i) => i.ad.file)).toEqual(['o', 'c', 'd', 'b']);
  });

  it('is empty when nothing needs work', () => {
    expect(workItems([ad({ id: 1 })], stats(1, '30.12.2026'))).toEqual([]);
  });
});
