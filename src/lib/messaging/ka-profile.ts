import fs from 'fs';
import path from 'path';
import { gatewayFetch, kaSessionFetch } from '@/lib/messaging/gateway';

/** What the account card shows; every figure optional, the widget renders "–" for the missing ones. */
export interface KaProfileSummary {
  /** All ads the account ever created (`historicalPostedAds`). */
  totalAds?: number;
  /** Ads currently online (`postedAds`). */
  onlineAds?: number;
  /** Member since, as Kleinanzeigen prints it (`userSince`, e.g. "01.01.2014"). */
  memberSince?: string;
  /** Followers of the account (`followersCounter`). */
  followers?: number;
  /** Kleinanzeigen's own answer time label (`replySpeedShort`, e.g. "3h"). */
  replySpeed?: string;
  /** Badges Kleinanzeigen awards (`userBadges`: friendliness, reliability, reply rate, …). */
  badges: { name: string; level: number; value?: string }[];
  /** Average rating badge label (`averageRatingBadge`, e.g. "TOP"). */
  ratingBadge?: string;
  /** Average rating from the reputation service, 0–5 (`total.averageRating`). */
  averageRating?: number;
  /** Number of reviews behind the rating (`total.ratingReviewCount`). */
  ratingCount?: number;
  fetchedAt: string;
}

/** Cache lifetime of the profile: the numbers move slowly, one fetch per half hour is enough. */
const PROFILE_TTL_MS = 30 * 60 * 1000;

const profilePath = (workspace: string) => path.join(workspace, '.temp', 'ka-profile.json');

function readCache(workspace: string): KaProfileSummary | null {
  try {
    const raw = JSON.parse(fs.readFileSync(profilePath(workspace), 'utf-8')) as KaProfileSummary;
    if (!raw || typeof raw.fetchedAt !== 'string' || !Array.isArray(raw.badges)) return null;
    return {
      ...raw,
      badges: raw.badges.filter((badge) => typeof badge?.name === 'string' && typeof badge?.level === 'number'),
    };
  } catch {
    return null;
  }
}

function isFresh(cache: KaProfileSummary | null): boolean {
  return cache !== null && Date.now() - Date.parse(cache.fetchedAt) < PROFILE_TTL_MS;
}

function writeCache(workspace: string, summary: KaProfileSummary): void {
  fs.mkdirSync(path.dirname(profilePath(workspace)), { recursive: true });
  fs.writeFileSync(profilePath(workspace), JSON.stringify(summary), 'utf-8');
}

interface RawProfile {
  userId?: string;
  userSince?: string;
  postedAds?: number;
  historicalPostedAds?: number;
  followersCounter?: number;
  replySpeedShort?: string;
  averageRatingBadge?: string;
  userBadges?: { name?: string; level?: number; value?: string }[];
}

interface RawReputation {
  total?: { averageRating?: number; ratingReviewCount?: number };
}

/**
 * The account's Kleinanzeigen profile, from the session's login. Served from the cache while it is
 * fresh; otherwise one fetch of `m-mein-profil.json` (plus the reputation summary, which may fail
 * without taking the card down). null when no usable session answers.
 */
export async function kaProfileSummary(workspace: string): Promise<KaProfileSummary | null> {
  const cached = readCache(workspace);
  if (isFresh(cached)) return cached;

  const profileRes = await kaSessionFetch(workspace, 'https://www.kleinanzeigen.de/m-mein-profil.json', { timeoutMs: 15_000 });
  if (!profileRes || !profileRes.ok) return cached;
  let profile: RawProfile;
  try {
    profile = await profileRes.json() as RawProfile;
  } catch {
    return cached;
  }

  const summary: KaProfileSummary = {
    totalAds: typeof profile.historicalPostedAds === 'number' ? profile.historicalPostedAds : undefined,
    onlineAds: typeof profile.postedAds === 'number' ? profile.postedAds : undefined,
    memberSince: typeof profile.userSince === 'string' ? profile.userSince : undefined,
    followers: typeof profile.followersCounter === 'number' ? profile.followersCounter : undefined,
    replySpeed: typeof profile.replySpeedShort === 'string' ? profile.replySpeedShort : undefined,
    ratingBadge: typeof profile.averageRatingBadge === 'string' ? profile.averageRatingBadge : undefined,
    badges: (profile.userBadges ?? [])
      .filter((badge) => typeof badge.name === 'string' && typeof badge.level === 'number')
      .map((badge) => ({ name: badge.name as string, level: badge.level as number, value: typeof badge.value === 'string' ? badge.value : undefined })),
    fetchedAt: new Date().toISOString(),
  };

  // The rating comes from the reputation service: it is optional, a failure keeps the profile figures
  if (profile.userId) {
    try {
      const repRes = await gatewayFetch(`https://gateway.kleinanzeigen.de/user-reputation-service/public/users/${profile.userId}/reputation-summary`, workspace);
      if (repRes.ok) {
        const rep = await repRes.json() as RawReputation;
        if (typeof rep.total?.averageRating === 'number') summary.averageRating = rep.total.averageRating;
        if (typeof rep.total?.ratingReviewCount === 'number') summary.ratingCount = rep.total.ratingReviewCount;
      }
    } catch { /* reputation stays empty, the profile stands alone */ }
  }

  try {
    writeCache(workspace, summary);
  } catch { /* a full disk must not lose the freshly fetched summary */ }
  return summary;
}
