// Display logic of the price comparison under the price field (see `PriceComparison.tsx`): which offers a
// tab shows, its range line, the chart marker and what „übernehmen“ writes into the form.

import { isPricelessType } from '@/lib/ads/category-rules';
import { formatEuro } from '@/lib/format-number';
import type { PriceComparison, PriceOffer, PriceTab } from '@/types/price-comparison';

export const PRICE_TABS: { id: PriceTab; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'low', label: 'Günstig' },
  { id: 'typical', label: 'Typisch' },
  { id: 'high', label: 'Hoch' },
];

/** Offers shown below the range line before the show-all button. */
export const VISIBLE_OFFERS = 4;

/** Whether a price lies in the tab's range: below the typical range, above it, or inside it (ends included; Alle counts as typical). */
export function priceInTab(c: PriceComparison, tab: PriceTab, price: number): boolean {
  if (tab === 'low') return price < c.minTypicalRange;
  if (tab === 'high') return price > c.maxTypicalRange;
  return price >= c.minTypicalRange && price <= c.maxTypicalRange;
}

/** The offers a tab shows; Alle shows every offer. */
export function offersOfTab(c: PriceComparison, tab: PriceTab): PriceOffer[] {
  return tab === 'all' ? c.offers : c.offers.filter((o) => priceInTab(c, tab, o.price));
}

/** „Typische Angebote 247 € bis 338 €“ and its siblings, with the numbers split off for emphasis. */
export function rangeLine(c: PriceComparison, tab: PriceTab): { text: string; range: string | null } {
  if (tab === 'all' || tab === 'typical') return { text: 'Typische Angebote', range: `${formatEuro(c.minTypicalRange)} bis ${formatEuro(c.maxTypicalRange)}` };
  const prices = offersOfTab(c, tab).map((o) => o.price);
  const text = tab === 'low' ? 'Angebote mit niedrigem Preis' : 'Angebote mit hohem Preis';
  if (prices.length === 0) return { text: `${text}: keine`, range: null };
  return { text, range: `${formatEuro(Math.min(...prices))} bis ${formatEuro(Math.max(...prices))}` };
}

/** Bars of the chart: height share (0..1) of the fullest bucket, and whether the bucket lies in the selected tab's range. */
export function chartBars(c: PriceComparison, tab: PriceTab): { share: number; highlighted: boolean; title: string }[] {
  const max = Math.max(1, ...c.buckets.map((b) => b.count));
  return c.buckets.map((b) => ({
    share: b.count / max,
    highlighted: priceInTab(c, tab, b.price),
    title: `${formatEuro(b.price)}: ${b.count}`,
  }));
}

/** Horizontal position (percent) of the recommended price over the chart, clamped to the chart. */
export function markerPercent(c: PriceComparison): number {
  const first = c.buckets[0].price;
  const last = c.buckets[c.buckets.length - 1].price;
  if (last <= first) return 0;
  return Math.min(100, Math.max(0, ((c.recommendedPrice - first) / (last - first)) * 100));
}

/** What „<Preis> € übernehmen“ writes: the price, and NEGOTIABLE when the type has no price (GIVE_AWAY/NOT_APPLICABLE). */
export function takeOverPrice(c: Pick<PriceComparison, 'recommendedPrice'>, priceType: string | null | undefined): { price: number; priceType?: 'NEGOTIABLE' } {
  return isPricelessType(priceType) ? { price: c.recommendedPrice, priceType: 'NEGOTIABLE' } : { price: c.recommendedPrice };
}
