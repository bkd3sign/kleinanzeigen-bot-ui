import { dataset } from '@/lib/store/dataset';
import { emptyAiStats } from '@/lib/store/function-datasets';
import { listConversations, getConversation, sendMessage } from './gateway';
import { sleep } from '@/lib/browser/cdp';
import { buildSystemPrompt, buildChatMessages, loadMessagingRules } from './prompts';
import { readMergedConfig, AI_DEFAULTS } from '@/lib/yaml/config';
import { aiChat, aiCallConfig } from '@/lib/ai/client';
import { AI_FAILURE_MESSAGES } from '@/lib/ai/messages';
import type { ConversationDetail, ResponderStatus, ResponderPauseInfo, ResponderBackoffInfo } from '@/types/message';
import { ApiError } from '@/lib/security/validation';
import { notify } from '@/lib/push/send';
import {
  classifyMessagingError, loadProtection, readProtectionState, sendLimitDecision,
  saveProtection, updateProtectionState, type ProtectionState, type SendLimitDecision,
} from './protection';
import { consecutiveAutoReplies } from './auto-sent';

// Counters and send log of the responder live in the dataset `ai-stats`.
const MAX_AI_SENT_LOG = 500;

export interface AiSentEntry {
  conversationId: string;
  text: string;
  sentAt: number;
  /** ai = sent by the responder, approved = suggestion the user sent, ooo = out-of-office note. Missing on old entries (= ai). */
  kind?: 'ai' | 'approved' | 'ooo';
}

const isResponderSent = (e: AiSentEntry): boolean => e.kind === undefined || e.kind === 'ai';

export interface StatsData {
  aiSentCount: number;
  aiSentMessages: AiSentEntry[];
  adGenerations: number;
  adImageAnalyses: number;
  oooSentCount: number;
  // Start of the current out-of-office period (epoch ms). Anchors the per-conversation dedup so
  // it survives a server restart; reset to "now" each time the user newly switches OOO on.
  oooActivatedAt: number;
}

/** The responder statistics of a workspace as a fresh copy (callers may change it); zeros when nothing is stored. */
export function readAiStats(workspace: string): StatsData {
  const stored = dataset<StatsData>('ai-stats', workspace).read();
  return stored ? { ...stored, aiSentMessages: [...stored.aiSentMessages] } : emptyAiStats();
}

/**
 * Conversations already notified at/after `since`, derived from the persisted send log: rebuilds the out-of-office dedup set after a restart
 * so each buyer gets the note only once per period. Pure. The log is capped at MAX_AI_SENT_LOG entries, so a period sending more could
 * re-notify the oldest buyers after a restart.
 */
export function repliedConversationsSince(entries: AiSentEntry[], since: number): Set<string> {
  return new Set(entries.filter(m => m.sentAt >= since).map(m => m.conversationId));
}

/**
 * Mark the start of a new out-of-office period (a "new vacation"). Called when the user newly
 * switches into out-of-office mode. Persisted so the period — and the per-conversation dedup
 * anchored to it — survives a server restart, while a brand-new period re-notifies returning buyers.
 */
export function markOooActivated(workspace: string): Promise<void> {
  return updateStats(workspace, (stats) => { stats.oooActivatedAt = Date.now(); });
}

function readSentCount(workspace: string): number {
  return readAiStats(workspace).aiSentCount;
}

/** Change the statistics under the file lock and keep the last MAX_AI_SENT_LOG sends. Never rejects: the statistics are non-critical. */
async function updateStats(workspace: string, change: (stats: StatsData) => void): Promise<void> {
  try {
    await dataset<StatsData>('ai-stats', workspace).update((cur) => {
      const stats = cur ? { ...cur, aiSentMessages: [...cur.aiSentMessages] } : emptyAiStats();
      change(stats);
      return { ...stats, aiSentMessages: stats.aiSentMessages.slice(-MAX_AI_SENT_LOG) };
    });
  } catch { /* non-critical */ }
}

function trackAiSentMessage(workspace: string, state: ResponderState, conversationId: string, text: string, kind: 'ai' | 'approved' = 'ai'): Promise<void> {
  state.sentCount++;
  const sentCount = state.sentCount;
  return updateStats(workspace, (stats) => {
    stats.aiSentCount = sentCount;
    stats.aiSentMessages.push({ conversationId, text, sentAt: Date.now(), kind });
  });
}

/**
 * Track an out-of-office note. Counted in its own counter (NOT aiSentCount),
 * but logged into the shared automated-message list so the chat renders it with
 * the same "automated" bubble as KI replies.
 */
function trackOooSentMessage(workspace: string, state: ResponderState, conversationId: string, text: string): Promise<void> {
  state.oooSentCount++;
  const oooSentCount = state.oooSentCount;
  return updateStats(workspace, (stats) => {
    stats.oooSentCount = oooSentCount;
    stats.aiSentMessages.push({ conversationId, text, sentAt: Date.now(), kind: 'ooo' });
  });
}

/**
 * Get AI-sent messages for a specific conversation.
 */
export function getAiSentMessages(workspace: string, conversationId?: string): AiSentEntry[] {
  const { aiSentMessages } = readAiStats(workspace);
  if (conversationId) return aiSentMessages.filter(m => m.conversationId === conversationId);
  return aiSentMessages;
}

/**
 * Track an AI ad generation call.
 */
export function trackAdGeneration(workspace: string, imageCount: number): Promise<void> {
  return updateStats(workspace, (stats) => {
    stats.adGenerations++;
    stats.adImageAnalyses += imageCount;
  });
}

// Auto mode: slow polling + send delay for anti-bot detection
const AUTO_POLL_INTERVAL = 20_000; // 20s base
const AUTO_POLL_JITTER = 15_000; // +0-15s → effective 20-35s
const MIN_RESPONSE_DELAY = 30_000; // 30s minimum before sending
const MAX_RESPONSE_JITTER = 90_000; // +0-90s → effective 30-120s

// Review mode: fast polling, no send delay (user sends manually)
const REVIEW_POLL_INTERVAL = 5_000; // 5s base
const REVIEW_POLL_JITTER = 3_000; // +0-3s → effective 5-8s
const MAX_HANDLED_MESSAGES = 1000;

// Out-of-office mode: short randomized delay to avoid burst-sending identical notes
const OOO_MIN_DELAY = 5_000; // 5s minimum before sending
const OOO_MAX_JITTER = 15_000; // +0-15s → effective 5-20s

// Protection: slow re-checks while paused, capped exponential backoff on transient errors
const PAUSED_POLL_INTERVAL = 120_000;
const MAX_BACKOFF = 300_000;

type ResponderMode = 'auto' | 'review' | 'off' | 'out_of_office';

/**
 * Decide whether the out-of-office note should be sent to a conversation. Pure: depends on conversation/message shape, whether we already
 * replied, and whether the message arrived after the responder was activated (old, unanswered threads get no note when out-of-office is switched on).
 */
export function shouldSendOoo(
  conv: { boundness: string; role: string; adStatus: string },
  lastMsg: { boundness: string; type: string },
  alreadyReplied: boolean,
  messageReceivedAt: number,
  activatedAt: number,
): boolean {
  if (alreadyReplied) return false;
  if (conv.boundness !== 'INBOUND') return false;
  if (conv.role !== 'Seller') return false;
  if (conv.adStatus !== 'ACTIVE') return false;
  if (lastMsg.boundness !== 'INBOUND' || lastMsg.type !== 'MESSAGE') return false;
  // Only reply to messages received after activation (NaN-safe: skip on unparseable date)
  if (!(messageReceivedAt >= activatedAt)) return false;
  return true;
}

interface PendingReply {
  conversationId: string;
  conversation: ConversationDetail;
  suggestedReply: string;
  createdAt: number;
  status: 'pending' | 'sending' | 'approved' | 'rejected' | 'sent' | 'error';
  error?: string;
  /** Set when a send limit turned an automatic reply into a suggestion. */
  limitReason?: 'hourly' | 'conversation';
}

interface ResponderState {
  mode: ResponderMode;
  running: boolean;
  startedAt: number;
  lastPoll: number;
  sentCount: number;
  oooSentCount: number;
  handledMessages: Set<string>;
  pendingReplies: Map<string, PendingReply>;
  // Conversations that already received the out-of-office note this period
  oooRepliedConversations: Set<string>;
  timeoutId?: ReturnType<typeof setTimeout>;
  /** Session/login problem: no replies until the session is back (resumes on its own). */
  pause?: ResponderPauseInfo;
  /** Transient problem: keep the mode, poll less often. */
  backoff?: ResponderBackoffInfo;
  /** Latest hourly-limit hit, for the banner. */
  hourlyLimitResetAt?: number;
}

/** Replies that wait for the user: a suggestion to approve, or a failed send to retry. One definition for the push text and the badge. */
function reviewCount(state: ResponderState): number {
  let n = 0;
  for (const p of state.pendingReplies.values()) if (p.status === 'pending' || p.status === 'error') n++;
  return n;
}

export function countPendingReviews(workspace: string): number {
  const state = g.__responderStates?.get(workspace);
  return state ? reviewCount(state) : 0;
}

/** Epoch ms until which the responder backs off after a Kleinanzeigen rate limit (0 when it does not). */
export function rateLimitedUntil(workspace: string): number {
  const backoff = g.__responderStates?.get(workspace)?.backoff;
  return backoff?.kind === 'rate_limit' ? backoff.nextPollAt : 0;
}

/**
 * Add a reply that waits for the user and tell their devices. Only a new entry pushes (the loop skips
 * conversations that already have one); all pushes share one tag, so a burst of held-back replies
 * is one notification on the device whose count is the latest.
 */
function addPendingReply(workspace: string, state: ResponderState, entry: PendingReply): void {
  const isNew = !state.pendingReplies.has(entry.conversationId);
  state.pendingReplies.set(entry.conversationId, entry);
  if (!isNew) return;
  const n = reviewCount(state);
  notify(workspace, {
    type: 'review_pending',
    title: 'KI-Antwort wartet auf Freigabe',
    body: n === 1 ? '1 KI-Antwort auf eine Nachricht wartet auf deine Freigabe' : `${n} KI-Antworten auf Nachrichten warten auf deine Freigabe`,
    url: '/messages',
    tag: 'review-pending',
    actions: [{ action: 'review', title: 'Entwurf ansehen', url: '/messages' }],
  });
}

// Persist across HMR
const g = globalThis as unknown as { __responderStates?: Map<string, ResponderState> };
if (!g.__responderStates) g.__responderStates = new Map();

function getState(workspace: string): ResponderState {
  let state = g.__responderStates!.get(workspace);
  if (!state || !state.handledMessages) {
    state = {
      mode: state?.mode ?? 'off',
      running: state?.running ?? false,
      startedAt: state?.startedAt ?? 0,
      lastPoll: state?.lastPoll ?? 0,
      sentCount: state?.sentCount ?? readSentCount(workspace),
      oooSentCount: state?.oooSentCount ?? readAiStats(workspace).oooSentCount,
      handledMessages: new Set(),
      pendingReplies: state?.pendingReplies ?? new Map(),
      oooRepliedConversations: state?.oooRepliedConversations ?? new Set(),
    };
    g.__responderStates!.set(workspace, state);
  }
  return state;
}

/**
 * Prune a tracking set to its newest `max` entries, preventing unbounded growth.
 */
function pruneSet(set: Set<string>, max: number): void {
  if (set.size <= max) return;
  const entries = Array.from(set);
  for (const id of entries.slice(0, entries.length - max)) set.delete(id);
}

/**
 * Call OpenRouter LLM to generate a reply.
 */
async function generateReply(
  workspace: string,
  conv: ConversationDetail,
): Promise<string> {
  const config = readMergedConfig(workspace);
  const aiConfig = (config?.ai as Record<string, string>) ?? {};

  const cfg = aiCallConfig(aiConfig, AI_DEFAULTS);

  if (!cfg.apiKey) {
    throw new Error('Kein OpenRouter API-Key hinterlegt (Admin: Einstellungen → KI)');
  }

  const systemPrompt = buildSystemPrompt(workspace, conv);
  const messages = buildChatMessages(conv, systemPrompt);

  const result = await aiChat(cfg, { model: cfg.model, messages, maxTokens: 300, temperature: 0.7 });
  if (!result.ok) throw new Error(`LLM: ${AI_FAILURE_MESSAGES[result.reason]}`);

  return result.content.trim();
}

/** True while `state` is the workspace's live responder state, still running, in the given mode. */
function isStillActive(workspace: string, state: ResponderState, mode: ResponderMode): boolean {
  return g.__responderStates!.get(workspace) === state && state.running && state.mode === mode;
}

/**
 * Check for new inbound messages and generate replies.
 */
async function pollAndRespond(workspace: string): Promise<void> {
  const state = getState(workspace);
  if (state.mode === 'off') return;

  state.lastPoll = Date.now();
  pruneSet(state.handledMessages, MAX_HANDLED_MESSAGES);
  pruneSet(state.oooRepliedConversations, MAX_HANDLED_MESSAGES);

  // Out-of-office mode sends a fixed note once per conversation — no LLM, no API key needed.
  // Coerce defensively: a hand-edited rules file may hold a non-string here, and .trim() on a
  // non-string would throw before the try-block below and silently abort every poll.
  const rawOoo = state.mode === 'out_of_office' ? loadMessagingRules(workspace).out_of_office_message : '';
  const oooMessage = typeof rawOoo === 'string' ? rawOoo.trim() : '';
  if (state.mode === 'out_of_office' && !oooMessage) return;

  try {
    const data = await listConversations(workspace, 0, 25);
    // The session works (again) → resume from any pause or backoff.
    state.pause = undefined;
    state.backoff = undefined;
    if (!data.conversations) return;

    for (const conv of data.conversations) {
      if (conv.boundness !== 'INBOUND') continue;
      if (conv.role !== 'Seller') continue;
      if (conv.adStatus !== 'ACTIVE') continue;
      if (state.pendingReplies.has(conv.id)) continue;

      const fullConv = await getConversation(workspace, conv.id);
      if (!fullConv.messages?.length) continue;

      const lastMsg = fullConv.messages[fullConv.messages.length - 1];
      if (lastMsg.boundness !== 'INBOUND' || lastMsg.type !== 'MESSAGE') continue;

      // Out-of-office: send the fixed note once per conversation, then skip AI logic
      if (state.mode === 'out_of_office') {
        const receivedAt = new Date(lastMsg.receivedDate).getTime();
        if (!shouldSendOoo(conv, lastMsg, state.oooRepliedConversations.has(conv.id), receivedAt, state.startedAt)) continue;
        // Mark BEFORE the delay/send so an overlapping poll can't double-send to the same buyer
        state.oooRepliedConversations.add(conv.id);
        await sleep(OOO_MIN_DELAY + Math.random() * OOO_MAX_JITTER);
        if (!isStillActive(workspace, state, 'out_of_office')) {
          state.oooRepliedConversations.delete(conv.id);
          return;
        }
        try {
          await sendMessage(workspace, conv.id, oooMessage);
          await trackOooSentMessage(workspace, state, conv.id, oooMessage);
        } catch (err) {
          // Send failed → un-mark so the next poll retries instead of silently dropping the buyer
          state.oooRepliedConversations.delete(conv.id);
          console.warn(`[responder] OOO send failed: ${(err as Error).message}`);
        }
        continue;
      }

      if (state.handledMessages.has(lastMsg.messageId)) continue;

      // Unhandled inbound texts must be computed before marking them handled
      const newInbound = fullConv.messages.filter(
        m => m.boundness === 'INBOUND' && m.type === 'MESSAGE' && !state.handledMessages.has(m.messageId),
      );
      // Mark ALL inbound messages as handled
      for (const msg of fullConv.messages) {
        if (msg.boundness === 'INBOUND') state.handledMessages.add(msg.messageId);
      }

      // Escalation check
      const rules = loadMessagingRules(workspace);
      // Defensive: a hand-edited rules file may hold a non-string here (Config = Source of Truth)
      const escalateStr = typeof rules.escalate_keywords === 'string' ? rules.escalate_keywords : '';
      const userKeywords = escalateStr.split(/[,\n]/).map(k => k.trim().toLowerCase()).filter(Boolean);
      const texts = newInbound.map(m => (m.textShort ?? '').toLowerCase());

      const schedulePatterns = [
        /\b\d{1,2}\s*:\s*\d{2}\b/,
        /\b\d{1,2}\s*(uhr|h)\b/,
        /\b(morgen|übermorgen|heute)\b/,
        /\b(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b/,
        /\b\d{1,2}\.\d{1,2}\b/,
        /\b(abholen|abholung).{0,20}(wann|zeit|termin|uhr)/,
        /\b(wann|zeit|termin).{0,20}(abholen|abholung|kommen|vorbeikommen)/,
      ];
      const isSchedule = texts.some(t => schedulePatterns.some(p => p.test(t)));
      const isUserEscalated = texts.some(t => userKeywords.some(kw => t.includes(kw)));
      const availability = (rules.availability as Array<{ days: string; from: string; to: string }>) ?? [];

      if (isUserEscalated || (isSchedule && availability.length === 0)) {
        let suggestedReply: string;
        try { suggestedReply = await generateReply(workspace, fullConv); } catch { suggestedReply = ''; }
        addPendingReply(workspace, state, {
          conversationId: conv.id, conversation: fullConv,
          suggestedReply: suggestedReply || '', createdAt: Date.now(), status: 'pending',
        });
        continue;
      }

      // Generate reply. If the AI fails, hand the messages back so the retry after the backoff sees them again.
      let reply: string;
      try {
        reply = await generateReply(workspace, fullConv);
      } catch (err) {
        for (const m of newInbound) state.handledMessages.delete(m.messageId);
        throw err;
      }

      if (state.mode === 'auto') {
        // Send limits: over the limit the reply waits as a suggestion instead of being sent.
        const limit = checkSendLimit(workspace, conv.id, fullConv);
        if (!limit.allowed) {
          if (limit.reason === 'hourly') state.hourlyLimitResetAt = limit.resetAt;
          addPendingReply(workspace, state, {
            conversationId: conv.id, conversation: fullConv,
            suggestedReply: reply, createdAt: Date.now(), status: 'pending', limitReason: limit.reason,
          });
          continue;
        }

        // Random delay: 30-120 seconds (anti-bot detection)
        const msgTime = new Date(lastMsg.receivedDate).getTime();
        const elapsed = Date.now() - msgTime;
        const targetDelay = MIN_RESPONSE_DELAY + Math.random() * MAX_RESPONSE_JITTER;
        if (elapsed < targetDelay) {
          await sleep(targetDelay - elapsed);
          // Stopped, restarted or mode changed while waiting → never send on a stale decision.
          if (!isStillActive(workspace, state, 'auto')) {
            for (const m of newInbound) state.handledMessages.delete(m.messageId);
            return;
          }
          const limitAfterSleep = checkSendLimit(workspace, conv.id, fullConv);
          if (!limitAfterSleep.allowed) {
            if (limitAfterSleep.reason === 'hourly') state.hourlyLimitResetAt = limitAfterSleep.resetAt;
            addPendingReply(workspace, state, {
              conversationId: conv.id, conversation: fullConv,
              suggestedReply: reply, createdAt: Date.now(), status: 'pending', limitReason: limitAfterSleep.reason,
            });
            continue;
          }
        }

        // Last check before the network call (covers the no-delay path too). Hand the messages back:
        // the next state shares handledMessages and would otherwise skip them forever.
        if (!isStillActive(workspace, state, 'auto')) {
          for (const m of newInbound) state.handledMessages.delete(m.messageId);
          return;
        }

        try {
          await sendMessage(workspace, conv.id, reply);
          state.handledMessages.add(lastMsg.messageId);
          await trackAiSentMessage(workspace, state, conv.id, reply);
        } catch (err) {
          console.warn(`[responder] Send failed: ${(err as Error).message}`);
          addPendingReply(workspace, state, {
            conversationId: conv.id, conversation: fullConv,
            suggestedReply: reply, createdAt: Date.now(), status: 'error',
            error: (err as Error).message,
          });
        }
      } else {
        // Review mode
        addPendingReply(workspace, state, {
          conversationId: conv.id, conversation: fullConv,
          suggestedReply: reply, createdAt: Date.now(), status: 'pending',
        });
      }
    }
  } catch (err) {
    handlePollError(state, err);
  }
}

function checkSendLimit(workspace: string, conversationId: string, conv: ConversationDetail): SendLimitDecision {
  const entries = readAiStats(workspace).aiSentMessages;
  const autoTexts = entries.filter((e) => e.conversationId === conversationId && isResponderSent(e)).map((e) => e.text);
  return sendLimitDecision(
    loadProtection(workspace),
    entries.filter(isResponderSent).map((e) => e.sentAt),
    consecutiveAutoReplies(conv.messages ?? [], autoTexts),
    readProtectionState(workspace).unlimitedConversations.includes(conversationId),
    Date.now(),
  );
}

const baseInterval = (mode: ResponderMode): number => (mode === 'review' ? REVIEW_POLL_INTERVAL : AUTO_POLL_INTERVAL);

/** Exponential backoff for transient errors: base × 2^n, capped at 5 min. */
function backoffDelay(base: number, consecutiveErrors: number): number {
  return Math.min(base * 2 ** consecutiveErrors, MAX_BACKOFF);
}

function handlePollError(state: ResponderState, err: unknown): void {
  const cls = classifyMessagingError(err);
  const message = err instanceof Error ? err.message : String(err);
  if (cls.kind === 'pause') {
    state.backoff = undefined;
    state.pause = {
      reason: cls.reason,
      since: state.pause?.reason === cls.reason ? state.pause.since : Date.now(),
      message,
      nextAttemptAt: cls.nextAttemptAt,
    };
    console.warn(`[responder] Paused (${cls.reason}): ${message}`);
    return;
  }
  const consecutiveErrors = (state.backoff?.consecutiveErrors ?? 0) + 1;
  const delay = cls.kind === 'rate_limit' && cls.retryAfterMs !== null
    ? cls.retryAfterMs
    : backoffDelay(baseInterval(state.mode), consecutiveErrors);
  state.backoff = { kind: cls.kind, consecutiveErrors, lastError: message, nextPollAt: Date.now() + delay };
  console.warn(`[responder] Poll error ${consecutiveErrors}× (${cls.kind}), next poll in ${Math.round(delay / 1000)}s: ${message}`);
}

/**
 * Schedule next poll with random jitter (anti-bot detection); slower while paused or backing off.
 */
function scheduleNextPoll(workspace: string): void {
  const state = getState(workspace);
  if (!state.running || state.mode === 'off') return;

  const maxJitter = state.mode === 'review' ? REVIEW_POLL_JITTER : AUTO_POLL_JITTER;
  const delay = state.pause
    ? PAUSED_POLL_INTERVAL
    : state.backoff
      ? Math.max(state.backoff.nextPollAt - Date.now(), 0)
      : baseInterval(state.mode) + Math.random() * maxJitter;
  // Never two chains: drop a pending timer, and a timer of a replaced state does nothing.
  clearTimeout(state.timeoutId);
  state.timeoutId = setTimeout(async () => {
    if (g.__responderStates!.get(workspace) !== state) return;
    await pollAndRespond(workspace).catch(() => {});
    scheduleNextPoll(workspace);
  }, delay);
}

/**
 * Start the auto-responder for a workspace.
 */
export function startResponder(workspace: string, mode: 'auto' | 'review' | 'out_of_office'): void {
  const oldState = g.__responderStates!.get(workspace);
  if (oldState?.timeoutId) clearTimeout(oldState.timeoutId);

  const isOoo = mode === 'out_of_office';
  const stats = readAiStats(workspace);
  const continuingOoo = isOoo && oldState?.running === true && oldState.mode === mode;

  // Lazy-init the period anchor if missing (OOO enabled before this field shipped). Persisting it
  // now keeps the period start stable across later restarts instead of drifting to "now" each boot.
  if (isOoo && !stats.oooActivatedAt) {
    stats.oooActivatedAt = Date.now();
    void updateStats(workspace, (current) => { current.oooActivatedAt = stats.oooActivatedAt; });
  }

  // Out-of-office runs in "periods": a period starts when the user switches OOO on (the config route stamps oooActivatedAt) and only messages
  // received at/after it get the note. startedAt is anchored to the persisted stamp, so the period and its one-note-per-conversation dedup survive
  // a server restart, while a new period re-notifies returning buyers.
  const startedAt = isOoo ? stats.oooActivatedAt : Date.now();

  // Rebuild the per-period dedup set from the persisted send log. On a live re-save keep the richer
  // in-memory set (the log is capped); a fresh process/boot reconstructs it from disk.
  const oooRepliedConversations = !isOoo
    ? new Set<string>()
    : continuingOoo
      ? oldState!.oooRepliedConversations
      : repliedConversationsSince(stats.aiSentMessages, startedAt);

  const state: ResponderState = {
    mode,
    running: true,
    startedAt,
    lastPoll: 0,
    sentCount: oldState?.sentCount ?? stats.aiSentCount,
    oooSentCount: oldState?.oooSentCount ?? stats.oooSentCount,
    handledMessages: oldState?.handledMessages ?? new Set(),
    pendingReplies: new Map(),
    oooRepliedConversations,
  };
  g.__responderStates!.set(workspace, state);

  // Initial poll, then schedule recurring with jitter — only after it finished, so a pause or
  // backoff it detects already sets the next delay. Skip if the responder was restarted meanwhile.
  pollAndRespond(workspace).catch(() => {}).finally(() => {
    if (g.__responderStates!.get(workspace) === state) scheduleNextPoll(workspace);
  });
}

/**
 * Stop the auto-responder.
 */
export function stopResponder(workspace: string): void {
  const state = getState(workspace);
  state.mode = 'off';
  state.running = false;
  if (state.timeoutId) {
    clearTimeout(state.timeoutId);
    state.timeoutId = undefined;
  }
}

/**
 * Get current responder status, including protection state for the GUI.
 */
export function getResponderStatus(workspace: string): ResponderStatus {
  const state = getState(workspace);
  const pending = Array.from(state.pendingReplies.values()).map(p => ({
    conversationId: p.conversationId,
    buyerName: p.conversation.buyerName,
    adTitle: p.conversation.adTitle,
    suggestedReply: p.suggestedReply,
    status: p.status,
    createdAt: p.createdAt,
    ...(p.limitReason ? { limitReason: p.limitReason } : {}),
  }));
  const protection = loadProtection(workspace);
  const now = Date.now();
  const sentLastHour = readAiStats(workspace).aiSentMessages.filter((e) => isResponderSent(e) && e.sentAt > now - 3_600_000).length;
  // An unlimited hourly setting never reports a hit, even if one was recorded before it was lifted.
  const hourlyResetAt = protection.maxRepliesPerHour !== null && state.hourlyLimitResetAt !== undefined && state.hourlyLimitResetAt > now
    ? state.hourlyLimitResetAt
    : null;

  return {
    mode: state.mode,
    running: state.running,
    lastPoll: state.lastPoll,
    sentCount: state.sentCount,
    oooSentCount: state.oooSentCount,
    pendingCount: pending.filter(p => p.status === 'pending').length,
    pendingReplies: pending,
    protection,
    pause: state.running ? state.pause ?? null : null,
    backoff: state.running ? state.backoff ?? null : null,
    hourly: { sent: sentLastHour, limit: protection.maxRepliesPerHour, resetAt: hourlyResetAt },
  };
}

/** "Limit aufheben" in the inbox banner: hourly limit → unlimited, without a restart (keeps the suggestions). */
export function liftHourlyLimit(workspace: string): void {
  saveProtection(workspace, { ...loadProtection(workspace), maxRepliesPerHour: null });
  const state = getState(workspace);
  state.hourlyLimitResetAt = undefined;
  // Held-back replies stay as suggestions, but no longer count as "limited" for badge and banner.
  for (const reply of state.pendingReplies.values()) {
    if (reply.limitReason === 'hourly') delete reply.limitReason;
  }
}

/** Re-poll a paused responder now (after a user login) instead of waiting for its 2-min re-check. */
export function resumeResponderNow(workspace: string): void {
  const state = g.__responderStates!.get(workspace);
  if (!state?.running || !state.pause) return;
  if (state.timeoutId) clearTimeout(state.timeoutId);
  state.timeoutId = undefined;
  pollAndRespond(workspace).catch(() => {}).finally(() => {
    if (g.__responderStates!.get(workspace) === state && state.running) scheduleNextPoll(workspace);
  });
}

/** Lift (or restore) the per-conversation send limit; persisted so it survives restarts. */
export function setConversationUnlimited(workspace: string, conversationId: string, unlimited: boolean): Promise<ProtectionState> {
  return updateProtectionState(workspace, (s) => {
    const rest = s.unlimitedConversations.filter((c) => c !== conversationId);
    return { ...s, unlimitedConversations: unlimited ? [...rest, conversationId] : rest };
  });
}

/** Automatic replies in a row in one conversation, plus whether its limit is lifted (chat banner). */
export function getConversationLimitInfo(workspace: string, conv: ConversationDetail): { streak: number; unlimited: boolean } {
  const autoTexts = getAiSentMessages(workspace, conv.id).filter(isResponderSent).map((e) => e.text);
  return {
    streak: consecutiveAutoReplies(conv.messages ?? [], autoTexts),
    unlimited: readProtectionState(workspace).unlimitedConversations.includes(conv.id),
  };
}

/**
 * Approve a pending reply (send it).
 */
export async function approvePendingReply(
  workspace: string,
  conversationId: string,
  editedMessage?: string,
): Promise<void> {
  const state = getState(workspace);
  const pending = state.pendingReplies.get(conversationId);
  if (!pending) throw new ApiError(404, 'Keine ausstehende Antwort für diese Konversation');
  if (pending.status === 'sending') throw new ApiError(409, 'Diese Antwort wird bereits gesendet.');

  const message = editedMessage?.trim() || pending.suggestedReply;

  // Synchronously, before the await: a second click must not pass the check above.
  pending.status = 'sending';
  try {
    await sendMessage(workspace, conversationId, message);
    pending.status = 'sent';
    await trackAiSentMessage(workspace, state, conversationId, message, 'approved');
    state.pendingReplies.delete(conversationId);
  } catch (err) {
    pending.status = 'error';
    pending.error = (err as Error).message;
    throw err;
  }
}

/**
 * Reject a pending reply (don't send, mark as handled).
 */
export function rejectPendingReply(workspace: string, conversationId: string): void {
  const state = getState(workspace);
  state.pendingReplies.delete(conversationId);
}
