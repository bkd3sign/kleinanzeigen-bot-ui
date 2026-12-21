// The one door from a dashboard widget to the app. A widget lives in `widgets/<family>/`: `meta.ts` (no React;
// `firstLook`/`anotherLook` from `@/lib/dashboard/widget-define`), its components, styles and tests. Components take
// data, hooks, helpers and types only from here, UI only from `@/components/ui` (tokens, `mixins.scss`, `cell-narrow`
// for narrow cells); ESLint blocks every other import. A renamed widget keeps its old id in `formerIds`.


// Data and behaviour hooks
export { useBuyerActivity, useKaProfile, useResponderStatus } from '@/hooks/useMessages';
export { useData } from '@/hooks/useData';
export type { BuyerActivityData, KaProfileData } from '@/types/message';
export { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
export { useCountUp } from '@/hooks/useCountUp';
export { useElementSize } from '@/hooks/useElementSize';
export { JOBS_MAX, useJobs } from '@/hooks/useJobs';
export { useIsWide } from '@/hooks/useIsWide';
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
export { bucketFigureText, bucketRowText, partsText, type QuotaBucketView, type QuotaStage, type QuotaView } from '@/lib/ads/quota-view';
export { isExpiringSoon, parseKaDate, statsFor, type AdStatusLabel } from '@/lib/ads/status';
export { thumbUrl } from '@/lib/images/thumb-url';
export { PAUSE_REASON_LABEL } from '@/lib/messaging/responderBadge';
export { BOARD_COLUMNS_MIN_WIDTH } from '@/lib/dashboard/breakpoints';
export { loadAdHistory, type AdHistory } from '@/lib/stats/ad-history';
export { formatStand } from '@/lib/stats/sync-labels';
export { useVisibleWidth } from '@/hooks/useVisibleWidth';
export { useChartTip } from '@/hooks/useChartTip';

// Dashboard figures
export { adValue, categoryCounts, categoryValues, percentOf, UNCATEGORIZED } from '@/lib/dashboard/category-value';
export { categoryConversion, type CategoryConversion, type ConversionRow } from '@/lib/dashboard/conversion';
export { countedAds, uncountedNote, type CountedAds } from '@/lib/dashboard/counted-ads';
export { daysOnline } from '@/lib/dashboard/days-online';
export { ageInterestPoints, isCold, type AgeInterestPoint } from '@/lib/dashboard/age-interest';
export { isAboveSuggestion, oldestFetchedAt, priceGapRows, type GapTone } from '@/lib/dashboard/price-gap';
export { priceDropStats } from '@/lib/dashboard/price-drop';
export {
  REPUTATION_RANGES, reputationDays, reputationDelta, reputationPeriods, reputationRangeParam, type ReputationRange,
} from '@/lib/dashboard/reputation-growth';
export { priceViewsPoints, type PriceViewsPoint } from '@/lib/dashboard/price-views';
export { salesValueProjection, type PriceChange, type SalesValueProjection } from '@/lib/dashboard/projection';
export { quotaTone, type QuotaTone } from '@/lib/dashboard/quota-tone';
export { statsSums } from '@/lib/dashboard/stats-sums';
export { statusBuckets } from '@/lib/dashboard/status-buckets';
export { hasTrend, lastValues, weekdayActivity, weekOverWeek, type DailyKey, type WeekdayActivity } from '@/lib/dashboard/trend';
export { isSameDay, PLAN_KINDS, weekPlan, type PlanDay, type PlanItem, type PlanKind } from '@/lib/dashboard/week-plan';
export { workItems, type WorkHint } from '@/lib/store/views/work-items';

// Formatting (never toLocale*String or Intl in a widget)
export {
  addDays, dayKey, formatDay, formatDayMonth, formatDayMonthYear, formatWeekdayDayMonth, formatWeekdayDayMonthTime, formatWeekdayLongDayMonth, formatWeekdayShort,
  localClock, localDate, localToIso, minutesIntoDay, weekdayIndex,
} from '@/lib/format-date';
export { formatDecimal1, formatDurationShort, formatEuro, formatInt, formatPercent1, formatRating, formatSignedPercent } from '@/lib/format-number';

// Types
export type { WidgetSize } from '@/lib/dashboard/widget-types';
export type { AdListItem } from '@/types/ad';
export type { AdChainRound, AdChainRow, AdStatsEntry, AdStatsHistoryEntry, CurrentStats, DailyTotal, PriceSuggestion } from '@/types/stats';
export type { DailySeries } from '@/lib/store/views/ad-stats';
export type { ReputationSeriesData } from '@/lib/store/views/reputation';
export type { JobsView } from '@/lib/store/views/jobs';
export type { MessageCountsCurrent } from '@/lib/store/history-datasets';
export type { DashboardData, WidgetProps } from './types';
