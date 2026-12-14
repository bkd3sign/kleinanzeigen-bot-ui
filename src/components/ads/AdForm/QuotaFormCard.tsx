import type { ReactElement } from 'react';
import { IconTile, UiIcon } from '@/components/ui';
import { QuotaMeter } from '@/components/shared/QuotaMeter';
import { partsText, type QuotaBucketView } from '@/lib/ads/quota-view';
import type { QuotaFormHint } from '@/lib/ads/quota-bar';
import styles from './QuotaFormCard.module.scss';

/** Free-ads quota of the chosen category above the ad form's dock (from 90 %): title, used of limit, bar, the split of a summed count and the price. */
export function QuotaFormCard({ bucket, hint }: { bucket: QuotaBucketView; hint: QuotaFormHint }): ReactElement | null {
  if (bucket.limit === null) return null;
  const parts = partsText(bucket.parts);
  return (
    <div className={styles.card} role="status">
      <div className={styles.head}>
        <IconTile size="sm" tone={hint.blocked ? 'danger' : 'accent'}><UiIcon name="gauge" size={null} strokeWidth={1.75} /></IconTile>
        <span className={styles.title}>{hint.text}</span>
        <span className={styles.count}>
          <span className={styles.used}>{bucket.used}</span> von {bucket.approximate ? 'ca. ' : ''}{bucket.limit}
        </span>
      </div>
      <QuotaMeter used={bucket.used} limit={bucket.limit} stage={bucket.stage} label={bucket.label} />
      <div className={styles.foot}>
        <span>{parts ? `In den letzten 30 Tagen genutzt: ${parts}` : 'In den letzten 30 Tagen genutzt'}</span>
        {bucket.price && <span>Danach kostet jede neue Anzeige <span className={styles.price}>{bucket.price}</span></span>}
      </div>
    </div>
  );
}
