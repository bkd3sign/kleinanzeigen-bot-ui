import { describe, it, expect, vi, afterEach } from 'vitest';
import { aprRoom, getCurrentPrice, getAprError, getAprErrorTitle, projectReposts, formPriceDefault, missingRequiredPrice, getMinPriceJump } from '../pricing';
import { compareAds } from '@/components/ads/AdTable';
import type { AdListItem } from '@/types/ad';

// GIVE_AWAY ads are stored without a price (the bot rejects one); the form's price field still
// needs a number, or z.coerce.number turns the empty disabled input into NaN and blocks saving.
describe('formPriceDefault', () => {
  it('uses 0 for a GIVE_AWAY ad stored without price', () => {
    expect(formPriceDefault({ price_type: 'GIVE_AWAY' })).toBe(0);
  });

  it('keeps a stored price', () => {
    expect(formPriceDefault({ price_type: 'FIXED', price: 40 })).toBe(40);
  });

  it('leaves a missing price empty for other price types', () => {
    expect(formPriceDefault({ price_type: 'NEGOTIABLE' })).toBeUndefined();
  });
});

// The bot rejects such ads: "price is required when price_type is FIXED".
describe('missingRequiredPrice', () => {
  it('flags FIXED without price', () => {
    expect(missingRequiredPrice({ price_type: 'FIXED' })).toBe(true);
    expect(missingRequiredPrice({ price_type: 'FIXED', price: null })).toBe(true);
  });

  it('accepts FIXED with price and other types without', () => {
    expect(missingRequiredPrice({ price_type: 'FIXED', price: 0 })).toBe(false);
    expect(missingRequiredPrice({ price_type: 'GIVE_AWAY' })).toBe(false);
    expect(missingRequiredPrice({ price_type: 'NEGOTIABLE' })).toBe(false);
  });
});

describe('getCurrentPrice', () => {
  it('returns null when APR is not enabled', () => {
    expect(getCurrentPrice({ price: 100, price_reduction_count: 2 })).toBeNull();
    expect(getCurrentPrice({ price: 100, auto_price_reduction: { enabled: false }, price_reduction_count: 2 })).toBeNull();
  });

  it('returns null when no price is set', () => {
    expect(getCurrentPrice({
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 50 },
      price_reduction_count: 2,
    })).toBeNull();
  });

  it('returns null when reduction count is 0', () => {
    expect(getCurrentPrice({
      price: 100,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 50 },
      price_reduction_count: 0,
    })).toBeNull();
  });

  it('calculates PERCENTAGE reductions with rounding', () => {
    const ad = {
      price: 29,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE' as const, amount: 5, min_price: 15 },
      price_reduction_count: 3,
    };
    // 29 * 0.95 = 27.55 → 28, 28 * 0.95 = 26.6 → 27, 27 * 0.95 = 25.65 → 26
    expect(getCurrentPrice(ad)).toBe(26);
  });

  it('calculates FIXED reductions', () => {
    const ad = {
      price: 150,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 15, min_price: 90 },
      price_reduction_count: 3,
    };
    // 150 - 15 = 135, 135 - 15 = 120, 120 - 15 = 105
    expect(getCurrentPrice(ad)).toBe(105);
  });

  it('clamps to min_price', () => {
    const ad = {
      price: 100,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 30, min_price: 50 },
      price_reduction_count: 10,
    };
    // 100 → 70 → 50 (clamped), stops at min
    expect(getCurrentPrice(ad)).toBe(50);
  });

  it('handles min_price of 0', () => {
    const ad = {
      price: 10,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 3, min_price: 0 },
      price_reduction_count: 5,
    };
    // 10 → 7 → 4 → 1 → 0 (clamped)
    expect(getCurrentPrice(ad)).toBe(0);
  });

  it('returns null when strategy or amount is missing', () => {
    expect(getCurrentPrice({
      price: 100,
      auto_price_reduction: { enabled: true, strategy: null, amount: 10, min_price: 50 },
      price_reduction_count: 2,
    })).toBeNull();
    expect(getCurrentPrice({
      price: 100,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: null, min_price: 50 },
      price_reduction_count: 2,
    })).toBeNull();
  });
});

describe('getMinPriceJump', () => {
  // 50 EUR base, 1 EUR fixed steps: 10 visible reductions reach the floor at min 40,
  // the bot kept counting 5 more cycles while the price stayed there ("no_visible_change")
  const atFloor = {
    price: 50,
    auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 1, min_price: 40 },
    price_reduction_count: 15,
  };

  it('returns null without counted reductions', () => {
    expect(getMinPriceJump(
      { ...atFloor, price_reduction_count: 0 },
      35,
    )).toBeNull();
  });

  it('returns null when the new min equals the current one', () => {
    expect(getMinPriceJump(atFloor, 40)).toBeNull();
  });

  it('returns null while reductions are still visibly stepping (no blocked steps yet)', () => {
    // 50 - 5 steps = 45, min 40 not reached yet: replay is unaffected by the min
    expect(getMinPriceJump({ ...atFloor, price_reduction_count: 5 }, 35)).toBeNull();
  });

  it('detects the downward jump when lowering min below the floor', () => {
    // next publish replays 16 cycles against min 35: 50 - 16 = 34, clamped at 35
    expect(getMinPriceJump(atFloor, 35)).toEqual({ currentPrice: 40, nextPrice: 35, atFloor: true, blockedCycles: 5, count: 15 });
  });

  it('clamps the downward jump at the new min when more steps are blocked than room exists', () => {
    // next publish replays 16 cycles: would reach 34, the new min clamps it at 37
    expect(getMinPriceJump(atFloor, 37)).toEqual({ currentPrice: 40, nextPrice: 37, atFloor: true, blockedCycles: 5, count: 15 });
  });

  it('detects the upward jump when raising min above the effective price', () => {
    // new min 45 > effective 40: the replay clamps at 45, the price goes UP
    expect(getMinPriceJump(atFloor, 45)).toEqual({ currentPrice: 40, nextPrice: 45, atFloor: true, blockedCycles: 5, count: 15 });
  });

  it('returns null when the new min only allows a single step', () => {
    // min 39: next publish is one regular step 40 -> 39, the normal resume
    expect(getMinPriceJump(atFloor, 39)).toBeNull();
  });

  it('returns null for a single-step resume when the floor was just reached', () => {
    // 50 - 10 = 40 = floor hit on the LAST counted cycle, nothing blocked yet:
    // next publish is one regular step 40 -> 39, the normal resume
    expect(getMinPriceJump({ ...atFloor, price_reduction_count: 10 }, 35)).toBeNull();
  });

  it('reports no blocked cycles when the price is not at the stored floor', () => {
    // Off-floor upward jump: base 100, FIXED 5, min 50, 3 cycles -> effective 85, min 90 raised
    const offFloor = {
      price: 100,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 5, min_price: 50 },
      price_reduction_count: 3,
    };
    expect(getMinPriceJump(offFloor, 90)).toEqual({ currentPrice: 85, nextPrice: 90, atFloor: false, blockedCycles: 0, count: 3 });
  });

  it('counts blocked cycles for PERCENTAGE strategies that clamped at the floor', () => {
    // 40 EUR base, 10% steps, min 20: the replay clamps at cycle 7 (21 -> 19 -> 20);
    // 11 counted cycles -> 4 blocked. Next publish replays 12 cycles against min 10 -> 12,
    // far below one step (18) from the current price — a jump.
    const pct = {
      price: 40,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE' as const, amount: 10, min_price: 20 },
      price_reduction_count: 11,
    };
    expect(getMinPriceJump(pct, 10)).toEqual({ currentPrice: 20, nextPrice: 12, atFloor: true, blockedCycles: 4, count: 11 });
  });

  it('resumes step by step when a disabled APR is re-enabled with a surviving counter', () => {
    // The bulk edit merges enabled:true into a saved-disabled config; the count survived in
    // the YAML, so the replay resumes mid-way: base 100, FIXED 5, count 12 -> current 40,
    // next publish = one regular step to 35 — not a jump, no warning.
    const reEnabled = {
      price: 100,
      auto_price_reduction: { enabled: false, strategy: 'FIXED' as const, amount: 5, min_price: 80 },
      price_reduction_count: 12,
    };
    const merged = { ...reEnabled.auto_price_reduction, enabled: true as const, min_price: 20 };
    expect(getMinPriceJump({ ...reEnabled, auto_price_reduction: merged }, 20)).toBeNull();
  });
});

describe('aprRoom', () => {
  const apr = (min: number) => ({ enabled: true, strategy: 'FIXED' as const, amount: 10, min_price: min });

  it('is the distance from the current (reduced) price down to the minimum price', () => {
    expect(aprRoom({ price: 300, auto_price_reduction: apr(100), price_reduction_count: 0 })).toBe(200);
    // 300 → 290 → 280 after two reductions
    expect(aprRoom({ price: 300, auto_price_reduction: apr(100), price_reduction_count: 2 })).toBe(180);
  });

  it('is 0 at the minimum price and null without an active reduction or a price', () => {
    expect(aprRoom({ price: 120, auto_price_reduction: apr(100), price_reduction_count: 5 })).toBe(0);
    expect(aprRoom({ price: 300, auto_price_reduction: { enabled: false }, price_reduction_count: 0 })).toBeNull();
    expect(aprRoom({ auto_price_reduction: apr(100), price_reduction_count: 0 })).toBeNull();
  });

  it('sorts by room, not by the minimum price; ads without a reduction last', () => {
    const ads = [
      makeAd({ title: 'none', price: 900 }),
      makeAd({ title: 'high-floor', price: 505, auto_price_reduction: apr(500) }),
      makeAd({ title: 'wide', price: 300, auto_price_reduction: apr(100) }),
    ];
    const desc = [...ads].sort((a, b) => compareAds(b, a, 'apr_room')).map((a) => a.title);
    expect(desc).toEqual(['wide', 'high-floor', 'none']);
  });
});

// --- projectReposts ---

function makeAd(overrides: Partial<AdListItem> = {}): AdListItem {
  return {
    file: 'ad_test.yaml',
    title: 'Test',
    active: true,
    type: 'OFFER',
    images: 0,
    has_description: true,
    is_changed: false,
    is_orphaned: false,
    is_archived: false,
    repost_count: 0,
    price_reduction_count: 0,
    ...overrides,
  } as AdListItem;
}

describe('projectReposts', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('returns empty when APR is not enabled', () => {
    expect(projectReposts(makeAd({ price: 100 }))).toEqual([]);
    expect(projectReposts(makeAd({ price: 100, auto_price_reduction: { enabled: false } }))).toEqual([]);
  });

  it('returns empty when price is missing', () => {
    const ad = makeAd({ auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 5, min_price: 1 } });
    expect(projectReposts(ad)).toEqual([]);
  });

  it('projects future reposts for a new ad (no past reposts)', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    const ad = makeAd({
      price: 5,
      republication_interval: 7,
      created_on: '2026-04-06T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 0,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 1, min_price: 3 },
    });

    const result = projectReposts(ad);
    expect(result.every(r => !r.isPast)).toBe(true);
    // First repost: delayed (bot sees repost_count=0, no reduction on 1st publish)
    expect(result[0].repostNumber).toBe(1);
    expect(result[0].isDelayed).toBe(true);
    expect(result[0].price).toBe(5);
    expect(result[0].reducedBy).toBeNull();
    // Second repost: first actual reduction 5 → 4
    expect(result[1].repostNumber).toBe(2);
    expect(result[1].price).toBe(4);
    expect(result[1].reducedBy).toBe(1);
    // Third repost: 4 → 3 (min)
    expect(result[2].repostNumber).toBe(3);
    expect(result[2].price).toBe(3);
    expect(result[2].isFinal).toBe(true);
    expect(result).toHaveLength(3);
  });

  it('includes past reposts with correct prices', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    // With delay_reposts=0: repost #1 is implicit delay, reductions start at #2.
    // repost_count=3, price_reduction_count=2 → reductions at reposts #2 and #3.
    const ad = makeAd({
      price: 10,
      republication_interval: 7,
      created_on: '2026-03-16T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 3,
      price_reduction_count: 2,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 2, min_price: 4 },
    });

    const result = projectReposts(ad);
    // Past repost #1: delayed (1st publish, bot sees repost_count=0)
    expect(result[0].isPast).toBe(true);
    expect(result[0].repostNumber).toBe(1);
    expect(result[0].isDelayed).toBe(true);
    expect(result[0].price).toBe(10);
    expect(result[0].reducedBy).toBeNull();
    // Past repost #2: first reduction 10 → 8
    expect(result[1].isPast).toBe(true);
    expect(result[1].repostNumber).toBe(2);
    expect(result[1].price).toBe(8);
    expect(result[1].reducedBy).toBe(2);
    // Past repost #3: second reduction 8 → 6
    expect(result[2].isPast).toBe(true);
    expect(result[2].repostNumber).toBe(3);
    expect(result[2].price).toBe(6);
    expect(result[2].reducedBy).toBe(2);
    // Future repost #4: 6 → 4 (minimum)
    expect(result[3].isPast).toBe(false);
    expect(result[3].repostNumber).toBe(4);
    expect(result[3].price).toBe(4);
    expect(result[3].isFinal).toBe(true);
  });

  it('respects delay_reposts correctly', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    // With delay_reposts=2: bot delays reposts 1-3 (implicit +1), first reduction at #4.
    // repost_count=4, price_reduction_count=1 → one reduction happened at repost #4.
    const ad = makeAd({
      price: 100,
      republication_interval: 7,
      created_on: '2026-03-09T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 4,
      price_reduction_count: 1,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 10, min_price: 50, delay_reposts: 2 },
    });

    const result = projectReposts(ad);
    // Past #1: delayed (1 <= 2+1=3)
    expect(result[0].isDelayed).toBe(true);
    expect(result[0].reducedBy).toBeNull();
    expect(result[0].price).toBe(100);
    // Past #2: delayed (2 <= 3)
    expect(result[1].isDelayed).toBe(true);
    expect(result[1].reducedBy).toBeNull();
    // Past #3: delayed (3 <= 3)
    expect(result[2].isDelayed).toBe(true);
    expect(result[2].reducedBy).toBeNull();
    expect(result[2].price).toBe(100);
    // Past #4: not delayed (4 > 3), reduction 100 → 90
    expect(result[3].isDelayed).toBe(false);
    expect(result[3].price).toBe(90);
    expect(result[3].reducedBy).toBe(10);
  });

  it('respects delay_days correctly (uses days since previous publish, not creation)', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    // delay_days=5, interval=7: elapsed between reposts = 7 >= 5 → delay satisfied after implicit +1
    const ad = makeAd({
      price: 50,
      republication_interval: 7,
      created_on: '2026-03-30T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 1,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 5, min_price: 30, delay_days: 5 },
    });

    const result = projectReposts(ad);
    // Past #1: delayed by implicit +1 repost delay
    expect(result[0].isPast).toBe(true);
    expect(result[0].isDelayed).toBe(true);
    expect(result[0].price).toBe(50);
    // Future #2: not delayed (7 days since prev >= 5 delay_days, repost 2 > 1)
    expect(result[1].isPast).toBe(false);
    expect(result[1].isDelayed).toBe(false);
    expect(result[1].price).toBe(45);
    expect(result[1].reducedBy).toBe(5);
  });

  it('delay_days > interval means delay is never satisfied', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    // delay_days=14, interval=7: actual elapsed between reposts = 7 (interval) < 14 → never satisfied
    const ad = makeAd({
      price: 50,
      republication_interval: 7,
      created_on: '2026-03-30T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 1,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 5, min_price: 30, delay_days: 14 },
    });

    const result = projectReposts(ad);
    // ALL future steps should be delayed because 8 < 14
    const futureSteps = result.filter(r => !r.isPast);
    expect(futureSteps.every(r => r.isDelayed)).toBe(true);
    expect(futureSteps.every(r => r.price === 50)).toBe(true);
  });

  it('future dates are anchored to getNextRepubDate (updated_on + interval)', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    const ad = makeAd({
      price: 20,
      republication_interval: 7,
      created_on: '2026-03-15T00:00:00Z',
      updated_on: '2026-04-07T00:00:00Z',
      repost_count: 1,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 1, min_price: 10 },
    });

    const result = projectReposts(ad);
    const futureSteps = result.filter(r => !r.isPast);
    // Bot: ad_age.days >= 7 → earliest at day 7 → Apr 7 + 7 = Apr 14
    expect(futureSteps[0].date.toISOString().slice(0, 10)).toBe('2026-04-14');
    // Second future: Apr 14 + 7 = Apr 21
    expect(futureSteps[1].date.toISOString().slice(0, 10)).toBe('2026-04-21');
  });

  it('stops projecting when min_price is already reached', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    const ad = makeAd({
      price: 10,
      republication_interval: 7,
      created_on: '2026-03-16T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 3,
      price_reduction_count: 3,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 5, min_price: 5 },
    });

    const result = projectReposts(ad);
    // Past: 10 → 5 (reached min after 1 reduction), rest are at min
    const futureSteps = result.filter(r => !r.isPast);
    // Should return no future steps since already at minimum
    expect(futureSteps).toHaveLength(0);
  });

  it('respects actual price_reduction_count=0 for past reposts (no guessing)', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    // Selfie stick case: 1 repost happened but 0 reductions applied
    const ad = makeAd({
      price: 5,
      republication_interval: 7,
      created_on: '2026-03-15T00:00:00Z',
      updated_on: '2026-04-07T00:00:00Z',
      repost_count: 1,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 1, min_price: 3 },
    });

    const result = projectReposts(ad);
    // Past #1: price stays at 5 because price_reduction_count=0
    expect(result[0].isPast).toBe(true);
    expect(result[0].isMissed).toBe(false);
    expect(result[0].price).toBe(5);
    expect(result[0].reducedBy).toBeNull();
    // Missed intervals between past and future (Mar 29, Apr 5)
    const missed = result.filter(r => r.isMissed);
    expect(missed.length).toBeGreaterThan(0);
    missed.forEach(m => {
      expect(m.isPast).toBe(true);
      expect(m.price).toBe(5);
    });
    // Future steps: first actual reduction 5 → 4
    const future = result.filter(r => !r.isPast);
    expect(future[0].price).toBe(4);
    expect(future[0].reducedBy).toBe(1);
    // Last future: 3 (minimum)
    expect(future[future.length - 1].price).toBe(3);
    expect(future[future.length - 1].isFinal).toBe(true);
  });

  it('handles PERCENTAGE strategy correctly', () => {
    vi.useFakeTimers({ now: new Date('2026-04-13T00:00:00Z') });
    const ad = makeAd({
      price: 150,
      republication_interval: 7,
      created_on: '2026-04-06T00:00:00Z',
      updated_on: '2026-04-06T00:00:00Z',
      repost_count: 0,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 90 },
    });

    const result = projectReposts(ad);
    // Repost #1: delayed (1st publish, no reduction)
    expect(result[0].price).toBe(150);
    expect(result[0].isDelayed).toBe(true);
    expect(result[0].reducedBy).toBeNull();
    // Repost #2: 150 * 0.9 = 135
    expect(result[1].price).toBe(135);
    expect(result[1].reducedBy).toBe(15);
    // Repost #3: 135 * 0.9 = 121.5 → 122
    expect(result[2].price).toBe(122);
    // Repost #4: 122 * 0.9 = 109.8 → 110
    expect(result[3].price).toBe(110);
    // Repost #5: 110 * 0.9 = 99
    expect(result[4].price).toBe(99);
    // Repost #6: 99 * 0.9 = 89.1 → 89 < 90 → clamped to 90
    expect(result[5].price).toBe(90);
    expect(result[5].isFinal).toBe(true);
    expect(result).toHaveLength(6);
  });
});

// --- getAprError ---

describe('getAprError', () => {
  it('returns null when APR is disabled', () => {
    expect(getAprError(39, { enabled: false, strategy: 'PERCENTAGE', amount: 1 })).toBeNull();
  });

  it('returns null when strategy or amount is missing', () => {
    expect(getAprError(39, { enabled: true, strategy: null, amount: 1 })).toBeNull();
    expect(getAprError(39, { enabled: true, strategy: 'PERCENTAGE', amount: null })).toBeNull();
  });

  it('returns null when price is 0 or negative', () => {
    expect(getAprError(0, { enabled: true, strategy: 'PERCENTAGE', amount: 5 })).toBeNull();
    expect(getAprError(-10, { enabled: true, strategy: 'PERCENTAGE', amount: 5 })).toBeNull();
  });

  it('detects ineffective: 1% of 39 € rounds back to 39 €', () => {
    // 39 * 0.99 = 38.61 → round = 39 — no change
    const err = getAprError(39, { enabled: true, strategy: 'PERCENTAGE', amount: 1, min_price: 20 });
    expect(err?.type).toBe('ineffective');
    expect(err?.stuckAt).toBe(39);
  });

  it('detects ineffective: price already at stuck threshold (16 €, 3%)', () => {
    // 16 * 0.97 = 15.52 → round = 16 — no change
    const err = getAprError(16, { enabled: true, strategy: 'PERCENTAGE', amount: 3, min_price: 10 });
    expect(err?.type).toBe('ineffective');
  });

  it('detects stuck: price will eventually get stuck above min_price', () => {
    // 30 € reduces fine until 17 € → 16 (stuck, since 16 * 0.97 = 15.52 → 16)
    // min_price = 10 € is never reached
    const err = getAprError(30, { enabled: true, strategy: 'PERCENTAGE', amount: 3, min_price: 10 });
    expect(err?.type).toBe('stuck');
    expect(err?.stuckAt).toBe(16); // floor(50/3)
  });

  it('returns null when reduction works all the way to min_price', () => {
    // 3% reduction, min_price = 17 € — price never reaches the stuck threshold (16)
    expect(getAprError(30, { enabled: true, strategy: 'PERCENTAGE', amount: 3, min_price: 17 })).toBeNull();
  });

  it('returns null for a healthy PERCENTAGE config', () => {
    // 10% of 100 € = 10 € — clearly effective
    expect(getAprError(100, { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 50 })).toBeNull();
  });

  it('detects ineffective FIXED: amount rounds to 0 change', () => {
    // 50 - 0.3 = 49.7 → round = 50 — no change
    const err = getAprError(50, { enabled: true, strategy: 'FIXED', amount: 0.3 });
    expect(err?.type).toBe('ineffective');
  });

  it('returns null for a healthy FIXED config', () => {
    expect(getAprError(100, { enabled: true, strategy: 'FIXED', amount: 5, min_price: 50 })).toBeNull();
  });

  it('detects below_min: min_price is higher than the current price', () => {
    const err = getAprError(14, { enabled: true, strategy: 'PERCENTAGE', amount: 5, min_price: 15 });
    expect(err?.type).toBe('below_min');
    expect(err?.stuckAt).toBe(15);
  });

  it('detects below_min even without strategy/amount set', () => {
    const err = getAprError(34, { enabled: true, strategy: null, amount: null, min_price: 39 });
    expect(err?.type).toBe('below_min');
  });

  it('does not flag below_min when min_price equals the price', () => {
    expect(getAprError(15, { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 15 })).toBeNull();
  });
});

describe('getAprErrorTitle', () => {
  it('produces a distinct message per error type', () => {
    expect(getAprErrorTitle({ type: 'below_min', stuckAt: 15 }, 15)).toContain('liegt über dem aktuellen Preis');
    expect(getAprErrorTitle({ type: 'ineffective', stuckAt: 39 }, 20)).toContain('wirkungslos');
    expect(getAprErrorTitle({ type: 'stuck', stuckAt: 16 }, 10)).toContain('steckt fest');
  });
});
