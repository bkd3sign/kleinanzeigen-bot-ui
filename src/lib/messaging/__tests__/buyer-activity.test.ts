import { afterEach, describe, expect, it, vi } from 'vitest';

const { listConversations } = vi.hoisted(() => ({ listConversations: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ listConversations }));

import { ACTIVITY_PAGE_CAP, buyerActivity } from '../buyer-activity';
import type { Conversation } from '@/types/message';

afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

const conversation = (over: Partial<Conversation>): Conversation => ({
  id: 'c1',
  role: 'Seller',
  buyerName: 'B',
  sellerName: 'S',
  buyerInitials: 'B',
  sellerInitials: 'S',
  userIdBuyer: 1,
  userIdSeller: 2,
  adId: '1',
  adTitle: null,
  adStatus: 'ACTIVE',
  adImage: null,
  adPriceType: 'NEGOTIABLE',
  adL1CategoryId: '',
  adL2CategoryId: '',
  adType: 'OFFER',
  adDetailsAvailable: false,
  unread: false,
  unreadMessagesCount: 0,
  textShortTrimmed: '',
  boundness: 'INBOUND',
  receivedDate: '2026-12-13T10:00:00.000Z',
  ratingPossible: false,
  userActionRequired: false,
  flaggingEnabled: false,
  ...over,
});

describe('buyerActivity', () => {
  it('collects the raw last-buyer times of the user\'s own sales conversations', async () => {
    const inbound = '2026-12-13T10:00:00.000Z';
    listConversations.mockResolvedValueOnce({
      conversations: [
        conversation({ id: 'in', boundness: 'INBOUND', receivedDate: inbound }),
        conversation({ id: 'out', boundness: 'OUTBOUND', receivedDate: '2026-12-13T11:00:00.000Z' }),
        conversation({ id: 'as-buyer', boundness: 'INBOUND', role: 'Buyer', receivedDate: '2026-12-13T12:00:00.000Z' }),
      ],
      _meta: { numFound: 3, pageNum: 0, pageSize: 25 },
    });
    const activity = await buyerActivity('ws-a');
    expect(activity.state).toBe('ok');
    expect(activity.receivedDates).toEqual([inbound]);
    expect(activity.total).toBe(1);
    expect(activity.capped).toBe(false);
    expect(listConversations).toHaveBeenCalledExactlyOnceWith('ws-a', 0, 25);
  });

  it('stops after the page cap and reports it', async () => {
    listConversations.mockImplementation((_ws: string, page: number) => Promise.resolve({
      conversations: [conversation({ id: `in-${page}`, boundness: 'INBOUND' })],
      _meta: { numFound: 250, pageNum: page, pageSize: 25 },
    }));
    const activity = await buyerActivity('ws-b');
    expect(listConversations).toHaveBeenCalledTimes(ACTIVITY_PAGE_CAP);
    expect(activity.capped).toBe(true);
    expect(activity.total).toBe(ACTIVITY_PAGE_CAP);
  });

  it('serves the same run to parallel callers', async () => {
    let resolveFirst: (v: unknown) => void = () => {};
    listConversations.mockImplementation((_ws: string, page: number) => {
      if (page === 0) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve({ conversations: [], _meta: { numFound: 1, pageNum: page, pageSize: 25 } });
    });
    const first = buyerActivity('ws-c');
    const second = buyerActivity('ws-c');
    resolveFirst({ conversations: [conversation({ id: 'in-0', boundness: 'INBOUND' })], _meta: { numFound: 1, pageNum: 0, pageSize: 25 } });
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
  });

  it('keeps the last answer with its state when the session does not answer', async () => {
    listConversations.mockResolvedValueOnce({
      conversations: [conversation({ id: 'in', boundness: 'INBOUND' })],
      _meta: { numFound: 1, pageNum: 0, pageSize: 25 },
    });
    await buyerActivity('ws-d');
    listConversations.mockRejectedValue(new Error('session busy'));
    const fallback = await buyerActivity('ws-d');
    expect(fallback.state).toBe('ok'); // the stored answer still stands
    expect(fallback.total).toBe(1);
  });

  it('reports unavailable when nothing was ever collected', async () => {
    listConversations.mockRejectedValue(new Error('session busy'));
    const activity = await buyerActivity('ws-empty');
    expect(activity.state).toBe('unavailable');
    expect(activity.receivedDates).toEqual([]);
  });
});
