// Client part of the dashboard widget contract.
import type { ComponentType } from 'react';
import type { AdListItem } from '@/types/ad';
import type { CurrentStats } from '@/types/stats';
import type { CountedAds } from '@/lib/dashboard/counted-ads';
import type { PlanDay } from '@/lib/dashboard/week-plan';
import type { WidgetMeta, WidgetSize } from '@/lib/dashboard/widget-types';
import type { AnyWidgetSample } from './sample/ads';

export interface DashboardData {
  /** Every ad */
  ads: AdListItem[];
  stats: CurrentStats | undefined;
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
  /** What the widget draws while it has no data (client only: the server reads meta, never samples). */
  sample: AnyWidgetSample;
}
