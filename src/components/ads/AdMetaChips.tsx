import type { ReactElement } from 'react';
import { UiIcon } from '@/components/ui';
import { detectSizeGroup } from '@/lib/shipping';
import type { AdListItem } from '@/types/ad';
import type { AdStatsEntry } from '@/types/stats';
import styles from './AdMetaChips.module.scss';

/** Parcel size of a shipped ad (S/M/L, I = individual); empty for pickup or no shipping. */
export function shippingSizeLabel(ad: AdListItem): string {
  if (ad.shipping_type !== 'SHIPPING') return '';
  return detectSizeGroup(ad.shipping_options ?? []) ?? 'I';
}

/** Small meta line of an ad row on narrow screens: shipping (box + size or pickup pin), views, likes. */
export function AdMetaChips({ ad, stats }: { ad: AdListItem; stats: AdStatsEntry | null | undefined }): ReactElement | null {
  if (!ad.shipping_type && !stats) return null;
  const size = shippingSizeLabel(ad);
  return (
    <>
      {ad.shipping_type === 'SHIPPING' && (
        <span className={styles.chip} title="Versand">
          <span className="shippingIconWrap">
            <UiIcon name="packageBox" size={11} strokeWidth={2} />
            {size ? <span className="shippingIconSize">{size}</span> : null}
          </span>
        </span>
      )}
      {ad.shipping_type === 'PICKUP' && (
        <span className={styles.chip} title="Nur Abholung">
          <UiIcon name="pin" size={11} strokeWidth={2} />
        </span>
      )}
      {stats && (
        <>
          <span className={styles.chip} title="Besucher">
            <UiIcon name="eyeFeather" size={11} strokeWidth={2} />
            {stats.views}
          </span>
          <span className={styles.chip} title="Merkliste">
            <UiIcon name="heart" size={11} strokeWidth={2} />
            {stats.watchlist}
          </span>
        </>
      )}
    </>
  );
}
