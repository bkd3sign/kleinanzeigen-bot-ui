import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Real input: ads with synced figures, and chains of ads that are gone for good. */
export const SAMPLE: WidgetSample<SampleAds, { synced: number; gone: number }> = {
  data: sampleAds,
  text: 'Daten werden nach dem nächsten Bot-Lauf verfügbar.',
  isEmpty: ({ synced, gone }) => synced === 0 && gone === 0,
};
