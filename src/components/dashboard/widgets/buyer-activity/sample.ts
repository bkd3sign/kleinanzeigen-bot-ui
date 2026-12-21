// Sample buyer activity for the heatmap before any conversation was read: last-message times of the past four weeks,
// clustered in the evening (6–9 pm) and on the weekend, some at midday, none at night. The times are generated from the
// counts below, so the heatmap, its busiest slot and the footer line all derive from the same data.
import { addDays, dayKey, localToIso, weekdayIndex, type BuyerActivityData } from '../sdk';
import type { WidgetSample } from '../sample/ads';

export const SAMPLE: WidgetSample<BuyerActivityData, BuyerActivityData | undefined> = {
  data: sampleBuyerActivity,
  title: 'Noch keine Käufer-Nachrichten',
  text: 'Sobald Käufer dir schreiben, siehst du hier, wann die meisten Anfragen kommen.',
  failed: { title: 'Käufer-Aktivität nicht abrufbar', text: 'Die Konversationen konnten gerade nicht gelesen werden.' },
  isEmpty: (data) => !data || data.state !== 'ok' || !data.receivedDates?.length,
};

const WEEKS = 4;

/** Conversations per weekday (Monday first) and three-hour slot (0–3 … 21–24 h). */
const COUNTS: readonly (readonly number[])[] = [
  [0, 0, 0, 1, 2, 1, 5, 2],
  [0, 0, 0, 1, 1, 2, 6, 2],
  [0, 0, 0, 0, 2, 2, 5, 3],
  [0, 0, 0, 1, 2, 1, 6, 2],
  [0, 0, 0, 1, 2, 3, 7, 3],
  [0, 0, 1, 3, 4, 4, 8, 4],
  [0, 0, 1, 2, 3, 5, 9, 5],
];

/** The activity answer as the activity route gives it, at `now` (epoch ms). */
export function sampleBuyerActivity(now: number): BuyerActivityData {
  const today = dayKey(new Date(now));
  // The last four days of each weekday within the past four weeks
  const days: string[][] = Array.from({ length: 7 }, () => []);
  for (let ago = 0; ago < WEEKS * 7; ago += 1) {
    const day = addDays(today, -ago);
    days[weekdayIndex(day)].push(day);
  }
  const receivedDates = COUNTS.flatMap((slots, weekday) => slots.flatMap((count, slot) => (
    Array.from({ length: count }, (_, i) => {
      const hour = String(slot * 3 + (i % 3)).padStart(2, '0');
      const minute = String((i * 17 + slot * 7) % 60).padStart(2, '0');
      return localToIso(days[weekday][i % WEEKS], `${hour}:${minute}:00`);
    })
  )));
  return { state: 'ok', receivedDates, total: receivedDates.length, capped: false, fetchedAt: new Date(now).toISOString() };
}
