import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Real input: the number of ads (or gone chains) with views. */
export const SAMPLE: WidgetSample<SampleAds, number> = { data: sampleAds, text: 'Noch keine Aufrufe auf Kleinanzeigen.', isEmpty: (rows) => rows === 0 };
