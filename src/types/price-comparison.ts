// Kleinanzeigen's price comparison of active offers (action `postListingWeb.suggestions.getPriceRecommendations`),
// as the app hands it to the browser.

/** One active offer of the comparison; the answer carries no ad URL, so nothing here can link. */
export interface PriceOffer {
  title: string;
  price: number;
  city: string | null;
  /** As Kleinanzeigen prints it, e.g. `24.11.2026`. */
  date: string | null;
  /** The offer's condition attribute (e.g. „Sehr Gut“), when it has one. */
  condition: string | null;
}

/** One bar of the chart: offers up to `price` (Kleinanzeigen's own 20 buckets). */
export interface PriceBucket {
  price: number;
  count: number;
}

export interface PriceComparison {
  recommendedPrice: number;
  /** Lower end of the typical range (the „Günstig“ tab is everything below it). */
  minTypicalRange: number;
  /** Upper end of the typical range (the „Hoch“ tab is everything above it). */
  maxTypicalRange: number;
  buckets: PriceBucket[];
  offers: PriceOffer[];
}

export type PriceComparisonStatus =
  | 'ok'
  /** Kleinanzeigen answered without offers to compare: nothing to show, nothing to warn about. */
  | 'no-data'
  | 'no-session'
  /** Kleinanzeigen was not asked at all (no category id, no title, price hidden); shows nothing. */
  | 'not-asked'
  /** Kleinanzeigen refused the call (bot protection); the stored cookies may still be valid. */
  | 'blocked'
  | 'expired'
  | 'unreachable'
  | 'format-changed';

export type PriceComparisonResult =
  | { status: 'ok'; comparison: PriceComparison }
  | { status: Exclude<PriceComparisonStatus, 'ok'> };

export type PriceTab = 'all' | 'low' | 'typical' | 'high';
