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
import { Reputation } from './reputation/Reputation';
import { StatsSection } from './stats-table/StatsSection';
import type { AnyWidgetSample } from './sample/ads';
import { SAMPLE as hero } from './hero/sample';
import { SAMPLE as kpis } from './kpis/sample';
import { SAMPLE as priceProjection } from './price-projection/sample';
import { SAMPLE as ageInterest } from './age-interest/sample';
import { SAMPLE as priceViews } from './price-views/sample';
import { SAMPLE as priceSuggestion } from './price-suggestion/sample';
import { SAMPLE as dailyTotals } from './daily-totals/sample';
import { SAMPLE as workList } from './work-list/sample';
import { SAMPLE as weekPlan } from './week-plan/sample';
import { SAMPLE as categoryValue } from './category-value/sample';
import { SAMPLE as conversion } from './conversion/sample';
import { SAMPLE as weekdayActivity } from './weekday-activity/sample';
import { SAMPLE as quota } from './quota/sample';
import { SAMPLE as jobDurations } from './job-durations/sample';
import { SAMPLE as topAds } from './top-ads/sample';
import { SAMPLE as categories } from './categories/sample';
import { SAMPLE as status } from './status/sample';
import { SAMPLE as statsTable } from './stats-table/sample';
import { SAMPLE as buyerActivity } from './buyer-activity/sample';
import { SAMPLE as kaProfile } from './ka-profile/sample';
import { SAMPLE as reputation } from './reputation/sample';

/** One entry per widget family: what it draws while it has no data. Every look of a family shares it. */
const SAMPLES: Record<string, AnyWidgetSample> = {
  hero, kpis, 'price-projection': priceProjection, 'age-interest': ageInterest, 'price-views': priceViews,
  'price-suggestion': priceSuggestion, 'daily-totals': dailyTotals, 'work-list': workList, 'week-plan': weekPlan,
  'category-value': categoryValue, conversion, 'weekday-activity': weekdayActivity, quota, 'job-durations': jobDurations,
  'top-ads': topAds, categories, status, 'stats-table': statsTable, 'buyer-activity': buyerActivity, 'ka-profile': kaProfile, reputation,
};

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
  'work-list': ({ data, size }) => <WorkList ads={data.counted.counted} hasAds={data.ads.length > 0} size={size} />,
  'week-plan': ({ data, size }) => <WeekPlan plan={data.plan} hasAds={data.ads.length > 0} size={size} />,
  'category-value': ({ data, size }) => <CategoryTreemap ads={data.counted.counted} size={size} look="treemap" />,
  'category-value-bars': ({ data, size }) => <CategoryTreemap ads={data.counted.counted} size={size} look="bars" />,
  conversion: ({ data, size }) => <ConversionBars ads={data.counted.counted} size={size} />,
  'weekday-activity': ({ size }) => <WeekdayActivity size={size} look="cells" />,
  'weekday-activity-columns': ({ size }) => <WeekdayActivity size={size} look="columns" />,
  quota: ({ size }) => <QuotaCard size={size} look="rows" />,
  'quota-gauge': ({ size }) => <QuotaCard size={size} look="gauge" />,
  'job-durations': ({ size }) => <JobDurations size={size} look="bars" />,
  'job-durations-table': ({ size }) => <JobDurations size={size} look="table" />,
  'top-ads': ({ data, size }) => <TopAds ads={data.counted.counted} size={size} />,
  categories: ({ data, size }) => <CategoryBars ads={data.counted.counted} size={size} />,
  status: ({ data, size }) => <StatusDonut ads={data.ads} size={size} />,
  'stats-table': ({ data, size }) => <StatsSection adNames={data.adNames} ads={data.counted.counted} size={size} look="table" />,
  'stats-table-list': ({ data, size }) => <StatsSection adNames={data.adNames} ads={data.counted.counted} size={size} look="list" />,
  'buyer-activity': () => <BuyerActivity />,
  'ka-profile': () => <KaProfile />,
  reputation: ({ size }) => <Reputation size={size} look="chart" />,
  'reputation-figures': ({ size }) => <Reputation size={size} look="figures" />,
  'reputation-bars': ({ size }) => <Reputation size={size} look="bars" />,
};

export const WIDGETS: readonly WidgetDefinition[] = WIDGET_META.map((meta) => {
  const Component = COMPONENTS[meta.id];
  if (!Component) throw new Error(`No component for dashboard widget "${meta.id}"`);
  const sample = SAMPLES[meta.family];
  if (!sample) throw new Error(`No sample for dashboard widget "${meta.id}"`);
  return { ...meta, Component, sample };
});

const BY_ID = new Map(WIDGETS.map((w) => [w.id, w]));

export function getWidget(id: string): WidgetDefinition | undefined {
  return BY_ID.get(id);
}
