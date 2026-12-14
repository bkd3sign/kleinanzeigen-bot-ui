import { looks as categories } from '@/components/dashboard/widgets/categories/meta';
import { looks as categoryValue } from '@/components/dashboard/widgets/category-value/meta';
import { looks as conversion } from '@/components/dashboard/widgets/conversion/meta';
import { looks as ageInterest } from '@/components/dashboard/widgets/age-interest/meta';
import { looks as dailyTotals } from '@/components/dashboard/widgets/daily-totals/meta';
import { looks as hero } from '@/components/dashboard/widgets/hero/meta';
import { looks as jobDurations } from '@/components/dashboard/widgets/job-durations/meta';
import { looks as kpis } from '@/components/dashboard/widgets/kpis/meta';
import { looks as priceProjection } from '@/components/dashboard/widgets/price-projection/meta';
import { looks as priceSuggestion } from '@/components/dashboard/widgets/price-suggestion/meta';
import { looks as priceViews } from '@/components/dashboard/widgets/price-views/meta';
import { looks as quota } from '@/components/dashboard/widgets/quota/meta';
import { looks as statsTable } from '@/components/dashboard/widgets/stats-table/meta';
import { looks as buyerActivity } from '@/components/dashboard/widgets/buyer-activity/meta';
import { looks as kaProfile } from '@/components/dashboard/widgets/ka-profile/meta';
import { looks as weekdayActivity } from '@/components/dashboard/widgets/weekday-activity/meta';
import { looks as weekPlan } from '@/components/dashboard/widgets/week-plan/meta';
import { looks as topAds } from '@/components/dashboard/widgets/top-ads/meta';
import { looks as status } from '@/components/dashboard/widgets/status/meta';
import { looks as workList } from '@/components/dashboard/widgets/work-list/meta';
import type { DataSource, Layout, WidgetCategory, WidgetMeta } from './widget-types';

export const WIDGET_CATEGORY_LABELS: Record<WidgetCategory, string> = {
  overview: 'Übersicht',
  performance: 'Leistung',
  price: 'Preis',
  time: 'Zeit',
  account: 'Konto & Bot',
};

export const DATA_SOURCE_LABELS: Record<DataSource, string> = {
  ads: 'Anzeigen',
  stats: 'Statistik',
  jobs: 'Bot-Jobs',
  quota: 'Kontingent',
  messages: 'Nachrichten',
  schedules: 'Zeitpläne',
};

/** When a data source changes; shown in the preview modal. */
export const DATA_SOURCE_REFRESH: Record<DataSource, string> = {
  ads: 'bei jeder Änderung einer Anzeige',
  stats: 'bei jedem Abgleich mit Kleinanzeigen',
  jobs: 'nach jedem Bot-Lauf',
  quota: 'bei jedem Abgleich mit Kleinanzeigen',
  messages: 'laufend',
  schedules: 'bei jeder Änderung eines Zeitplans',
};

/** Every widget in board order, one family per line (its `meta.ts`); the looks of a family stand next to each other, its first look leads. */
export const WIDGET_META: readonly WidgetMeta[] = [
  ...hero,
  ...kpis,
  ...priceProjection,
  ...priceViews,
  ...ageInterest,
  ...priceSuggestion,
  ...workList,
  ...weekPlan,
  ...categoryValue,
  ...conversion,
  ...weekdayActivity,
  ...buyerActivity,
  ...dailyTotals,
  ...quota,
  ...jobDurations,
  ...topAds,
  ...categories,
  ...status,
  ...statsTable,
  ...kaProfile,
];

/** The standard arrangement "Zurücksetzen" restores: the reviewed dashboard, explicitly listed so it does not silently change with catalog edits. */
export const DEFAULT_LAYOUT: Layout = [
  { id: 'hero', size: 'm' },
  { id: 'kpis', size: 's' },
  { id: 'price-projection', size: 'm' },
  { id: 'work-list', size: 's' },
  { id: 'week-plan', size: 'l' },
  { id: 'category-value', size: 'm' },
  { id: 'weekday-activity', size: 'm' },
  { id: 'quota', size: 's', stacked: true },
  { id: 'daily-totals', size: 'l' },
  { id: 'top-ads', size: 's' },
  { id: 'categories', size: 's' },
  { id: 'status', size: 's' },
  { id: 'conversion', size: 'm' },
  { id: 'job-durations', size: 'm' },
  { id: 'stats-table', size: 'l' },
];
