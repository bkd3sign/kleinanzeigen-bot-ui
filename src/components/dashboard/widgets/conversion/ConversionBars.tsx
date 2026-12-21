'use client';

import { memo, useMemo } from 'react';
import { BarList, Panel, Table, TableCard, Td, Th, Tr, type BarItem } from '@/components/ui';
import {
  categoryConversion, formatDecimal1, formatInt, formatPercent1, InfoTip, statsSums, UNCATEGORIZED, unknownCategoryTitle, useCategoryName, useData,
  type AdListItem, type CategoryConversion, type CurrentStats, type ConversionRow, type WidgetSize,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './ConversionBars.module.scss';

interface ConversionBarsProps {
  ads: AdListItem[];
  size: WidgetSize;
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

/** The summed figures of the synced ads and the per-category table. */
function conversionFigures(ads: readonly AdListItem[], statsData: CurrentStats | undefined) {
  const total = statsSums(ads, statsData);
  const rows: ConversionRow[] = total.entries.map(({ ad, stats: st }) => ({ category: ad.category || UNCATEGORIZED, views: st.views, watchlist: st.watchlist, replies: st.replies }));
  return { sums: total, byCategory: categoryConversion(rows) };
}

/** Views → watchlist → inquiries over all synced ads, as bars scaled to the views. */
export const ConversionBars = memo(function ConversionBars({ ads, size }: ConversionBarsProps) {
  const { data: statsData, isLoading, isError } = useData<CurrentStats>('ad-stats', 'current');
  const catName = useCategoryName();

  const real = useMemo(() => conversionFigures(ads, statsData), [ads, statsData]);
  // Without synced numbers the card draws a sample, so the dashboard grid keeps its shape before the first sync
  const { data: sample, panel } = useSampleOf(SAMPLE, real.sums.synced, [{ isLoading, isError }]);
  const { sums, byCategory } = useMemo(() => (sample ? conversionFigures(sample.ads, sample.stats) : real), [sample, real]);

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

  return (
    <Panel
      title="Conversion"
      desc="Von der Ansicht zur Anfrage"
      footer={footer}
      sample={panel}
    >
      {size === 'l' ? (
        <div className={styles.wide}>
          <StepBars steps={steps} size={size} extra={extraBars} />
          <Categories rows={byCategory} catName={catName} />
        </div>
      ) : (
        <StepBars steps={steps} size={size} extra={extraBars} />
      )}
    </Panel>
  );
});
