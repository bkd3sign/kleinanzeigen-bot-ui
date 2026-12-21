import { adsSample } from '../sample/ads';

/** Only an account without any ad draws the sample; with ads and nothing to do the card says so itself. */
export const SAMPLE = adsSample<{ hasAds: boolean; paused: boolean }>(
  'Sobald du Anzeigen hast, zeigt die Karte hier, was bei ihnen als Nächstes zu tun ist.',
  ({ hasAds, paused }) => !hasAds && !paused,
);
