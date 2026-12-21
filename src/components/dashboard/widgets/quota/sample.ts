// Sample quota for the card before the first sync: 38 of about 100 free new ads in 30 days, goods and vehicle parts
// summed, plus the cars count of its own.
import { GENERAL_QUOTA, type QuotaView } from '../sdk';
import type { WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<QuotaView, QuotaView | null> = {
  data: sampleQuota,
  text: 'Noch kein Kontingent – es erscheint mit dem ersten Abgleich mit Kleinanzeigen.',
  isEmpty: (view) => !view,
};

/** The last sync's usage as the quota hook builds it, at `now` (epoch ms). */
export function sampleQuota(now: number): QuotaView {
  const main = {
    bucket: GENERAL_QUOTA,
    label: 'Waren & Fahrzeugzubehör',
    used: 38,
    limit: 100,
    price: '1,99 €',
    stage: 'ok' as const,
    free: 62,
    approximate: true,
    parts: [
      { bucket: 'CONSUMER_GOODS', label: 'Waren', used: 34 },
      { bucket: 'VEHICLE_PARTS', label: 'Fahrzeugzubehör', used: 4 },
    ],
  };
  const cars = { bucket: 'CARS', label: 'Autos', used: 1, limit: null, price: null, stage: 'ok' as const, free: null, approximate: false, freeOf: 2 };
  return { buckets: [main, cars], limited: main, fetchedAt: new Date(now - 12 * 60_000).toISOString() };
}
