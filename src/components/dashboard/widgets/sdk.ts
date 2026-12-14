// The one door from a dashboard widget to the app. A widget lives in `widgets/<family>/`: `meta.ts` (no React;
// `firstLook`/`anotherLook` from `@/lib/dashboard/widget-define`), its components, styles and tests. Components take
// data, hooks, helpers and types only from here, UI only from `@/components/ui` (tokens, `mixins.scss`, `cell-narrow`
// for narrow cells); ESLint blocks every other import. A renamed widget keeps its old id in `formerIds`; every look
// is listed in `.github/scripts/ui-check/widgets.mjs`, which a test compares with WIDGET_META.


// Data and behaviour hooks
export { useAdStats } from '@/hooks/useAdStats';
export { useBuyerActivity, useKaProfile, useUnreadCount } from '@/hooks/useMessages';
export type { BuyerActivityData, KaProfileData } from '@/types/message';
export { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
export { useCountUp } from '@/hooks/useCountUp';
export { useElementSize } from '@/hooks/useElementSize';
export { JOBS_MAX, useJobs } from '@/hooks/useJobs';
export { useResponderStatus } from '@/hooks/useMessages';
export { useNow } from '@/hooks/useNow';
export { useQuota } from '@/hooks/useQuota';
export { useSaveData } from '@/hooks/useSaveData';
export { useSchedules } from '@/hooks/useSchedules';
export { useScrollFade } from '@/hooks/useScrollFade';
export { useSegmentPeek } from '@/hooks/useSegmentPeek';
export { useSort } from '@/hooks/useSort';

// Shared parts outside the UI primitives
export { InfoTip } from '@/components/ads/AdForm/InfoTip';
export { QuotaMeter } from '@/components/shared/QuotaMeter';
export { summarizeJobs } from '@/components/bot/jobSummary';

// Ads, quota and stats helpers
export { GENERAL_QUOTA } from '@/lib/ads/insertion-fee';
export { adEditHref } from '@/lib/ads/links';
export { statusFilterKey } from '@/lib/ads/list-filter';
export { onlineTile } from '@/lib/ads/online-tile';
export { adPriceDisplay } from '@/lib/ads/price-display';
export { bucketFigureText, bucketRowText, partsText, type QuotaBucketView, type QuotaStage } from '@/lib/ads/quota-view';
export { isExpiringSoon, parseKaDate, statsFor, type AdStatusLabel } from '@/lib/ads/status';
export { thumbUrl } from '@/lib/images/thumb-url';
export { PAUSE_REASON_LABEL } from '@/lib/messaging/responderBadge';
export { loadAdHistory } from '@/lib/stats/ad-history';
export { formatStand } from '@/lib/stats/sync-labels';

// Dashboard figures
export { adValue, categoryCounts, categoryValues, percentOf, UNCATEGORIZED } from '@/lib/dashboard/category-value';
export { categoryConversion, type CategoryConversion, type ConversionRow } from '@/lib/dashboard/conversion';
export { uncountedNote, type CountedAds } from '@/lib/dashboard/counted-ads';
export { daysOnline } from '@/lib/dashboard/days-online';
export { ageInterestPoints, isCold, type AgeInterestPoint } from '@/lib/dashboard/age-interest';
export { DAILY_WINDOW_DAYS, dailySeries, hasTrend, seriesDate, type DailySeries } from '@/lib/dashboard/daily-series';
export { commandDurations, formatDurationShort, jobsPerDay } from '@/lib/dashboard/job-stats';
export { isAboveSuggestion, oldestFetchedAt, priceGapRows, type GapTone } from '@/lib/dashboard/price-gap';
export { priceDropStats } from '@/lib/dashboard/price-drop';
export { priceViewsPoints, type PriceViewsPoint } from '@/lib/dashboard/price-views';
export { salesValueProjection, type PriceChange, type SalesValueProjection } from '@/lib/dashboard/projection';
export { quotaTone, type QuotaTone } from '@/lib/dashboard/quota-tone';
export { statusBuckets } from '@/lib/dashboard/status-buckets';
export { lastValues, weekdayActivity, weekOverWeek, type DailyKey, type WeekdayActivity } from '@/lib/dashboard/trend';
export { isSameDay, PLAN_KINDS, type PlanDay, type PlanItem, type PlanKind } from '@/lib/dashboard/week-plan';
export { workItems, type WorkHint } from '@/lib/dashboard/work-items';

// Formatting (never toLocale*String or Intl in a widget)
export {
  formatDay, formatDayMonth, formatDayMonthYear, formatWeekdayDayMonth, formatWeekdayDayMonthTime, formatWeekdayLongDayMonth, localClock,
} from '@/lib/format-date';
export { formatDecimal1, formatEuro, formatInt, formatPercent1, formatRating, formatSignedPercent } from '@/lib/format-number';

// Types
export type { WidgetSize } from '@/lib/dashboard/widget-types';
export type { AdListItem } from '@/types/ad';
export type { AdStatsEntry, AdStatsHistoryEntry } from '@/types/stats';
export type { DashboardData, WidgetProps } from './types';
