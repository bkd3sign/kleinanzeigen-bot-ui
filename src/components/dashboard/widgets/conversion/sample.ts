import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Real input: the number of ads with synced figures. */
export const SAMPLE: WidgetSample<SampleAds, number> = {
  data: sampleAds,
  text: 'Noch keine Zahlen – sie entstehen mit dem ersten Abgleich mit Kleinanzeigen.',
  isEmpty: (synced) => synced === 0,
};
