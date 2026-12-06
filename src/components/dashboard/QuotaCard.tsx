'use client';

import { useEffect } from 'react';
import { Panel } from '@/components/ui';
import { useQuota } from '@/hooks/useQuota';
import { useNow } from '@/hooks/useNow';
import { formatStand } from '@/lib/stats/sync-labels';
import { bucketRowText, type QuotaBucketView } from '@/lib/ads/quota-view';
import { CONSUMER_GOODS_BUCKET } from '@/lib/ads/insertion-fee';
import { QuotaMeter } from '@/components/shared/QuotaMeter';
import styles from './QuotaCard.module.scss';

const CAVEAT = 'Services und Jobs zählen vermutlich im selben Kontingent; ob jede Kategorie darunter fällt, ist nicht bestätigt.';

function subText(main: QuotaBucketView): { text: string; tone: '' | 'warm' | 'hot' } {
  if (main.limit === null) return { text: 'Neue Anzeigen (30 Tage)', tone: '' };
  const free = main.free ?? 0;
  if (main.stage === 'full') return { text: 'Limit erreicht – Veröffentlichen angehalten', tone: 'hot' };
  const noun = free === 1 ? 'kostenlose Anzeige' : 'kostenlose Anzeigen';
  if (main.stage === 'ok') return { text: `Neue Anzeigen (30 Tage) · noch ${free} kostenlos`, tone: '' };
  return { text: `Noch ${free} ${noun}`, tone: 'warm' };
}

/**
 * „Neue Anzeigen (30 Tage)“: Kleinanzeigen's own count of new ads in its rolling 30 days, one row per bucket it reports
 * (Waren first). Waren (the limited bucket) with a bar (green / yellow / orange / red), cars as „1 von 2 kostenlos“,
 * every other bucket as a plain count. Nothing without quota data and until the catalog (the limit) is loaded.
 */
export function QuotaCard() {
  const { view } = useQuota();
  const now = useNow();
  const shown = view !== null;

  // The status bar and the post-failure hint link here: bring the card into view once it is on the page.
  useEffect(() => {
    if (shown && window.location.hash === '#quota') document.getElementById('quota')?.scrollIntoView({ block: 'center' });
  }, [shown]);

  if (!view) return null;
  const main = view.limited ?? view.buckets.find((b) => b.bucket === CONSUMER_GOODS_BUCKET) ?? null;
  const rows = view.buckets.filter((b) => b !== main);
  const sub = main ? subText(main) : { text: 'Neue Anzeigen (30 Tage)', tone: '' as const };
  const price = main?.stage === 'full' && main.price ? `${main.price} / Anzeige` : '';
  const title = `Laut Kleinanzeigen, kann sich ändern. ${formatStand(view.fetchedAt, now)}${main?.approximate ? `\n${CAVEAT}` : ''}`;

  return (
    <Panel id="quota" className={styles.card} title="Kontingent" hint={title}>
      {main && (
        <div className={styles.head}>
          <div className={styles.value}>
            {main.used}
            {main.limit !== null && <span className={styles.of}> von {main.approximate ? 'ca. ' : ''}{main.limit}</span>}
          </div>
          <div className={styles.label}>{main.label}</div>
        </div>
      )}
      {main && main.limit !== null && (
        <div className={styles.meter}><QuotaMeter used={main.used} limit={main.limit} stage={main.stage} label={main.label} /></div>
      )}
      <div className={styles.sub}>
        <span className={sub.tone === 'hot' ? styles.hot : sub.tone === 'warm' ? styles.warm : undefined}>{sub.text}</span>
        {price && <span>{price}</span>}
      </div>
      {rows.length > 0 && (
        <ul className={styles.rows}>
          {rows.map((b) => (
            <li key={b.bucket} className={styles.row}>
              <span className={styles.rowText}>{bucketRowText(b)}</span>
              {b.note && <span className={styles.note}>{b.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
