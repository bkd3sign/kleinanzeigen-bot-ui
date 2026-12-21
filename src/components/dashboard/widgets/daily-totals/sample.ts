import { hasTrend, type DailySeries } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<SampleAds, DailySeries | undefined> = {
  data: sampleAds,
  title: 'Noch kein Verlauf',
  text: 'Sobald der Abgleich mindestens zwei Tage lang Zahlen gesammelt hat, zeigt die Karte hier den Verlauf.',
  isEmpty: (series) => !series || !hasTrend(series),
};
