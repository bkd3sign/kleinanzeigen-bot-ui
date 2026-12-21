import type { AdListItem } from '../sdk';
import { adsSample, noAds } from '../sample/ads';

export const SAMPLE = adsSample<AdListItem[]>('Sobald du Anzeigen hast, zeigt die Karte hier, in welchen Kategorien dein Geld gebunden ist.', noAds);
