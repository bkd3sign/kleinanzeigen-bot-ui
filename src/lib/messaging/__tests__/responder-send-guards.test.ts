import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { seedDataset } from '@/lib/store/__tests__/seed';
import { emptyAiStats } from '@/lib/store/function-datasets';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { gateway, sleepGate } = vi.hoisted(() => ({
  gateway: {
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    sendMessage: vi.fn(async () => ({ success: true })),
  },
  // Every sleep() call parks here until the test releases it.
  sleepGate: { waiting: [] as Array<() => void>, calls: 0 },
}));

vi.mock('../gateway', () => gateway);
vi.mock('@/lib/push/send', () => ({ notify: vi.fn() }));
vi.mock('@/lib/browser/cdp', () => ({
  sleep: () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    sleepGate.calls++;
    sleepGate.waiting.push(resolve);
    return promise;
  },
}));
vi.mock('../prompts', async (orig) => ({
  ...(await orig<typeof import('../prompts')>()),
  buildSystemPrompt: () => 'system',
  buildChatMessages: () => [],
}));

import { startResponder, stopResponder, getResponderStatus, approvePendingReply } from '../responder';

let workspace: string;

const conversation = (id: string) => ({ id, boundness: 'INBOUND', role: 'Seller', adStatus: 'ACTIVE' });
// Received "now", so the auto branch has to wait out its 30–120 s send delay.
const detail = (id: string) => ({
  ...conversation(id), buyerName: 'Käufer B', adTitle: 'Gartenstühle',
  messages: [{ messageId: `${id}-m1`, boundness: 'INBOUND', type: 'MESSAGE', textShort: 'Noch da?', receivedDate: new Date().toISOString() }],
});
const PROTECTION = 'protection:\n  auto_relogin: false\n  max_logins_per_day: 3\n  max_replies_per_hour: 10\n  max_replies_per_conversation: 10\n';

const releaseSleeps = async (): Promise<void> => {
  sleepGate.waiting.splice(0).forEach((resolve) => resolve());
  // The responder continues through mocked, microtask-only awaits; drain them.
  for (let i = 0; i < 100; i++) await Promise.resolve();
};

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'responder-guards-'));
  fs.writeFileSync(path.join(workspace, 'config.yaml'), 'ai:\n  api_key: test\n');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Ja, ist noch da.' } }] }))));
  Object.values(gateway).forEach((fn) => fn.mockReset());
  gateway.sendMessage.mockResolvedValue({ success: true });
  gateway.listConversations.mockResolvedValue({ conversations: [conversation('c1')] });
  gateway.getConversation.mockResolvedValue(detail('c1'));
  sleepGate.waiting = [];
  sleepGate.calls = 0;
});

afterEach(() => {
  stopResponder(workspace);
  vi.unstubAllGlobals();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('responder after the pre-send sleep', () => {
  it('does not send an automatic reply when the responder was stopped meanwhile', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\n${PROTECTION}`);
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(sleepGate.calls).toBe(1));
    stopResponder(workspace);
    await releaseSleeps();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });

  it('does not send an automatic reply when the mode was switched to review meanwhile', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\n${PROTECTION}`);
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(sleepGate.calls).toBe(1));
    startResponder(workspace, 'review');
    await releaseSleeps();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
    // The message was handed back, so the review state turns it into a suggestion instead of losing it.
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toEqual([
      expect.objectContaining({ conversationId: 'c1', status: 'pending' }),
    ]));
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });

  it('re-checks the mode right before sending when no delay is needed', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\n${PROTECTION}`);
    // Message is old enough that the send delay has already elapsed → no sleep on the auto path.
    let switched = false;
    gateway.getConversation.mockImplementation(async () => {
      const d = detail('c1');
      d.messages[0].receivedDate = new Date(Date.now() - 10 * 60_000).toISOString();
      // Mode switches while the conversation is being loaded, before the send.
      if (!switched) {
        switched = true;
        startResponder(workspace, 'review');
      }
      return d;
    });
    startResponder(workspace, 'auto');
    for (let i = 0; i < 200; i++) await Promise.resolve();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });

  it('parks the reply as a suggestion when the send limit was reached during the sleep', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\n${PROTECTION}`);
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(sleepGate.calls).toBe(1));
    const now = Date.now();
    seedDataset(workspace, 'ai-stats', { ...emptyAiStats(),
      aiSentMessages: Array.from({ length: 10 }, (_, i) => ({ conversationId: `other-${i}`, text: 'x', sentAt: now - i * 60_000, kind: 'ai' })),
    });
    await releaseSleeps();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
    expect(getResponderStatus(workspace).pendingReplies).toEqual([
      expect.objectContaining({ conversationId: 'c1', status: 'pending', limitReason: 'hourly' }),
    ]);
  });

  it('sends the automatic reply when nothing changed during the sleep', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\n${PROTECTION}`);
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(sleepGate.calls).toBe(1));
    await releaseSleeps();
    expect(gateway.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not send the out-of-office note when the responder was stopped during its delay', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: out_of_office\nout_of_office_message: Bin im Urlaub.\n');
    seedDataset(workspace, 'ai-stats', { ...emptyAiStats(), oooActivatedAt: Date.now() - 60_000 });
    startResponder(workspace, 'out_of_office');
    await vi.waitFor(() => expect(sleepGate.calls).toBe(1));
    stopResponder(workspace);
    await releaseSleeps();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });
});

describe('responder escalation', () => {
  it('escalates when an earlier unhandled buyer message holds a keyword, not only the last one', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: auto\nescalate_keywords: paypal\n${PROTECTION}`);
    const now = new Date().toISOString();
    gateway.getConversation.mockResolvedValue({
      ...detail('c1'),
      messages: [
        { messageId: 'c1-m1', boundness: 'INBOUND', type: 'MESSAGE', textShort: 'Zahlung per PayPal Freunde?', receivedDate: now },
        { messageId: 'c1-m2', boundness: 'INBOUND', type: 'MESSAGE', textShort: 'ok?', receivedDate: now },
      ],
    });
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toHaveLength(1));
    await releaseSleeps();
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });
});

describe('approvePendingReply without a pending entry', () => {
  it('rejects with a 404 ApiError and the German text', async () => {
    await expect(approvePendingReply(workspace, 'nope')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Keine ausstehende Antwort für diese Konversation',
    });
  });
});

describe('responder when the AI reply fails', () => {
  it.each(['review', 'auto'] as const)('%s mode: the buyer message is not marked handled, so a later poll still answers it', async (mode) => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), `mode: ${mode}\n${PROTECTION}`);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'weekly key limit' } }), { status: 402 }));
    vi.stubGlobal('fetch', fetchMock);
    startResponder(workspace, mode);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await vi.waitFor(() => expect(getResponderStatus(workspace).backoff).toMatchObject({ kind: 'transient' }));
    expect(getResponderStatus(workspace).pendingReplies).toEqual([]);

    // The provider is back; the next poll (here: a restart, which shares the handled set) answers.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Ja, ist noch da.' } }] }))));
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toEqual([
      expect.objectContaining({ conversationId: 'c1', status: 'pending', suggestedReply: 'Ja, ist noch da.' }),
    ]));
  });
});

describe('approvePendingReply', () => {
  it('sends once when approved twice at the same time and rejects the second call with 409', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toHaveLength(1));

    let finishSend: () => void = () => {};
    gateway.sendMessage.mockImplementation(() => new Promise((resolve) => { finishSend = () => resolve({ success: true }); }));

    const first = approvePendingReply(workspace, 'c1');
    const second = approvePendingReply(workspace, 'c1');
    await expect(second).rejects.toMatchObject({ statusCode: 409 });
    expect(getResponderStatus(workspace).pendingReplies[0].status).toBe('sending');

    finishSend();
    await expect(first).resolves.toBeUndefined();
    expect(gateway.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('marks the reply as error after a failed send so it can be retried', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toHaveLength(1));

    gateway.sendMessage.mockRejectedValueOnce(new Error('kaputt'));
    await expect(approvePendingReply(workspace, 'c1')).rejects.toThrow('kaputt');
    expect(getResponderStatus(workspace).pendingReplies[0]).toMatchObject({ status: 'error' });

    await expect(approvePendingReply(workspace, 'c1')).resolves.toBeUndefined();
    expect(gateway.sendMessage).toHaveBeenCalledTimes(2);
  });
});
