import type { AdListItem } from '../sdk';
import { adsSample } from '../sample/ads';

/** Unread messages the sample account shows. */
export const SAMPLE_UNREAD = 3;

/** Empty while the account has no ad and no unread message (a real unread count must stay readable). */
export const SAMPLE = adsSample<{ ads: AdListItem[]; unread: number | undefined }>(
  'Sobald du Anzeigen hast, zeigt die Karte hier den Verkaufswert und die Live-Zahlen.',
  ({ ads, unread }) => ads.length === 0 && !unread,
);
