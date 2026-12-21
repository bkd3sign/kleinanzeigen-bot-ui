import type { AgeInterestPoint } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

/** Fewer ads than this have no meaningful spread. */
const MIN_ADS = 3;

export const SAMPLE: WidgetSample<SampleAds, AgeInterestPoint[]> = {
  data: sampleAds,
  title: 'Noch zu wenige Anzeigen mit Aktivierungsdatum',
  text: 'Sobald mindestens drei Anzeigen mit Aktivierungsdatum und Nachrichten vorliegen, zeigt die Karte hier, ab wann Anzeigen kalt werden.',
  isEmpty: (points) => points.length < MIN_ADS,
};
