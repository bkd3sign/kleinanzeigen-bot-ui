'use client';

import { Badge, Panel } from '@/components/ui';
import { formatInt, formatRating, useKaProfile } from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './KaProfile.module.scss';

/** The badge names Kleinanzeigen awards, shown as quiet star rows (no maximum in the API). */
const BADGE_LABELS: Record<string, string> = {
  rating: 'Bewertung',
  friendliness: 'Freundlichkeit',
  reliability: 'Zuverlässigkeit',
};

/** The API sends percent and time labels without a space: "96%" becomes "96 %". */
const spaced = (value: string): string => value.replace(/(\d)(%|h)\b/, '$1\u00a0$2');

/** The account as Kleinanzeigen shows it: rating as the crest, counters, answer behaviour and badges. */
export function KaProfile() {
  const { data: stored, isLoading, isError } = useKaProfile();

  const head = { title: 'Dein Konto bei Kleinanzeigen', desc: 'Anzeigen, Antwortverhalten und Bewertung deines Kontos' } as const;

  const { data: sample, panel } = useSampleOf(SAMPLE, stored, [{ isLoading, isError }]);
  const data = sample ?? stored!;

  // The star bar fills with the rating (0-5); a rating counts only with at least one review.
  // The reputation service answers 0/0 for an account without reviews, which is "no rating", not zero stars.
  const ratingCount = data.ratingCount ?? 0;
  const ratingValue = data.averageRating !== undefined && ratingCount > 0 ? Math.max(0, Math.min(5, data.averageRating)) : null;
  const tiles = [
    { label: 'Anzeigen', value: data.totalAds !== undefined ? formatInt(data.totalAds) : '–' },
    { label: 'online', value: data.onlineAds !== undefined ? formatInt(data.onlineAds) : '–' },
    { label: 'Antwortrate', value: spaced(data.badges?.find((badge) => badge.name === 'replyRate')?.value ?? '') || '–' },
    { label: 'Antwortzeit', value: data.replySpeed ? `≈ ${spaced(data.replySpeed)}` : '–' },
  ];
  const levels = (data.badges ?? [])
    .filter((badge) => badge.name in BADGE_LABELS)
    .map((badge) => ({ label: BADGE_LABELS[badge.name], stars: '★'.repeat(badge.level) }));

  return (
    <Panel
      {...head}
      aside={sample ? undefined : data.ratingBadge && <Badge variant="success" dot>{data.ratingBadge}-Zufriedenheit</Badge>}
      sample={panel}
      footer={(
        <>
          <span>Mitglied seit {data.memberSince ?? '–'}</span>
          {data.followers !== undefined && <span>{formatInt(data.followers)} Follower</span>}
        </>
      )}
    >
      <div className={styles.body}>
        <div className={styles.ratingBlock}>
          <div className={styles.ratingLine}>
            <span className={styles.ratingValue}>{ratingValue !== null ? formatRating(ratingValue) : '–'}</span>
            <div className={styles.ratingSide}>
              {ratingValue !== null && (
                <span className={styles.ratingStars} role="img" aria-label={`${formatRating(ratingValue)} von 5 Sternen`}>
                  <span className={styles.starsTrack} aria-hidden="true">★★★★★</span>
                  <span className={styles.starsFill} aria-hidden="true" style={{ width: `${(ratingValue / 5) * 100}%` }}>★★★★★</span>
                </span>
              )}
              <span className={styles.ratingCount}>
                {ratingValue !== null ? `${formatInt(ratingCount)} ${ratingCount === 1 ? 'Bewertung' : 'Bewertungen'}` : 'Keine Bewertungen'}
              </span>
            </div>
          </div>
        </div>
        <div className={styles.tiles}>
          {tiles.map((tile) => (
            <div key={tile.label} className={styles.tile}>
              <span className={styles.tileValue}>{tile.value}</span>
              <span className={styles.tileLabel}>{tile.label}</span>
            </div>
          ))}
        </div>
        {levels.length > 0 && (
          <div className={styles.badges}>
            <span className={styles.badgeHead}>Abzeichen</span>
            <div className={styles.badgeRows}>
              {levels.map((badge) => (
                <Badge key={badge.label} variant="muted">{badge.label} <span className={styles.badgeStars}>{badge.stars}</span></Badge>
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
