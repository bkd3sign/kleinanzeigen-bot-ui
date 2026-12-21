import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ profile: undefined as unknown }));
vi.mock('@/hooks/useMessages', () => ({ useKaProfile: () => ({ data: mocks.profile, isLoading: false }) }));

import { KaProfile } from '../KaProfile';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = () => act(async () => { root.render(<KaProfile />); });
const text = () => host.textContent ?? '';

describe('KaProfile rating block', () => {
  it('shows rating, stars and review count when the reputation service answers', async () => {
    mocks.profile = {
      totalAds: 1729, onlineAds: 49, memberSince: '20.02.2011', followers: 13, replySpeed: '1h',
      ratingBadge: 'TOP', averageRating: 4.9, ratingCount: 212,
      badges: [{ name: 'rating', level: 2 }], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('4,9');
    expect(text()).toContain('212 Bewertungen');
    expect(host.querySelector('[role="img"][aria-label*="von 5 Sternen"]')).not.toBeNull();
  });

  it('answers 0/0 with "Keine Bewertungen" and no stars, not zero stars', async () => {
    // The reputation service returns 0/0 for an account without reviews.
    mocks.profile = {
      totalAds: 1729, onlineAds: 49, memberSince: '20.02.2011', followers: 13, replySpeed: '1h',
      ratingBadge: 'TOP', averageRating: 0, ratingCount: 0,
      badges: [{ name: 'rating', level: 2 }], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('Keine Bewertungen');
    expect(text()).not.toContain('0,0');
    expect(host.querySelector('[role="img"][aria-label*="von 5 Sternen"]')).toBeNull();
  });

  it('shows the dash and no stars when the rating is missing entirely', async () => {
    mocks.profile = {
      totalAds: 1729, badges: [{ name: 'rating', level: 2 }], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(host.querySelector('[class*="ratingValue"]')?.textContent).toBe('–');
    expect(host.querySelector('[role="img"][aria-label*="von 5 Sternen"]')).toBeNull();
  });

  it('treats a rating without a review count as no rating', async () => {
    mocks.profile = {
      totalAds: 1729, averageRating: 4.5, badges: [{ name: 'rating', level: 2 }], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('Keine Bewertungen');
    expect(host.querySelector('[role="img"][aria-label*="von 5 Sternen"]')).toBeNull();
  });

  it('says "1 Bewertung" for a single review', async () => {
    mocks.profile = {
      totalAds: 1729, averageRating: 5, ratingCount: 1, badges: [], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('1 Bewertung');
    expect(text()).not.toContain('1 Bewertungen');
  });

  it('shows the sample instead of crashing when the profile route answers an empty object', async () => {
    // The route returns {} while Kleinanzeigen has delivered no summary yet; badges is then absent.
    mocks.profile = {};
    await render();
    expect(text()).toContain('Noch keine Konto-Daten');
    expect(text()).not.toContain('konnte nicht geladen werden');
  });

  it('clamps an out-of-range average into the 0-5 star bar', async () => {
    mocks.profile = {
      totalAds: 1729, averageRating: 7, ratingCount: 3, badges: [], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('5,0');

    mocks.profile = {
      totalAds: 1729, averageRating: -1, ratingCount: 3, badges: [], fetchedAt: new Date().toISOString(),
    };
    await render();
    expect(text()).toContain('0,0');
  });
});
