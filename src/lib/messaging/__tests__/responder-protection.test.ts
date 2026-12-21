import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { seedDataset } from '@/lib/store/__tests__/seed';
import { emptyAiStats } from '@/lib/store/function-datasets';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { gateway } = vi.hoisted(() => ({
  gateway: {
    listConversations: vi.fn(),
    getConversation: vi.fn(),
    sendMessage: vi.fn(async () => ({ success: true })),
  },
}));

vi.mock('../gateway', () => gateway);
vi.mock('@/lib/push/send', () => ({ notify: vi.fn() }));
vi.mock('@/lib/browser/cdp', () => ({ sleep: async () => {} }));
vi.mock('../prompts', async (orig) => ({
  ...(await orig<typeof import('../prompts')>()),
  buildSystemPrompt: () => 'system',
  buildChatMessages: () => [],
}));

import { startResponder, stopResponder, getResponderStatus, resumeResponderNow, liftHourlyLimit } from '../responder';
import { MessagingPausedError } from '../protection';
import { responderProtectionState } from '../responderBadge';

let workspace: string;

const conversation = (id: string) => ({ id, boundness: 'INBOUND', role: 'Seller', adStatus: 'ACTIVE' });
const detail = (id: string) => ({
  ...conversation(id), buyerName: 'Käufer B', adTitle: 'Gartenstühle',
  messages: [{ messageId: `${id}-m1`, boundness: 'INBOUND', type: 'MESSAGE', textShort: 'Noch da?', receivedDate: '2020-01-01T00:00:00Z' }],
});

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'responder-prot-'));
  fs.writeFileSync(path.join(workspace, 'config.yaml'), 'ai:\n  api_key: test\n');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Ja, ist noch da.' } }] }))));
  Object.values(gateway).forEach((fn) => fn.mockReset());
  gateway.sendMessage.mockResolvedValue({ success: true });
});

afterEach(() => {
  stopResponder(workspace);
  vi.unstubAllGlobals();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('responder protection', () => {
  it('pauses on a session problem, re-checks only every 2 min and resumes on its own', async () => {
    vi.useFakeTimers();
    try {
      fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
      gateway.listConversations.mockRejectedValueOnce(new MessagingPausedError('needs_login', 'Anmeldung erforderlich'));
      startResponder(workspace, 'review');
      await vi.advanceTimersByTimeAsync(0);
      expect(getResponderStatus(workspace).pause).toMatchObject({ reason: 'needs_login' });
      expect(getResponderStatus(workspace).mode).toBe('review');  // the user's mode stays

      gateway.listConversations.mockResolvedValue({ conversations: [] });
      await vi.advanceTimersByTimeAsync(119_000);
      expect(gateway.listConversations).toHaveBeenCalledTimes(1);  // no fast re-polling while paused
      await vi.advanceTimersByTimeAsync(1_000);
      expect(gateway.listConversations).toHaveBeenCalledTimes(2);
      expect(getResponderStatus(workspace).pause).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('backs off on network errors without pausing', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
    gateway.listConversations.mockRejectedValueOnce(new TypeError('fetch failed'));
    startResponder(workspace, 'review');
    await vi.waitFor(() => expect(getResponderStatus(workspace).backoff).toMatchObject({ kind: 'transient', consecutiveErrors: 1 }));
    expect(getResponderStatus(workspace).pause).toBeNull();
  });

  it('shows an AI failure as one German message and backs off as a transient error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'weekly key limit' } }), { status: 402 })));
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: auto\n');
    gateway.listConversations.mockResolvedValue({ conversations: [conversation('c1')] });
    gateway.getConversation.mockResolvedValue(detail('c1'));
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(getResponderStatus(workspace).backoff).toMatchObject({
      kind: 'transient',
      lastError: 'LLM: KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen',
    }));
    expect(gateway.sendMessage).not.toHaveBeenCalled();
  });

  it('turns an automatic reply into a suggestion at the hourly limit', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'),
      'mode: auto\nprotection:\n  auto_relogin: false\n  max_logins_per_day: 3\n  max_replies_per_hour: 10\n  max_replies_per_conversation: 10\n');
    const now = Date.now();
    seedDataset(workspace, 'ai-stats', { ...emptyAiStats(),
      aiSentMessages: Array.from({ length: 10 }, (_, i) => ({ conversationId: `other-${i}`, text: 'x', sentAt: now - i * 60_000, kind: 'ai' })),
    });
    gateway.listConversations.mockResolvedValue({ conversations: [conversation('c1')] });
    gateway.getConversation.mockResolvedValue(detail('c1'));
    startResponder(workspace, 'auto');
    await vi.waitFor(() => expect(getResponderStatus(workspace).pendingReplies).toEqual([
      expect.objectContaining({ conversationId: 'c1', status: 'pending', limitReason: 'hourly' }),
    ]));
    expect(gateway.sendMessage).not.toHaveBeenCalled();
    expect(getResponderStatus(workspace).hourly.resetAt).not.toBeNull();

    // "Limit aufheben": banner and badge clear at once, the waiting suggestion stays.
    liftHourlyLimit(workspace);
    const status = getResponderStatus(workspace);
    expect(status.hourly).toMatchObject({ limit: null, resetAt: null });
    expect(status.pendingReplies).toEqual([expect.objectContaining({ conversationId: 'c1', status: 'pending' })]);
    expect(status.pendingReplies[0].limitReason).toBeUndefined();
    expect(responderProtectionState(status)).toBeUndefined();
  });

  it('resumes right away after a user login instead of waiting for the 2-min re-check', async () => {
    vi.useFakeTimers();
    try {
      fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
      gateway.listConversations.mockRejectedValueOnce(new MessagingPausedError('needs_login', 'Anmeldung erforderlich'));
      startResponder(workspace, 'review');
      await vi.advanceTimersByTimeAsync(0);
      expect(getResponderStatus(workspace).pause).not.toBeNull();

      gateway.listConversations.mockResolvedValue({ conversations: [] });
      resumeResponderNow(workspace);
      await vi.advanceTimersByTimeAsync(0);
      expect(getResponderStatus(workspace).pause).toBeNull();
      expect(gateway.listConversations).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // A poll in flight when a login resumes the responder must not leave two timer chains behind.
  it('keeps a single poll chain when a login resumes a poll that is already running', async () => {
    vi.useFakeTimers();
    try {
      fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: review\n');
      gateway.listConversations.mockRejectedValueOnce(new MessagingPausedError('needs_login', 'Anmeldung erforderlich'));
      startResponder(workspace, 'review');
      await vi.advanceTimersByTimeAsync(0);

      let finishSlowPoll: () => void = () => {};
      gateway.listConversations.mockImplementationOnce(() => new Promise((resolve) => { finishSlowPoll = () => resolve({ conversations: [] }); }));
      await vi.advanceTimersByTimeAsync(120_000);  // the paused re-check starts poll A and waits in it
      gateway.listConversations.mockResolvedValue({ conversations: [] });
      resumeResponderNow(workspace);  // the login ends: poll B
      await vi.advanceTimersByTimeAsync(0);
      finishSlowPoll();
      await vi.advanceTimersByTimeAsync(0);

      expect(gateway.listConversations).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
