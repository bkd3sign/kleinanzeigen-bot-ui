import type { JobsView } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<SampleAds, JobsView | undefined> = {
  data: sampleAds,
  text: 'Noch keine abgeschlossenen Jobs.',
  isEmpty: (view) => !view?.durations?.length,
};
