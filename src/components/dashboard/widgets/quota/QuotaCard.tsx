'use client';

import { ChartLegend, Panel, ProgressBar } from '@/components/ui';
import {
  bucketFigureText, bucketRowText, formatStand, GENERAL_QUOTA, InfoTip, partsText, QuotaMeter, quotaTone, useNow, useQuota,
  type QuotaBucketView, type WidgetSize,
} from '../sdk';
import { QuotaGauge, gaugeTone, type GaugePart } from './QuotaGauge';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './QuotaCard.module.scss';

const CAVEAT = 'Waren und Fahrzeugzubehör zählen bei Kleinanzeigen gemeinsam; Services und Jobs vermutlich auch, das ist nicht bestätigt.';
const NO_MAIN_LABEL = 'Neue Anzeigen (30 Tage)';

export type QuotaCardLook = 'rows' | 'gauge';

/** The used count of a bucket with a known limit, e.g. "51 / ca. 100". */
const usedOfLimit = (b: Pick<QuotaBucketView, 'used' | 'limit' | 'approximate'>): string => `${b.used} / ${b.approximate ? 'ca. ' : ''}${b.limit}`;

/** The line under the bar: the free count, at the limit „Limit erreicht“ in red; without a limit the plain caption. */
function stageLine(main: QuotaBucketView): { text: string; tone: 'warm' | 'hot' | null } {
  if (main.limit === null) return { text: NO_MAIN_LABEL, tone: null };
  const free = main.free ?? 0;
  if (main.stage === 'full') return { text: 'Limit erreicht – Veröffentlichen angehalten', tone: 'hot' };
  if (main.stage === 'ok') return { text: `${NO_MAIN_LABEL} · noch ${free} kostenlos`, tone: null };
  return { text: `Noch ${free} ${free === 1 ? 'kostenlose Anzeige' : 'kostenlose Anzeigen'}`, tone: 'warm' };
}

/**
 * Kleinanzeigen's own count of new ads in its rolling 30 days. The general buckets (goods, vehicle parts, …) share one limit:
 * the used count of the limit with one bar whose segments are the parts of the sum, the free count (or the stop at the limit)
 * under it and a legend below; cars as a free-of count, every other bucket as a plain count. Without quota data a hint;
 * nothing in the body while the catalog (the limit) loads. `rows` is the bar look, `gauge` draws the main bucket as a half
 * ring with a legend of its parts.
 */
export function QuotaCard({ size: requested, look = 'rows' }: { size: WidgetSize; look?: QuotaCardLook }) {
  // The card has no l layout: a wide cell renders the m layout
  const size = requested === 's' ? 's' : 'm';
  const { view: storedView, loading, queryLoading, queryError } = useQuota();
  const now = useNow();
  const { data: sample, panel } = useSampleOf(SAMPLE, storedView, [{ isLoading: loading || queryLoading, isError: queryError }]);
  const view = sample ?? storedView!;
  const main = view.buckets.find((b) => b.bucket === GENERAL_QUOTA) ?? null;
  const rows = view.buckets.filter((b) => b !== main);
  const parts = partsText(main?.parts);
  const price = main?.stage === 'full' && main.price ? `${main.price} / Anzeige` : '';
  const stand = formatStand(view.fetchedAt, now);
  const caveat = main?.approximate ? CAVEAT : null;
  const staleNote = `Laut Kleinanzeigen, kann sich ändern. ${stand}`;
  const otherTexts = rows.map((b) => `${bucketRowText(b)}${b.note ? ` – ${b.note}` : ''}`);
  const noMainLine = <div className={styles.sub}>{NO_MAIN_LABEL}</div>;
  // Without a goods bucket the other buckets are plain compact lines
  const otherRows = rows.length > 0 && (
    <ul className={styles.rows}>
      {rows.map((b) => (
        <li key={b.bucket} className={styles.row} data-quota-bucket={b.bucket}>
          <span className={styles.rowText}>{bucketRowText(b)}</span>
          {b.note && <span className={styles.note}>{b.note}</span>}
        </li>
      ))}
    </ul>
  );

  // The stand, the caveat and what the cell has no room for wait in the info tip at the title, in both looks.
  // The gauge at s has no legend, so the split of the sum goes there too.
  const mainParts: GaugePart[] = !main
    ? []
    : main.parts && main.parts.length > 1
      ? main.parts.map((p) => ({ key: p.bucket, label: p.label, used: p.used }))
      : [{ key: main.bucket, label: main.label, used: main.used }];
  const tipText = [
    staleNote,
    look === 'gauge' && main?.stage === 'full' ? 'Limit erreicht – Veröffentlichen angehalten' : null,
    caveat,
    look === 'gauge' && size === 's' ? parts : null,
    ...(size === 's' && main ? otherTexts : []),
  ].filter(Boolean).join('\n');
  const panelProps = {
    title: 'Kontingent',
    desc: 'Kostenlose neue Anzeigen in 30 Tagen',
    aside: panel ? undefined : <InfoTip text={tipText} label="Hinweis zum Kontingent" />,
    sample: panel,
  };

  if (look === 'gauge') {
    let gaugeBlock = null;
    if (main && main.limit !== null) {
      gaugeBlock = (
        <div className={styles.gaugeBlock}>
          <QuotaGauge parts={mainParts} limit={main.limit} stage={main.stage} free={main.free ?? 0} label={`${main.label}: ${main.used} von ${main.limit} neuen Anzeigen in 30 Tagen`} />
          <div className={styles.gaugeLine}>
            {usedOfLimit(main)} · 30 Tage{price && ` · ${price}`}
          </div>
        </div>
      );
    } else if (main) {
      // No known limit: the plain count, never a gauge against an invented maximum
      gaugeBlock = (
        <div className={styles.gaugeBlock}>
          <div className={styles.value}>{main.used}</div>
          <div className={styles.gaugeLine}>{main.label}</div>
        </div>
      );
    }

    if (size === 's') {
      return (
        <Panel {...panelProps}>
          {gaugeBlock}
          {!main && noMainLine}
          {!main && otherRows}
        </Panel>
      );
    }
    return (
      <Panel {...panelProps}>
        {!main && noMainLine}
        <div className={styles.gaugeLayout}>
          {gaugeBlock}
          <div className={styles.gaugeSide}>
            {main && main.limit !== null && (
              <ChartLegend
                data-testid="gauge-legend"
                items={mainParts.map((p, i) => ({ key: p.key, label: p.label, tone: gaugeTone(i, main.stage), value: p.used }))}
              />
            )}
            {otherRows}
          </div>
        </div>
      </Panel>
    );
  }

  const limit = main?.limit ?? null;
  let mainBlock = null;
  if (main) {
    // The used part is split into one segment per part of the sum, clamped to the track
    let room = 100;
    const segments = limit === null ? [] : mainParts
      .map((p, i) => {
        const percent = Math.min((p.used / limit) * 100, room);
        room -= percent;
        return { percent, tone: quotaTone(i, main.stage) };
      })
      .filter((s) => s.percent > 0);
    const stage = stageLine(main);

    mainBlock = (
      <div className={styles.main} data-quota-bucket={main.bucket} data-main="true">
        <div className={styles.head}>
          <span className={styles.value} data-testid="quota-used">
            {main.used}
            {limit !== null && <span className={styles.of}> von {main.approximate ? 'ca. ' : ''}{limit}</span>}
          </span>
          <span className={styles.label}>{main.label}</span>
        </div>
        {limit !== null && (
          <ProgressBar
            size="md"
            segments={segments}
            meter={{ label: `${main.label}: ${main.used} von ${limit} neuen Anzeigen in 30 Tagen`, now: Math.min(main.used, limit), max: limit }}
          />
        )}
        <div className={styles.sub}>
          <span className={stage.tone ? styles[stage.tone] : undefined} data-testid="quota-stage">{stage.text}</span>
          {price && <span>{price}</span>}
        </div>
        {limit !== null && (
          <ChartLegend
            layout="row"
            data-testid="quota-legend"
            items={mainParts.map((p, i) => ({ key: p.key, label: p.label, tone: gaugeTone(i, main.stage), value: p.used }))}
          />
        )}
      </div>
    );
  }

  // m: the other buckets below a divider as compact rows; a bucket with a known limit gets a thin bar
  const otherBars = main && size === 'm' && rows.length > 0 && (
    <ul className={styles.others}>
      {rows.map((b) => (
        <li key={b.bucket} className={styles.other} data-quota-bucket={b.bucket}>
          <span className={styles.otherLine}>
            <span className={styles.otherName} data-testid="quota-other-name">{b.label}</span>{' '}
            <span className={styles.otherFigure}>{b.limit !== null ? usedOfLimit(b) : bucketFigureText(b)}</span>
          </span>
          {b.limit !== null && <QuotaMeter used={b.used} limit={b.limit} stage={b.stage} label={b.label} />}
          {b.note && <span className={styles.note}>{b.note}</span>}
        </li>
      ))}
    </ul>
  );

  return (
    <Panel {...panelProps}>
      {mainBlock}
      {!main && noMainLine}
      {!main && otherRows}
      {otherBars}
    </Panel>
  );
}
