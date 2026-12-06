import type { AdListItem, AutoPriceReduction } from '@/types/ad';
import { getNextRepubDate } from './status';

interface PriceFields {
  price?: number | null;
  price_type?: string | null;
}

/** Form default for the price field: GIVE_AWAY ads are stored without price, the form still needs a number. */
export function formPriceDefault(ad: PriceFields): number | undefined {
  if (ad.price != null) return ad.price;
  return ad.price_type === 'GIVE_AWAY' ? 0 : undefined;
}

/** True when the bot would reject the ad: "price is required when price_type is FIXED". */
export function missingRequiredPrice(ad: PriceFields): boolean {
  return ad.price_type === 'FIXED' && ad.price == null;
}

export type AprErrorType = 'ineffective' | 'stuck' | 'below_min';

export interface AprError {
  type: AprErrorType;
  /** The lowest price the APR can actually reach (due to rounding), or the floor for 'below_min'. */
  stuckAt: number;
}

/**
 * Detects whether an APR config is invalid or has a rounding error: 'below_min' (min_price above the current price; the
 * bot rejects it and aborts the run), 'ineffective' (the first reduction step rounds back to the original price),
 * 'stuck' (the reduction rounds to zero change before reaching min_price).
 */
export function getAprError(price: number, apr: AutoPriceReduction): AprError | null {
  if (!apr.enabled || price <= 0) return null;

  const minPrice = apr.min_price ?? 0;

  // Invalid state: the floor is above the current price → the bot rejects the ad.
  if (minPrice > price) return { type: 'below_min', stuckAt: minPrice };

  if (!apr.strategy || !apr.amount) return null;

  const { strategy, amount } = apr;
  const roundedPrice = Math.round(price);

  if (strategy === 'PERCENTAGE') {
    // A price P is "stuck" when P * amount/100 < 0.5 (rounds to 0 change).
    // The largest such integer is floor(50 / amount).
    const stuckAt = Math.floor(50 / amount);
    if (roundedPrice <= stuckAt) return { type: 'ineffective', stuckAt: roundedPrice };
    if (stuckAt > minPrice) return { type: 'stuck', stuckAt };
    return null;
  }

  // FIXED strategy: ineffective when amount rounds to 0 change from original price
  if (Math.round(roundedPrice - amount) >= roundedPrice) {
    return { type: 'ineffective', stuckAt: roundedPrice };
  }
  return null;
}

/** German tooltip text describing an APR error, shared by AdCard and AdTable. */
export function getAprErrorTitle(err: AprError, minPrice: number | null | undefined): string {
  switch (err.type) {
    case 'below_min':
      return `Mindestpreis ${minPrice ?? '?'} € liegt über dem aktuellen Preis — der Bot lehnt die Anzeige ab (min_price darf den Preis nicht überschreiten)`;
    case 'ineffective':
      return `Preisreduktion wirkungslos — die Reduktion ergibt nach Rundung auf ganze Euro keine Preisänderung`;
    case 'stuck':
      return `Preis steckt fest — ab ~${err.stuckAt} € rundet die Reduktion auf 0, der Mindestpreis ${minPrice ?? '?'} € wird nie erreicht`;
  }
}

const DAY_MS = 86400000;

interface PricedAd {
  price?: number;
  auto_price_reduction?: AutoPriceReduction;
  price_reduction_count: number;
}

/**
 * Calculate the current reduced price after N reductions.
 * Returns null if no reduction is active or no price is set.
 * Uses ROUND_HALF_UP (kaufmännisch) per bot convention.
 */
export function getCurrentPrice(ad: PricedAd): number | null {
  const apr = ad.auto_price_reduction;
  if (!apr?.enabled || !apr.strategy || !apr.amount || ad.price == null) return null;
  if (!ad.price_reduction_count || ad.price_reduction_count <= 0) return null;

  const minPrice = apr.min_price ?? 0;
  let price = ad.price;

  for (let i = 0; i < ad.price_reduction_count; i++) {
    if (apr.strategy === 'PERCENTAGE') {
      price = price * (1 - apr.amount / 100);
    } else {
      price = price - apr.amount;
    }
    price = Math.round(price);
    if (price <= minPrice) {
      price = minPrice;
      break;
    }
  }

  return price;
}

/** How far the current price can still drop before the minimum price; null without an active reduction or a price. */
export function aprRoom(ad: PricedAd): number | null {
  const apr = ad.auto_price_reduction;
  if (!apr?.enabled) return null;
  const current = getCurrentPrice(ad) ?? ad.price;
  if (current == null) return null;
  return Math.max(0, current - (apr.min_price ?? 0));
}

export interface MinPriceJump {
  /** Effective price with the CURRENT min_price (what the ad shows now). */
  currentPrice: number;
  /** Effective price the bot will set on the next repost with the NEW min_price. */
  nextPrice: number;
  /** True when the current price sits at the STORED min (only then can cycles be blocked). */
  atFloor: boolean;
  /** Counted cycles that produced no visible change because the old min clamped them. */
  blockedCycles: number;
  /** The stored price_reduction_count. */
  count: number;
}

/**
 * Detect a price jump caused by changing min_price: the bot keeps counting price_reduction_count
 * even while the price sits at min_price ("no_visible_change"), and every publish sets the price
 * to calculate_auto_price(base, count+1 steps, min) with the CURRENT min as floor. So a changed
 * min_price can let the price jump (down past blocked steps, or up when the new min lies above the
 * effective price) instead of reducing step by step. A single-step resume (the jump equals one
 * regular reduction from the current price) is normal behavior and returns null.
 */
export function getMinPriceJump(ad: PricedAd, newMinPrice: number): MinPriceJump | null {
  const apr = ad.auto_price_reduction;
  if (!apr?.enabled || !apr.strategy || !apr.amount || ad.price == null) return null;
  if (ad.price_reduction_count == null || ad.price_reduction_count <= 0) return null;

  const currentPrice = getCurrentPrice(ad);
  if (currentPrice == null) return null;
  if (newMinPrice === (apr.min_price ?? 0) || newMinPrice === currentPrice) return null;

  // The next publish applies count+1 cycles against the new min (restore + one step).
  const withNewMin = {
    ...ad,
    price_reduction_count: ad.price_reduction_count + 1,
    auto_price_reduction: { ...apr, min_price: newMinPrice },
  };
  const nextPrice = getCurrentPrice(withNewMin);
  if (nextPrice == null || nextPrice === currentPrice) return null;

  // A downward move that equals one regular step from the current price is the normal
  // resume (no blocked cycles involved), not a jump.
  const oneStep = apr.strategy === 'PERCENTAGE'
    ? Math.round(currentPrice * (1 - apr.amount / 100))
    : currentPrice - apr.amount;
  if (nextPrice < currentPrice && nextPrice >= oneStep) return null;

  // Cycles counted without a visible change: the old min clamped them (or rounding stuck them).
  const storedMin = apr.min_price ?? 0;
  const atFloor = currentPrice === storedMin;
  let cyclesToFloor = 0;
  if (atFloor) {
    let p = ad.price;
    while (p > storedMin && cyclesToFloor < ad.price_reduction_count) {
      p = apr.strategy === 'PERCENTAGE' ? Math.round(p * (1 - apr.amount / 100)) : p - apr.amount;
      cyclesToFloor++;
    }
  }
  const blockedCycles = atFloor ? Math.max(0, ad.price_reduction_count - cyclesToFloor) : 0;

  return { currentPrice, nextPrice, atFloor, blockedCycles, count: ad.price_reduction_count };
}

// --- Shared repost projection ---

export type DelayReason = 'first_publish' | 'repost_delay' | 'day_delay' | null;

export interface RepostProjection {
  date: Date;
  repostNumber: number;
  price: number;
  reducedBy: number | null;
  isPast: boolean;
  isMissed: boolean;
  isDelayed: boolean;
  delayReason: DelayReason;
  /** repost_count value the bot sees BEFORE this publish */
  botRepostCount: number;
  isFinal: boolean;
}

/** Apply one reduction step and return the new price (rounded). */
function applyReduction(price: number, strategy: string, amount: number, minPrice: number): number {
  let next: number;
  if (strategy === 'PERCENTAGE') {
    next = price - (price * amount / 100);
  } else {
    next = price - amount;
  }
  next = Math.round(next);
  if (next < minPrice) next = minPrice;
  return next;
}

/**
 * Check whether a repost is still in the delay phase. The bot increments repost_count after publish, so the first publish
 * (repost_count=0) never reduces; it delays while `total_reposts <= delay_reposts`. In the GUI absoluteRepost is
 * 1-indexed, so the equivalent is `absoluteRepost <= delayReposts + 1`.
 */
function getDelayReason(
  absoluteRepost: number,
  repostDate: Date,
  delayReposts: number,
  delayDays: number,
  previousPublishDate: Date,
): DelayReason {
  // Bot: total_reposts (=absoluteRepost-1) <= delay_reposts → absoluteRepost <= delay_reposts + 1
  // The first repost is always implicitly delayed (bot sees repost_count=0)
  if (absoluteRepost === 1 && delayReposts === 0) return 'first_publish';
  if (absoluteRepost <= delayReposts + 1) return 'repost_delay';
  // Bot: elapsed_days = (now - updated_on).days, checks elapsed_days >= delay_days.
  // updated_on = timestamp of the PREVIOUS publish, not creation.
  if (delayDays > 0) {
    // Bot uses Python's timedelta.days which truncates (floor), not round
    const daysSincePrevious = Math.floor((repostDate.getTime() - previousPublishDate.getTime()) / DAY_MS);
    if (daysSincePrevious < delayDays) return 'day_delay';
  }
  return null;
}

/**
 * Project all reposts (past + future) with consistent dates: past ones estimated from created_on + n * interval,
 * future ones anchored to getNextRepubDate() (= updated_on + interval) + n * interval. Used by timeline preview,
 * dashboard calendar and price chart.
 */
export function projectReposts(ad: AdListItem, maxFutureSteps = 500): RepostProjection[] {
  const apr = ad.auto_price_reduction;
  if (!apr?.enabled || !apr.strategy || !apr.amount || ad.price == null) return [];

  const interval = Math.max(ad.republication_interval ?? 7, 1);
  const minPrice = apr.min_price ?? 0;
  const delayReposts = apr.delay_reposts ?? 0;
  const delayDays = apr.delay_days ?? 0;
  const repostCount = ad.repost_count ?? 0;

  const createdOn = ad.created_on ? new Date(ad.created_on) : null;
  const validCreatedOn = createdOn && !isNaN(createdOn.getTime()) ? createdOn : null;

  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const results: RepostProjection[] = [];

  // Anchor for future dates: getNextRepubDate uses updated_on + interval
  const nextRepubDate = getNextRepubDate(ad);

  // --- Past reposts (estimated from created_on) ---
  // Use actual price_reduction_count to determine how many reductions really happened.
  // The bot tracks this — we must not guess more reductions than actually occurred.
  const actualReductionCount = ad.price_reduction_count ?? 0;
  let price = Math.round(ad.price);
  let pastReductionsApplied = 0;

  // Track the previous publish date for delay_days calculation (bot uses updated_on)
  let prevPublishDate = validCreatedOn ?? now;

  for (let r = 1; r <= repostCount; r++) {
    const date = validCreatedOn
      ? new Date(validCreatedOn.getTime() + r * interval * DAY_MS)
      : new Date(now.getTime() - (repostCount - r + 1) * interval * DAY_MS);

    const delayReason = getDelayReason(r, date, delayReposts, delayDays, prevPublishDate);

    let reducedBy: number | null = null;
    if (!delayReason && pastReductionsApplied < actualReductionCount) {
      const newPrice = applyReduction(price, apr.strategy!, apr.amount!, minPrice);
      if (newPrice < price) {
        reducedBy = price - newPrice;
        price = newPrice;
        pastReductionsApplied++;
      }
    }

    results.push({
      date,
      repostNumber: r,
      price,
      reducedBy,
      isPast: true,
      isMissed: false,
      isDelayed: !!delayReason,
      delayReason,
      botRepostCount: r - 1,
      isFinal: price <= minPrice,
    });

    // Bot sets updated_on after each publish → next check uses this date
    prevPublishDate = date;
  }

  // --- Missed intervals (expected reposts that never happened) ---
  // Calculate expected repost dates from creation at interval spacing until today
  if (validCreatedOn) {
    const startOffset = repostCount > 0 ? (repostCount + 1) : 1;
    let missedDate = new Date(validCreatedOn.getTime() + startOffset * interval * DAY_MS);
    while (missedDate.getTime() < now.getTime()) {
      results.push({
        date: missedDate,
        repostNumber: -1,
        price,
        reducedBy: null,
        isPast: true,
        isMissed: true,
        delayReason: null,
        botRepostCount: -1,
        isDelayed: false,
        isFinal: false,
      });
      missedDate = new Date(missedDate.getTime() + interval * DAY_MS);
    }
  }

  // --- Future reposts (anchored to nextRepubDate, fast-forwarded to today if overdue) ---
  if (!nextRepubDate) return results;
  if (price <= minPrice && repostCount > 0) return results;

  // Reset prevPublishDate to the actual updated_on (not the estimated past repost date).
  // getNextRepubDate uses updated_on + interval, so the "previous publish" is updated_on.
  const updatedOn = ad.updated_on ? new Date(ad.updated_on) : null;
  const validUpdatedOn = updatedOn && !isNaN(updatedOn.getTime()) ? updatedOn : null;
  if (validUpdatedOn) {
    prevPublishDate = validUpdatedOn;
  }

  // Fast-forward nextRepubDate to the first date >= today.
  // The bot publishes when ad_age.days >= interval, so spacing is interval.
  let futureAnchor = nextRepubDate;
  const actualIntervalMs = interval * DAY_MS;
  while (futureAnchor.getTime() < now.getTime()) {
    futureAnchor = new Date(futureAnchor.getTime() + actualIntervalMs);
  }

  for (let i = 0; i < maxFutureSteps; i++) {
    const r = repostCount + 1 + i;
    const date = new Date(futureAnchor.getTime() + i * actualIntervalMs);

    const delayReason = getDelayReason(r, date, delayReposts, delayDays, prevPublishDate);

    let reducedBy: number | null = null;
    if (!delayReason) {
      const newPrice = applyReduction(price, apr.strategy!, apr.amount!, minPrice);
      if (newPrice < price) {
        reducedBy = price - newPrice;
        price = newPrice;
      }
      // When newPrice >= price (rounding causes no change), bot still increments
      // price_reduction_count (reason: "no_visible_change") and keeps republishing.
      // UI truncates these stuck steps for display — see PricePreview.
    }

    // Bot sets updated_on after each publish
    prevPublishDate = date;

    const isFinal = price <= minPrice;
    results.push({
      date,
      repostNumber: r,
      price,
      reducedBy,
      isPast: false,
      delayReason,
      botRepostCount: r - 1,
      isMissed: false,
      isDelayed: !!delayReason,
      isFinal,
    });

    if (isFinal) break;
  }

  return results;
}
