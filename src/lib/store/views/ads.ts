import type { PriceSuggestion } from '@/types/stats';
import { dataset } from '../dataset';

/** Kleinanzeigen's latest price recommendation per ad id. */
export const readPriceSuggestions = (ws: string): Record<string, PriceSuggestion> =>
  dataset<Record<string, PriceSuggestion>>('price-suggestions', ws).read() ?? {};
