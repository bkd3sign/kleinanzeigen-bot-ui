import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { seedDataset } from '@/lib/store/__tests__/seed';
import { emptyAiStats } from '@/lib/store/function-datasets';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { gateway, notify } = vi.hoisted(() => ({
  gateway: {
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    sendMessage: vi.fn(async () => ({ success: true })),
  },
  notify: vi.fn(),
}));

vi.mock('../gateway', () => gateway);
vi.mock('@/lib/push/send', () => ({ notify }));
vi.mock('@/lib/browser/cdp', () => ({ sleep: () => Promise.withResolvers<void>().promise }));
vi.mock('../prompts', async (orig) => ({
  ...(await orig<typeof import('../prompts')>()),
  buildSystemPrompt: () => 'system',
  buildChatMessages: () => [],
}));

import { startResponder, stopResponder, getResponderStatus, countPendingReviews } from '../responder';

let workspace: string;

const conversation = (id: string) => ({ id, boundness: 'INBOUND', role: 'Seller', adStatus: 'ACTIVE' });
// Received long ago: the auto branch has no send delay to wait out.
const detail = (id: string, text = 'Noch da?') => ({
  ...conversation(id), buyerName: 'Käufer B', adTitle: 'Gartenstühle',
  messages: [{ messageId: `${id}-m1`, boundness: 'INBOUND', type: 'MESSAGE', textShort: text, receivedDate: new Date(Date.now() - 10 * 60_000).toISOString() }],
});
const PROTECTION = 'protection:\n  auto_relogin: false\n  max_logins_per_day: 3\n  max_replies_per_hour: 10\n  max_replies_per_conversation: 10\n';
const rules = (body: string) => fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), body);
const serve = (...ids: string[]) => {
  gateway.listConversations.mockResolvedValue({ conversations: ids.map(conversation) });
  gateway.getConversation.mockImplementation(async (_ws: string, id: string) => detail(id, id === 'esc' ? 'Zahlung per PayPal?' : 'Noch da?'));
};
const pending = () => getResponderStatus(workspace).pendingReplies;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'responder-pending-'));
  fs.writeFileSync(path.join(workspace, 'config.yaml'), 'ai:\n  api_key: test\n');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Ja, ist noch da.' } }] }))));
  Object.values(gateway).forEach((fn) => fn.mockReset());
  gateway.sendMessage.mockResolvedValue({ success: true });
  notify.mockReset();
});

afterEach(() => {
  stopResponder(workspace);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fs.rmSync(workspace, { recursive: true, force: true });
});

const REVIEW_ACTION = [{ action: 'review', title: 'Entwurf ansehen', url: '/messages' }];

describe('addPendingReply pushes', () => {
  it('review draft notifies once per conversation', async () => {
    rules('mode: review\n');
    serve('c1');
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(pending()).toHaveLength(1));
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(workspace, {
      type: 'review_pending',
      title: 'KI-Antwort wartet auf Freigabe',
      body: '1 KI-Antwort auf eine Nachricht wartet auf deine Freigabe',
      url: '/messages',
      tag: 'review-pending',
      actions: REVIEW_ACTION,
    });
  });

  it('no repeat while entry stays pending (later polls skip the conversation)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    rules('mode: review\n');
    serve('c1');
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(pending()).toHaveLength(1));
    const polls = gateway.listConversations.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(gateway.listConversations.mock.calls.length).toBeGreaterThan(polls);
    expect(gateway.getConversation).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('escalation and send-failure also notify', async () => {
    rules(`mode: auto\nescalate_keywords: paypal\n${PROTECTION}`);
    serve('esc', 'c2');
    gateway.sendMessage.mockRejectedValue(new Error('kaputt'));
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(pending()).toHaveLength(2));
    expect(pending().map((p) => p.status).sort()).toEqual(['error', 'pending']);
    expect(notify).toHaveBeenCalledTimes(2);
    // Both entries count as "needs me": the second push says 2.
    expect(notify.mock.calls.map((c) => c[1].body)).toEqual(['1 KI-Antwort auf eine Nachricht wartet auf deine Freigabe', '2 KI-Antworten auf Nachrichten warten auf deine Freigabe']);
    expect(countPendingReviews(workspace)).toBe(2);
  });

  it('limit hold pushes once (bundled tag)', async () => {
    rules(`mode: auto\n${PROTECTION}`);
    const now = Date.now();
    seedDataset(workspace, 'ai-stats', { ...emptyAiStats(),
      aiSentMessages: Array.from({ length: 10 }, (_, i) => ({ conversationId: `other-${i}`, text: 'x', sentAt: now - i * 60_000, kind: 'ai' })),
    });
    serve('c1');
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(pending()).toHaveLength(1));
    expect(pending()[0]).toMatchObject({ status: 'pending', limitReason: 'hourly' });
    expect(gateway.sendMessage).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toMatchObject({ type: 'review_pending', tag: 'review-pending', body: '1 KI-Antwort auf eine Nachricht wartet auf deine Freigabe' });
  });

  it('burst of 10 limit holds → one notification with count 10 (same tag replaces the earlier ones on the device)', async () => {
    rules(`mode: auto\n${PROTECTION}`);
    const now = Date.now();
    seedDataset(workspace, 'ai-stats', { ...emptyAiStats(),
      aiSentMessages: Array.from({ length: 10 }, (_, i) => ({ conversationId: `other-${i}`, text: 'x', sentAt: now - i * 60_000, kind: 'ai' })),
    });
    const ids = Array.from({ length: 10 }, (_, i) => `c${i}`);
    serve(...ids);
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(pending()).toHaveLength(10));
    expect(new Set(notify.mock.calls.map((c) => c[1].tag))).toEqual(new Set(['review-pending']));
    expect(notify.mock.calls.at(-1)?.[1].body).toBe('10 KI-Antworten auf Nachrichten warten auf deine Freigabe');
  });

  it('a conversation approved or rejected leaves the count', async () => {
    rules('mode: review\n');
    serve('c1', 'c2');
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(pending()).toHaveLength(2));
    expect(countPendingReviews(workspace)).toBe(2);
    const { rejectPendingReply } = await import('../responder');
    rejectPendingReply(workspace, 'c1');
    expect(countPendingReviews(workspace)).toBe(1);
  });

  it('counts nothing for an unknown workspace', () => {
    expect(countPendingReviews('/nowhere')).toBe(0);
  });
});
