// Client part of the dashboard widget contract.
import type { ComponentType } from 'react';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';
import type { CountedAds } from '@/lib/dashboard/counted-ads';
import type { PlanDay } from '@/lib/dashboard/week-plan';
import type { WidgetMeta, WidgetSize } from '@/lib/dashboard/widget-types';

export interface DashboardData {
  /** Every ad */
  ads: AdListItem[];
  stats: StatsResponse | undefined;
  counted: CountedAds;
  plan: PlanDay[];
  /** Ad id → title, for the stats table */
  adNames: Record<string, string>;
}

export interface WidgetProps {
  data: DashboardData;
  /** The size the user chose; a narrow cell only rearranges the content */
  size: WidgetSize;
}

/** Meta data plus a thin adapter onto the card component */
export interface WidgetDefinition extends WidgetMeta {
  Component: ComponentType<WidgetProps>;
}
