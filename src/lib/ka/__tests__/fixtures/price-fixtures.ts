import type { PriceComparison } from '@/types/price-comparison';
import { parsePriceComparison } from '../../price';

/** The comparison of a recorded answer; throws when the fixture does not parse into one. */
export function comparisonOf(answer: unknown): PriceComparison {
  const parsed = parsePriceComparison(answer);
  if (parsed === null || parsed === 'no-data') throw new Error('fixture is not a comparison');
  return parsed;
}
