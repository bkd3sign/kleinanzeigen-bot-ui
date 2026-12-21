import type { SalesValueProjection } from '../sdk';
import { sampleAds, type SampleAds, type WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<SampleAds, SalesValueProjection | null> = {
  data: sampleAds,
  title: 'Keine Preisprojektion',
  text: 'Sobald eine aktive Anzeige eine automatische Preissenkung hat, zeigt die Karte hier den Verlauf.',
  isEmpty: (projection) => !projection,
};
