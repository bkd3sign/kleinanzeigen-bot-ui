'use client';

import { Fragment, memo, useMemo } from 'react';
import { BarList, FieldHint, Panel, Table, TableCard, Td, Th, Tr, UiIcon, type BarItem } from '@/components/ui';
import {
  categoryConversion, daysOnline, formatDecimal1, formatInt, formatPercent1, InfoTip, statsFor, UNCATEGORIZED, unknownCategoryTitle, useAdStats, useCategoryName,
  type AdListItem, type CategoryConversion, type ConversionRow, type WidgetSize,
} from '../sdk';
import styles from './ConversionBars.module.scss';

export type ConversionLook = 'bars' | 'figures';

interface ConversionBarsProps {
  ads: AdListItem[];
  size: WidgetSize;
  look?: ConversionLook;
}

interface Step {
  key: string;
  label: string;
  count: number;
  /** Rate against the views, 0–1; null on the first step. */
  rate: number | null;
}

const TONES = ['accent', 'purple', 'green'] as const;

const percent = (rate: number) => formatPercent1(rate * 100);

/** The three steps as bars scaled to the views; the small size keeps the counts and moves each rate into a tooltip. */
function StepBars({ steps, size, extra }: { steps: Step[]; size: WidgetSize; extra: BarItem[] }) {
  const small = size === 's';
  const items: BarItem[] = steps.map((step, i) => {
    let value: BarItem['value'] = formatInt(step.count);
    if (step.rate !== null) {
      value = small
        ? <span className={styles.valueTip}>{value}<InfoTip text={`${percent(step.rate)} der Aufrufe`} label={`Hinweis zu ${step.label}`} /></span>
        : `${value} · ${percent(step.rate)}`;
    }
    return { key: step.key, label: step.label, value, share: step.rate ?? 1, tone: TONES[i] };
  });
  return <BarList items={[...items, ...extra]} compact={small} />;
}

/** The three steps as figures with a chevron between them; the small size puts each rate in a tooltip, larger ones under the chevron. */
function StepFigures({ steps, size }: { steps: Step[]; size: WidgetSize }) {
  const small = size === 's';
  return (
    <div className={`${styles.steps} ${small ? '' : styles.stepsLarge}`}>
      {steps.map((step, i) => (
        <Fragment key={step.key}>
          {i > 0 && (
            <span className={styles.connector} data-testid="conversion-arrow">
              <UiIcon name="chevronRight" size={16} />
              {!small && step.rate !== null && <span className={styles.rate}>{percent(step.rate)}</span>}
            </span>
          )}
          <div className={styles.step} data-testid="conversion-step">
            <span className={styles.figure}>{formatInt(step.count)}</span>
            <span className={styles.stepLabel}>
              {step.label}
              {small && step.rate !== null && <InfoTip text={`${percent(step.rate)} der Aufrufe`} label={`Hinweis zu ${step.label}`} />}
            </span>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/** Views, watchlist rate and inquiry rate of the categories with the most views. */
function Categories({ rows, catName }: { rows: CategoryConversion[]; catName: (id: string | null | undefined) => string }) {
  return (
    <div className={styles.categories}>
      <h3 className={styles.heading}>Nach Kategorie</h3>
      <TableCard bare>
        <Table>
          <thead>
            <tr>
              <Th>Kategorie</Th>
              <Th align="end">Aufrufe</Th>
              <Th align="end">Merkliste</Th>
              <Th align="end">Anfragen</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => {
              const name = c.category === UNCATEGORIZED ? UNCATEGORIZED : catName(c.category);
              return (
                <Tr key={c.category} plain>
                  <Td strong truncate title={unknownCategoryTitle(name, c.category) ?? name}>{name}</Td>
                  <Td align="end">{formatInt(c.views)}</Td>
                  <Td align="end">{percent(c.watchlistRate)}</Td>
                  <Td align="end">{percent(c.repliesRate)}</Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableCard>
    </div>
  );
}

/** Views → watchlist → inquiries over all synced ads, as bars scaled to the views or as figures with arrows. */
export const ConversionBars = memo(function ConversionBars({ ads, size, look = 'bars' }: ConversionBarsProps) {
  const { data: statsData } = useAdStats();
  const catName = useCategoryName();

  const { sums, byCategory } = useMemo(() => {
    let views = 0;
    let watchlist = 0;
    let replies = 0;
    let synced = 0;
    let adsWithReplies = 0;
    // Numerator and denominator of the per-day average come from the same subset: ads with an activation date
    let daysOnlineSum = 0;
    let viewsWithDays = 0;
    const rows: ConversionRow[] = [];
    for (const ad of ads) {
      const st = statsFor(ad, statsData);
      if (!st) continue;
      synced += 1;
      views += st.views;
      watchlist += st.watchlist;
      replies += st.replies;
      if (st.replies > 0) adsWithReplies += 1;
      const days = daysOnline(st.activated_at);
      if (days !== null) {
        daysOnlineSum += days;
        viewsWithDays += st.views;
      }
      rows.push({ category: ad.category || UNCATEGORIZED, views: st.views, watchlist: st.watchlist, replies: st.replies });
    }
    return { sums: { views, watchlist, replies, synced, adsWithReplies, daysOnlineSum, viewsWithDays }, byCategory: categoryConversion(rows) };
  }, [ads, statsData]);

  // Without synced numbers the panel shows a hint, so the dashboard grid keeps its shape before the first sync
  if (sums.synced === 0) {
    return (
      <Panel title="Conversion" desc="Von der Ansicht zur Anfrage">
        <FieldHint>Noch keine Zahlen – sie entstehen mit dem ersten Abgleich mit Kleinanzeigen.</FieldHint>
      </Panel>
    );
  }

  const rate = (n: number) => (sums.views > 0 ? n / sums.views : 0);
  const steps: Step[] = [
    { key: 'views', label: 'Aufrufe', count: sums.views, rate: null },
    { key: 'watchlist', label: 'Merkliste', count: sums.watchlist, rate: rate(sums.watchlist) },
    { key: 'replies', label: 'Anfragen', count: sums.replies, rate: rate(sums.replies) },
  ];
  // The views-per-day average needs the summed window; without a single activation date it stays a dash
  const viewsPerDay = sums.daysOnlineSum > 0 ? sums.viewsWithDays / sums.daysOnlineSum : null;
  const footer = <span>Summe über {sums.synced} {sums.synced === 1 ? 'Anzeige' : 'Anzeigen'} bei Kleinanzeigen</span>;
  // The two conversion figures join the funnel as bars of their own, scaled like the step bars
  const extraBars: BarItem[] = size === 's' ? [] : [
    { key: 'per-day', label: 'Ø Aufrufe/Tag', value: viewsPerDay === null ? '–' : formatDecimal1(viewsPerDay), share: 1, tone: TONES[0] },
    { key: 'with-replies', label: 'Anzeigen mit Anfrage', value: `${formatInt(sums.adsWithReplies)} von ${formatInt(sums.synced)}`, share: sums.synced > 0 ? sums.adsWithReplies / sums.synced : 0, tone: TONES[2] },
  ];
  const visual = look === 'figures'
    ? <><StepFigures steps={steps} size={size} /><BarList items={extraBars} /></>
    : <StepBars steps={steps} size={size} extra={extraBars} />;

  return (
    <Panel title="Conversion" desc="Von der Ansicht zur Anfrage" footer={footer}>
      {size === 'l' ? (
        <div className={styles.wide}>
          {visual}
          <Categories rows={byCategory} catName={catName} />
        </div>
      ) : visual}
    </Panel>
  );
});
