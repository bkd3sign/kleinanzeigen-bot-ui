import { weekdayActivity, type DailyTotal } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<SampleAds, DailyTotal[] | undefined> = {
  data: sampleAds,
  text: 'Noch kein Verlauf – er entsteht mit jedem Abgleich mit Kleinanzeigen.',
  isEmpty: (totals) => weekdayActivity(totals ?? []).basisDays === 0,
};
