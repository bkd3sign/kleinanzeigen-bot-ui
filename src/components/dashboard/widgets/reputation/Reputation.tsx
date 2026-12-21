'use client';

import { memo, useMemo, useState } from 'react';
import { Badge, ChartLegend, MetricTile, Panel, Segmented, SegmentButton, Sparkline } from '@/components/ui';
import {
  BOARD_COLUMNS_MIN_WIDTH, useIsWide, formatDayMonth, formatDecimal1, formatInt, formatRating, localDate, REPUTATION_RANGES, reputationDays, reputationDelta, reputationPeriods, reputationRangeParam, useData, useKaProfile,
  type ReputationRange, type ReputationSeriesData, type WidgetSize,
} from '../sdk';
import { SeriesChart } from '../series-chart/SeriesChart';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './Reputation.module.scss';

export type ReputationLook = 'chart' | 'figures' | 'bars';

const TITLE = 'Ruf über die Zeit';
const BARS_TITLE = 'Neu dazugekommen';
const GAP_NOTE = 'Kein Abruf an diesem Tag, Wert vom letzten Abruf';
const REVIEWS = { key: 'ratingCount', label: 'Bewertungen', color: 'var(--accent)', tone: styles.accent } as const;
const FOLLOWERS = { key: 'followers', label: 'Follower', color: 'var(--purple)', tone: styles.purple } as const;

const rangeLabel = (days: ReputationRange) => (days === 365 ? '1J' : `${days}T`);
const spanText = (days: ReputationRange) => (days === 365 ? 'letztes Jahr' : `letzte ${days} Tage`);
const agoText = (days: ReputationRange) => (days === 365 ? 'vor einem Jahr' : `vor ${days} Tagen`);
const signed = (n: number, format: (value: number) => string = formatInt) => (n > 0 ? `+${format(n)}` : n < 0 ? `−${format(-n)}` : '± 0');
const deltaBadge = (n: number) => <Badge variant={n > 0 ? 'success' : n < 0 ? 'danger' : 'muted'}>{signed(n)}</Badge>;
/** Star ratings run from 1 to 5; the trend of the average is drawn on that scale, so a step of 0,1 stays a ripple. */
const RATING_DOMAIN = [1, 5] as const;
const seen = (values: readonly (number | null)[]) => values.filter((v): v is number => v !== null);

const rangeSwitch = (days: ReputationRange, onChange: (d: ReputationRange) => void) => (
  <Segmented label="Zeitraum" size="sm">
    {REPUTATION_RANGES.map((d) => (
      <SegmentButton key={d} size="sm" active={days === d} onClick={() => onChange(d)} title={d === 365 ? 'Das letzte Jahr' : `Die letzten ${d} Tage`}>
        {rangeLabel(d)}
      </SegmentButton>
    ))}
  </Segmented>
);

const rangeFoot = (days: readonly string[]) =>
  <span className={styles.range}>{formatDayMonth(localDate(days[0]))} – {formatDayMonth(localDate(days[days.length - 1]))}</span>;

interface ReputationProps {
  size: WidgetSize;
  look: ReputationLook;
}

/** Ratings and followers of the account over 30, 90 or 365 days: areas, figures with trend lines, or new ones per period as bars. */
export const Reputation = memo(function Reputation({ size: chosen, look }: ReputationProps) {
  // Where the board stops arranging columns, the card is one version: the small one, whatever size was chosen
  const size = useIsWide(BOARD_COLUMNS_MIN_WIDTH) ? chosen : 's';
  const [days, setDays] = useState<ReputationRange>(size === 's' ? 30 : 90);
  // Reading the profile is what stores a new day of the history, so the card keeps it fresh itself
  useKaProfile();
  const { data: stored, isLoading, isError } = useData<ReputationSeriesData | null>('reputation', 'series', { range: reputationRangeParam(days) });
  const { data: sample, panel: sampleProp } = useSampleOf(SAMPLE, { series: stored, figures: look === 'figures' }, [{ isLoading, isError }], days);
  const series = sample ?? stored!;
  const dates = useMemo(() => reputationDays(series), [series]);
  const compact = size === 's';
  const aside = rangeSwitch(days, setDays);

  const reviewsSeen = seen(series.ratingCount);
  const followersSeen = seen(series.followers);
  const ratingSeen = seen(series.averageRating);
  const reviewsDelta = reputationDelta(series.ratingCount);
  const followersDelta = reputationDelta(series.followers);
  const lastReviews = reviewsSeen[reviewsSeen.length - 1];
  const lastFollowers = followersSeen[followersSeen.length - 1];
  const lastRating = ratingSeen[ratingSeen.length - 1];

  if (look === 'figures') {
    const tiles = [
      { ...REVIEWS, value: lastReviews === undefined ? '–' : formatInt(lastReviews), badge: reviewsSeen.length ? deltaBadge(reviewsDelta) : undefined, start: reviewsSeen[0], spark: 'accent' as const, values: reviewsSeen },
      {
        key: 'averageRating', label: 'Schnitt', value: lastRating === undefined ? '–' : formatRating(lastRating),
        badge: ratingSeen.length ? <Badge variant="muted">{signed(Math.round((lastRating - ratingSeen[0]) * 10) / 10, formatDecimal1)}</Badge> : undefined,
        start: undefined, spark: 'yellow' as const, values: ratingSeen, domain: RATING_DOMAIN,
      },
      { ...FOLLOWERS, value: lastFollowers === undefined ? '–' : formatInt(lastFollowers), badge: followersSeen.length ? deltaBadge(followersDelta) : undefined, start: followersSeen[0], spark: 'purple' as const, values: followersSeen },
    ];
    return (
      <Panel title={TITLE} desc={compact ? spanText(days) : `Veränderung, ${spanText(days)}`} aside={aside} footer={compact ? undefined : rangeFoot(dates)} sample={sampleProp}>
        <div className={compact ? `${styles.tiles} ${styles.tilesColumn}` : styles.tiles}>
          {tiles.map((t) => (
            <MetricTile
              key={t.key}
              label={t.label}
              value={t.value}
              large
              badge={t.badge}
              hint={!compact && t.start !== undefined ? `${agoText(days)}: ${formatInt(t.start)}` : undefined}
              spark={<Sparkline values={t.values} tone={t.spark} label={`${t.label}, ${spanText(days)}`} area domain={t.domain} />}
            />
          ))}
        </div>
      </Panel>
    );
  }

  if (look === 'bars') {
    const periods = reputationPeriods(series, days);
    const sum = (key: 'ratingCount' | 'followers') => periods.reduce((a, p) => a + p[key], 0);
    const legend = [
      { key: 'ratingCount', label: 'neue Bewertungen', tone: REVIEWS.tone, value: `+${formatInt(sum('ratingCount'))}` },
      { key: 'followers', label: 'neue Follower', tone: FOLLOWERS.tone, value: `+${formatInt(sum('followers'))}` },
    ];
    const chart = (
      <SeriesChart
        series={[REVIEWS, FOLLOWERS].map((s) => ({ key: s.key, label: s.label, color: s.color, values: periods.map((p) => p[s.key]) }))}
        labels={periods.map((p) => p.label)}
        ariaLabel={`Neue Bewertungen und Follower ${days === 365 ? 'pro Monat' : 'pro Woche'}, ${spanText(days)}: ${legend.map((l) => `${l.label} ${l.value}`).join(', ')}.`}
        bars
        band
        compact={compact}
      />
    );
    const unit = days === 365 ? 'pro Monat' : 'pro Woche';
    if (compact) {
      return (
        <Panel title={BARS_TITLE} desc={`${unit}, ${spanText(days)}`} aside={aside} sample={sampleProp}>
          <div className={styles.sChart}><ChartLegend items={legend} layout="column" compact />{chart}</div>
        </Panel>
      );
    }
    return (
      <Panel title={BARS_TITLE} desc={`Bewertungen und Follower ${unit}, ${spanText(days)}`} aside={aside} footer={rangeFoot(dates)} sample={sampleProp}>
        <div className={styles.body}>{chart}<ChartLegend items={legend} layout="row" /></div>
      </Panel>
    );
  }

  const legend = [
    { key: 'ratingCount', label: REVIEWS.label, tone: REVIEWS.tone, value: lastReviews === undefined ? '–' : formatInt(lastReviews) },
    { key: 'followers', label: FOLLOWERS.label, tone: FOLLOWERS.tone, value: lastFollowers === undefined ? '–' : formatInt(lastFollowers) },
  ];
  const chart = (
    <SeriesChart
      series={[REVIEWS, FOLLOWERS].map((s) => ({ key: s.key, label: s.label, color: s.color, values: series[s.key] }))}
      labels={dates.map((d) => formatDayMonth(localDate(d)))}
      ariaLabel={`Bewertungen und Follower, ${spanText(days)}: ${legend.map((l) => `${l.label} ${l.value}`).join(', ')}. Pfeiltasten wählen einen Tag.`}
      baseline="range"
      compact={compact}
      recorded={series.recorded}
      notes={series.recorded.map((recorded, i) => (!recorded && (series.ratingCount[i] !== null || series.followers[i] !== null) ? GAP_NOTE : undefined))}
    />
  );
  if (compact) {
    return (
      <Panel title={TITLE} desc={spanText(days)} aside={aside} sample={sampleProp}>
        <div className={styles.sChart}><ChartLegend items={legend} layout="column" compact />{chart}</div>
      </Panel>
    );
  }
  return (
    <Panel title={TITLE} desc={`Bewertungen und Follower, ${spanText(days)}`} aside={aside} footer={rangeFoot(dates)} sample={sampleProp}>
      <div className={styles.body}>
        {size === 'l' && (
          <div className={styles.tiles}>
            <MetricTile label="Bewertungen" value={lastReviews === undefined ? '–' : formatInt(lastReviews)} hint={reviewsSeen.length ? signed(reviewsDelta) : undefined} small />
            <MetricTile
              label="Schnitt"
              value={lastRating === undefined ? '–' : formatRating(lastRating)}
              small
              spark={<Sparkline values={ratingSeen} tone="yellow" label={`Schnitt, ${spanText(days)}`} area domain={RATING_DOMAIN} />}
            />
            <MetricTile label="Follower" value={lastFollowers === undefined ? '–' : formatInt(lastFollowers)} hint={followersSeen.length ? signed(followersDelta) : undefined} small />
          </div>
        )}
        {chart}
        <ChartLegend items={legend} layout="row" />
      </div>
    </Panel>
  );
});
