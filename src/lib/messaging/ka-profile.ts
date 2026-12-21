import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import { gatewayFetch, kaSessionFetch } from '@/lib/messaging/gateway';
import { dataset } from '@/lib/store/dataset';
import { KA_PROFILE_TTL_MS } from '@/lib/store/function-datasets';
import { reputationValues } from '@/lib/store/history-datasets';
import { recordReputation } from '@/lib/store/history';
import { checkKaAccount } from '@/lib/store/ka-account';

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

function readCache(workspace: string): KaProfileSummary | null {
  const raw = dataset<KaProfileSummary>('ka-profile', workspace).read();
  if (!raw) return null;
  return {
    ...raw,
    badges: raw.badges.filter((badge) => typeof badge?.name === 'string' && typeof badge?.level === 'number'),
  };
}

/** Cache lifetime of the profile (see the dataset entry): the numbers move slowly, one fetch per half hour is enough. */
function isFresh(cache: KaProfileSummary | null): boolean {
  return cache !== null && Date.now() - Date.parse(cache.fetchedAt) < KA_PROFILE_TTL_MS;
}

function writeCache(workspace: string, summary: KaProfileSummary): Promise<void> {
  return dataset<KaProfileSummary>('ka-profile', workspace).write(summary);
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

/** Another Kleinanzeigen account than the stored history belongs to: nothing is cached or recorded until the user chooses. */
export interface KaProfileAccountChanged {
  status: 'account_changed';
  message: string;
}

/**
 * The account's Kleinanzeigen profile, from the session's login. Served from the cache while it is
 * fresh; otherwise one fetch of `m-mein-profil.json` (plus the reputation summary, which may fail
 * without taking the card down). null when no usable session answers.
 */
export async function kaProfileSummary(workspace: string): Promise<KaProfileSummary | KaProfileAccountChanged | null> {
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
  if (await checkKaAccount(workspace, profile.userId) === 'account_changed') {
    return { status: 'account_changed', message: ACCOUNT_CHANGED_PROMPT };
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
    await writeCache(workspace, summary);
  } catch { /* a full disk must not lose the freshly fetched summary */ }
  try {
    await recordReputation(workspace, reputationValues({ ...summary }));
  } catch { /* the history is a side record; the card still gets the summary */ }
  return summary;
}
