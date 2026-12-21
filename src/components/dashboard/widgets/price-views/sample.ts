import type { PriceViewsPoint } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Fewer ads than this have no meaningful spread. */
const MIN_ADS = 3;

export const SAMPLE: WidgetSample<SampleAds, PriceViewsPoint[]> = {
  data: sampleAds,
  title: 'Noch zu wenige Anzeigen mit Aufrufen',
  text: 'Sobald mindestens drei Anzeigen mit Preis und Aufrufen vorliegen, zeigt die Karte hier, welche zu teuer wirken.',
  isEmpty: (points) => points.length < MIN_ADS,
};
