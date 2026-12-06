import type { ReactElement } from 'react';
import { Badge } from '@/components/ui';
import { getAprError, getAprErrorTitle } from '@/lib/ads/pricing';
import type { AdListItem } from '@/types/ad';

/** Automatic price reduction of an ad („↓ min price“, red with ⚠ when the settings cannot work); null when off.
 *  `small`: the compact label size of the photo labels (cards, phone list). */
export function AprBadge({ ad, small = false }: { ad: AdListItem; small?: boolean }): ReactElement | null {
  const apr = ad.auto_price_reduction;
  if (!apr?.enabled) return null;
  const aprErr = ad.price != null ? getAprError(ad.price, apr) : null;
  return (
    <Badge variant={aprErr ? 'danger' : 'warning'} small={small} title={aprErr ? getAprErrorTitle(aprErr, apr.min_price) : undefined}>
      ↓{apr.min_price ?? '?'}€{aprErr ? ' ⚠' : ''}
    </Badge>
  );
}
