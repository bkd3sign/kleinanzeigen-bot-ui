import type { ReactElement } from 'react';
import { MetaChip } from '@/components/ui';
import { detectSizeGroup } from '@/lib/shipping';
import type { AdListItem } from '@/types/ad';
import type { AdStatsEntry } from '@/types/stats';

/** Parcel size of a shipped ad (S/M/L, I = individual); empty for pickup or no shipping. */
export function shippingSizeLabel(ad: AdListItem): string {
  if (ad.shipping_type !== 'SHIPPING') return '';
  return detectSizeGroup(ad.shipping_options ?? []) ?? 'I';
}

/** Small meta line of an ad row on narrow screens: shipping (parcel + size or pickup pin), views, watchlist. */
export function AdMetaChips({ ad, stats }: { ad: AdListItem; stats: AdStatsEntry | null | undefined }): ReactElement | null {
  if (!ad.shipping_type && !stats) return null;
  return (
    <>
      {ad.shipping_type === 'SHIPPING' && <MetaChip icon="packageSmall" title="Versand">{shippingSizeLabel(ad)}</MetaChip>}
      {ad.shipping_type === 'PICKUP' && <MetaChip icon="pin" title="Nur Abholung" />}
      {stats && (
        <>
          <MetaChip icon="eye" title="Aufrufe">{stats.views}</MetaChip>
          <MetaChip icon="heart" title="Merker">{stats.watchlist}</MetaChip>
        </>
      )}
    </>
  );
}
