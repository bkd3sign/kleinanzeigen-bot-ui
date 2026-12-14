'use client';

import type { ComponentType } from 'react';
import { WIDGET_META } from '@/lib/dashboard/widget-meta';
import type { WidgetDefinition, WidgetProps } from './types';
import { HeroSummary } from './hero/HeroSummary';
import { KpiRow } from './kpis/KpiRow';
import { PriceProjection } from './price-projection/PriceProjection';
import { AgeInterest } from './age-interest/AgeInterest';
import { PriceViews } from './price-views/PriceViews';
import { PriceSuggestionWidget } from './price-suggestion/PriceSuggestionWidget';
import { DailyTotals } from './daily-totals/DailyTotals';
import { WorkList } from './work-list/WorkList';
import { WeekPlan } from './week-plan/WeekPlan';
import { CategoryTreemap } from './category-value/CategoryTreemap';
import { ConversionBars } from './conversion/ConversionBars';
import { WeekdayActivity } from './weekday-activity/WeekdayActivity';
import { QuotaCard } from './quota/QuotaCard';
import { JobDurations } from './job-durations/JobDurations';
import { TopAds } from './top-ads/TopAds';
import { CategoryBars } from './categories/CategoryBars';
import { StatusDonut } from './status/StatusDonut';
import { BuyerActivity } from './buyer-activity/BuyerActivity';
import { KaProfile } from './ka-profile/KaProfile';
import { StatsSection } from './stats-table/StatsSection';

/** One adapter per widget id: maps the shared dashboard data and the effective size onto the card's own props. */
const COMPONENTS: Record<string, ComponentType<WidgetProps>> = {
  hero: ({ data, size }) => <HeroSummary ads={data.ads} counted={data.counted} size={size} />,
  kpis: ({ data, size }) => <KpiRow ads={data.counted.counted} plan={data.plan} size={size} />,
  'price-projection': ({ data, size }) => <PriceProjection ads={data.counted.counted} size={size} look="chart" />,
  'price-projection-figures': ({ data, size }) => <PriceProjection ads={data.counted.counted} size={size} look="figures" />,
  'price-views': ({ data, size }) => <PriceViews ads={data.counted.counted} size={size} />,
  'age-interest': ({ data, size }) => <AgeInterest ads={data.counted.counted} size={size} />,
  'price-suggestion': ({ data, size }) => <PriceSuggestionWidget ads={data.counted.counted} size={size} />,
  'daily-totals': ({ size }) => <DailyTotals size={size} />,
  'daily-totals-bars': ({ size }) => <DailyTotals size={size} bars />,
  'work-list': ({ data, size }) => <WorkList ads={data.counted.counted} size={size} />,
  'week-plan': ({ data, size }) => <WeekPlan plan={data.plan} size={size} />,
  'category-value': ({ data, size }) => <CategoryTreemap ads={data.counted.counted} size={size} look="treemap" />,
  'category-value-bars': ({ data, size }) => <CategoryTreemap ads={data.counted.counted} size={size} look="bars" />,
  conversion: ({ data, size }) => <ConversionBars ads={data.counted.counted} size={size} look="bars" />,
  'conversion-figures': ({ data, size }) => <ConversionBars ads={data.counted.counted} size={size} look="figures" />,
  'weekday-activity': ({ size }) => <WeekdayActivity size={size} look="cells" />,
  'weekday-activity-columns': ({ size }) => <WeekdayActivity size={size} look="columns" />,
  quota: ({ size }) => <QuotaCard size={size} look="rows" />,
  'quota-gauge': ({ size }) => <QuotaCard size={size} look="gauge" />,
  'job-durations': ({ size }) => <JobDurations size={size} look="bars" />,
  'job-durations-table': ({ size }) => <JobDurations size={size} look="table" />,
  'top-ads': ({ data, size }) => <TopAds ads={data.counted.counted} size={size} />,
  categories: ({ data, size }) => <CategoryBars ads={data.counted.counted} size={size} />,
  status: ({ data, size }) => <StatusDonut ads={data.ads} size={size} />,
  'stats-table': ({ data, size }) => <StatsSection stats={data.stats?.ads ?? {}} adNames={data.adNames} ads={data.counted.counted} size={size} look="table" />,
  'stats-table-list': ({ data, size }) => <StatsSection stats={data.stats?.ads ?? {}} adNames={data.adNames} ads={data.counted.counted} size={size} look="list" />,
  'buyer-activity': () => <BuyerActivity />,
  'ka-profile': () => <KaProfile />,
};

export const WIDGETS: readonly WidgetDefinition[] = WIDGET_META.map((meta) => {
  const Component = COMPONENTS[meta.id];
  if (!Component) throw new Error(`No component for dashboard widget "${meta.id}"`);
  return { ...meta, Component };
});

const BY_ID = new Map(WIDGETS.map((w) => [w.id, w]));

export function getWidget(id: string): WidgetDefinition | undefined {
  return BY_ID.get(id);
}
