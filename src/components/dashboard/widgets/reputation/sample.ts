// Sample reputation for the card before the first stored day: reviews and followers growing a little each day, the
// average rating drifting between 4,7 and 4,9, every day recorded.
import { addDays, dayKey, type ReputationSeriesData } from '../sdk';
import type { WidgetSample } from '../sample/ads';

/** A trend needs two stored days; the figures look stands from the first one. */
export const SAMPLE: WidgetSample<ReputationSeriesData, { series: ReputationSeriesData | null | undefined; figures: boolean }, number> = {
  data: sampleReputation,
  title: 'Noch kein Verlauf',
  text: 'Der Verlauf beginnt mit dem ersten Abruf deines Kontos und wächst um einen Wert pro Tag.',
  isEmpty: ({ series, figures }) => !series || (!figures && series.recordedDays < 2),
};

/** `days` stored days ending with the day of `now` (epoch ms). */
export function sampleReputation(now: number, days: number): ReputationSeriesData {
  const indexes = Array.from({ length: days }, (_, i) => i);
  return {
    start: addDays(dayKey(new Date(now)), -(days - 1)),
    ratingCount: indexes.map((i) => 180 + i + Math.floor(i / 9)),
    followers: indexes.map((i) => 24 + Math.floor(i / 4)),
    averageRating: indexes.map((i) => Math.round((4.7 + (i % 7) / 35) * 100) / 100),
    recorded: indexes.map(() => true),
    recordedDays: days,
  };
}
