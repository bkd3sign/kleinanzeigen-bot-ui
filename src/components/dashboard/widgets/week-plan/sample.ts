import { adsSample } from '../sample/ads';

/** Only an account without any ad draws the sample; with ads and an empty week the empty day boxes stay. Real input: whether the account has ads. */
export const SAMPLE = adsSample<boolean>('Sobald du Anzeigen hast, zeigt die Karte hier Neueinstellungen, Preissenkungen und Ablaufdaten der nächsten 7 Tage.', (hasAds) => !hasAds);
