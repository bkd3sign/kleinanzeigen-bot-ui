// Sample account profile for the card before Kleinanzeigen answered with figures.
import type { KaProfileData } from '../sdk';
import type { WidgetSample } from '../sample/ads';

/** Empty when Kleinanzeigen gave no answer or one without a single figure. */
export const SAMPLE: WidgetSample<KaProfileData, KaProfileData | undefined> = {
  data: sampleKaProfile,
  title: 'Noch keine Konto-Daten',
  text: 'Kleinanzeigen hat noch keine Zahlen zu deinem Konto geliefert.',
  failed: { title: 'Konto nicht geladen', text: 'Dein Konto bei Kleinanzeigen konnte nicht geladen werden.' },
  isEmpty: (p) => !p || (p.totalAds === undefined && p.onlineAds === undefined && !p.ratingCount && !p.followers && !p.badges?.length),
};

/** The profile summary as the profile route gives it, at `now` (epoch ms). */
export function sampleKaProfile(now: number): KaProfileData {
  return {
    totalAds: 14,
    onlineAds: 14,
    memberSince: '2019',
    followers: 38,
    replySpeed: '2h',
    badges: [
      { name: 'replyRate', level: 0, value: '96%' },
      { name: 'rating', level: 3 },
      { name: 'friendliness', level: 3 },
      { name: 'reliability', level: 2 },
    ],
    ratingBadge: 'Top',
    averageRating: 4.8,
    ratingCount: 52,
    fetchedAt: new Date(now).toISOString(),
  };
}
