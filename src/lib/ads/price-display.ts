import type { AutoPriceReduction } from '@/types/ad';
import { getCurrentPrice } from './pricing';

interface PriceDisplaySource {
  price?: number | null;
  price_type?: string | null;
  auto_price_reduction?: AutoPriceReduction;
  price_reduction_count?: number;
}

export interface PriceDisplay {
  /** Price to show: the reduced one when an auto price reduction has run, else the listed one; null without a price. */
  price: number | null;
  /** The listed price, only when it is higher than `price` (shown struck through). */
  was: number | null;
  /** Negotiable suffix for negotiable ads, else empty. */
  suffix: string;
}

/** Price, struck-through former price and negotiable suffix of an ad: the one derivation behind every price tag. */
export function adPriceDisplay(ad: PriceDisplaySource): PriceDisplay {
  const suffix = ad.price_type === 'NEGOTIABLE' ? ' VB' : '';
  if (ad.price == null) return { price: null, was: null, suffix };
  const current = getCurrentPrice({
    price: ad.price,
    auto_price_reduction: ad.auto_price_reduction,
    price_reduction_count: ad.price_reduction_count ?? 0,
  }) ?? ad.price;
  return { price: current, was: current < ad.price ? ad.price : null, suffix };
}
