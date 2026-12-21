import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Real input: the number of ads that have a stored recommendation. */
export const SAMPLE: WidgetSample<SampleAds, number> = { data: sampleAds, text: 'Noch kein Vergleich – kommt mit dem nächsten Abgleich.', isEmpty: (rows) => rows === 0 };
