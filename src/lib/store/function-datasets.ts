import { z } from 'zod';
import { toNFC } from '@/lib/images/normalize';
import { isPublishedRecord, sanitizePublishLog, sanitizeQueue } from '@/lib/publish-throttle/queue-shape';
import type { KaDraftMark } from '@/types/ad';
import type { RetainedOldAd } from '@/types/bot';
import type { CategoryFieldsEntry } from '@/types/category-fields';
import type { PublishedRecord, QueueState } from '@/types/publish-throttle';
import type { KaProfileSummary } from '@/lib/messaging/ka-profile';
import type { LoginGuard, ProtectionState } from '@/lib/messaging/protection';
import type { StatsData } from '@/lib/messaging/responder';
import type { DeferredPush, PushSubscriptionRecord } from '@/lib/push/types';
import { readLegacyText } from './legacy-read';
import { LegacyNewerError, type DatasetEntry, type LegacySource } from './types';

// Datasets of the app's own function data (queues, drafts, protection state, push), caches and secrets. Their
// schemas and the readers of the files they replaced live here so the owner modules stay free of both.

/** Cache lifetime of the account profile: the numbers move slowly, one fetch per half hour is enough. */
export const KA_PROFILE_TTL_MS = 30 * 60 * 1000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The parsed legacy file; null when it does not exist, a throw when it is not valid JSON. */
function readLegacyFile(root: string, file: string): unknown {
  const text = readLegacyText(root, file);
  return text === null ? null : JSON.parse(text);
}

/** A legacy file written by a newer app version is left alone. */
function rejectNewer(raw: Record<string, unknown>): void {
  if (typeof raw.version === 'number' && raw.version > 1) throw new LegacyNewerError();
}

/** Legacy source of a file holding one JSON object; `pick` shapes the usable value (null = nothing usable). */
function objectFile<T>(file: string, pick: (raw: Record<string, unknown>) => T | null, count: (value: T) => number): LegacySource {
  return {
    file,
    read: (root) => {
      const raw = readLegacyFile(root, file);
      if (raw === null) return null;
      if (!isObject(raw)) throw new Error('not an object');
      rejectNewer(raw);
      return pick(raw);
    },
    toTarget: (raw) => raw,
    count: (raw) => count(raw as T),
  };
}

/** Legacy source of a file holding one JSON array; `keep` filters the usable elements. */
function arrayFile<T>(file: string, keep: (items: unknown[]) => T[]): LegacySource {
  return {
    file,
    read: (root) => {
      const raw = readLegacyFile(root, file);
      if (raw === null) return null;
      if (!Array.isArray(raw)) throw new Error('not an array');
      return keep(raw);
    },
    toTarget: (raw) => raw,
    count: (raw) => (raw as T[]).length,
  };
}

// ─── Publish queue and log ────────────────────────────────────────────────────

const queueSchema = z.custom<QueueState>((v) => isObject(v) && Array.isArray(v.entries) && Array.isArray(v.reserved));

const publishQueueLegacy = objectFile<QueueState>(
  '.temp/publish-queue.json',
  (raw) => sanitizeQueue(raw),
  (q) => q.entries.length + q.reserved.length + (q.reservedEntries?.length ?? 0),
);

// Readers drop malformed records (`sanitizePublishLog`), so one bad element never hides the rest.
const publishLogSchema = z.custom<PublishedRecord[]>((v) => Array.isArray(v));

const publishLogLegacy = arrayFile<PublishedRecord>('.temp/publish-log.json', (items) => sanitizePublishLog(items));

// ─── Retained old ads, KA drafts ──────────────────────────────────────────────

const retainedSchema = z.object({ old_id: z.number(), new_id: z.number(), title: z.string(), at: z.string() });
// A malformed element is dropped, the rest stays.
const pendingReplacementsSchema = z.array(z.unknown()).transform((items) => items.filter((item): item is RetainedOldAd => retainedSchema.safeParse(item).success));

const pendingReplacementsLegacy = arrayFile<RetainedOldAd>('.temp/pending-replacements.json', (items) =>
  items.filter((item): item is RetainedOldAd => retainedSchema.safeParse(item).success),
);

const kaDraftMarkSchema = z.object({ saved_at: z.string(), title: z.string(), uncertain: z.boolean().optional() });
const kaDraftsSchema = z.record(z.string(), z.unknown()).transform((marks) => {
  const kept: Record<string, KaDraftMark> = {};
  for (const [file, mark] of Object.entries(marks)) if (kaDraftMarkSchema.safeParse(mark).success) kept[file] = mark as KaDraftMark;
  return kept;
});

const kaDraftsLegacy = objectFile<Record<string, KaDraftMark>>(
  '.temp/ka-drafts.json',
  (raw) => {
    const out: Record<string, KaDraftMark> = {};
    for (const [file, mark] of Object.entries(raw)) {
      if (kaDraftMarkSchema.safeParse(mark).success) out[toNFC(file)] = mark as KaDraftMark;
    }
    return out;
  },
  (marks) => Object.keys(marks).length,
);

// ─── Messaging protection ─────────────────────────────────────────────────────

const loginGuardSchema = z.object({ failures: z.number(), lastFailureAt: z.number(), day: z.string(), attemptsToday: z.number() });
const protectionStateSchema = z.object({ loginGuard: loginGuardSchema, unlimitedConversations: z.array(z.string()) });

export const emptyLoginGuard = (): LoginGuard => ({ failures: 0, lastFailureAt: 0, day: '', attemptsToday: 0 });

/** The state a stored value stands for: the guard filled up with defaults, foreign conversation ids dropped. */
export function normalizeProtectionState(raw: Record<string, unknown>): ProtectionState {
  const guard = isObject(raw.loginGuard) ? raw.loginGuard : {};
  return {
    loginGuard: { ...emptyLoginGuard(), ...(guard as Partial<LoginGuard>) },
    unlimitedConversations: Array.isArray(raw.unlimitedConversations) ? raw.unlimitedConversations.filter((c): c is string => typeof c === 'string') : [],
  };
}

const messagingProtectionLegacy = objectFile<ProtectionState>(
  '.temp/messaging-protection.json',
  (raw) => {
    const state = normalizeProtectionState(raw);
    return protectionStateSchema.safeParse(state).success ? state : null;
  },
  (s) => s.unlimitedConversations.length + 1,
);

// ─── Push ─────────────────────────────────────────────────────────────────────

const deferredSchema = z.array(z.object({ endpoint: z.string(), key: z.string(), msg: z.custom<DeferredPush['msg']>(isObject), queuedAt: z.string() }));
const subscriptionsSchema = z.array(z.custom<PushSubscriptionRecord>((v) => isObject(v) && typeof v.endpoint === 'string'));
const vapidSchema = z.object({ publicKey: z.string().min(1), privateKey: z.string().min(1) });

const pushDeferredLegacy = arrayFile<DeferredPush>('.push-deferred.json', (items) =>
  items.filter((item): item is DeferredPush => deferredSchema.safeParse([item]).success),
);

const pushSubscriptionsLegacy = arrayFile<PushSubscriptionRecord>('.push-subscriptions.json', (items) =>
  items.filter((item): item is PushSubscriptionRecord => isObject(item) && typeof item.endpoint === 'string'),
);

const pushVapidLegacy = objectFile<{ publicKey: string; privateKey: string }>(
  'push-vapid.json',
  (raw) => {
    const parsed = vapidSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  },
  () => 1,
);

// ─── Caches ───────────────────────────────────────────────────────────────────

const kaProfileSchema = z.custom<KaProfileSummary>(
  (v) => isObject(v) && typeof v.fetchedAt === 'string' && Array.isArray(v.badges),
);

const kaProfileLegacy = objectFile<KaProfileSummary>(
  '.temp/ka-profile.json',
  (raw) => (kaProfileSchema.safeParse(raw).success ? (raw as unknown as KaProfileSummary) : null),
  () => 1,
);

const isFieldsEntry = (v: unknown): v is CategoryFieldsEntry => isObject(v) && typeof v.fetched_at === 'string' && Array.isArray(v.fields);

const categoryFieldsSchema = z.custom<Record<string, CategoryFieldsEntry>>((v) => isObject(v) && Object.values(v).every(isFieldsEntry));

const categoryFieldsLegacy = objectFile<Record<string, CategoryFieldsEntry>>(
  '.temp/category-fields.json',
  (raw) => {
    // Null prototype: a category named like "__proto__" stays a plain key.
    const all: Record<string, CategoryFieldsEntry> = Object.create(null);
    for (const [category, entry] of Object.entries(raw)) if (isFieldsEntry(entry)) all[category] = entry;
    return all;
  },
  (all) => Object.keys(all).length,
);

// ─── Responder statistics ─────────────────────────────────────────────────────

const aiSentSchema = z.object({
  conversationId: z.string(),
  text: z.string(),
  sentAt: z.number(),
  kind: z.enum(['ai', 'approved', 'ooo']).optional(),
});

const aiStatsSchema = z.object({
  aiSentCount: z.number(),
  aiSentMessages: z.array(aiSentSchema),
  adGenerations: z.number(),
  adImageAnalyses: z.number(),
  oooSentCount: z.number(),
  oooActivatedAt: z.number(),
});

export const emptyAiStats = (): StatsData => ({ aiSentCount: 0, aiSentMessages: [], adGenerations: 0, adImageAnalyses: 0, oooSentCount: 0, oooActivatedAt: 0 });

const num = (...candidates: unknown[]): number => {
  const found = candidates.find((c) => typeof c === 'number' && Number.isFinite(c));
  return typeof found === 'number' ? found : 0;
};

/** Counters and send log of a stored value; the field names of the first versions are still understood. */
function normalizeAiStats(raw: Record<string, unknown>): StatsData {
  const sent = Array.isArray(raw.aiSentMessages) ? raw.aiSentMessages : [];
  return {
    aiSentCount: num(raw.aiSentCount, raw.sentCount),
    aiSentMessages: sent.filter((m): m is StatsData['aiSentMessages'][number] => aiSentSchema.safeParse(m).success),
    adGenerations: num(raw.adGenerations),
    adImageAnalyses: num(raw.adImageAnalyses, raw.imageAnalyses),
    oooSentCount: num(raw.oooSentCount),
    oooActivatedAt: num(raw.oooActivatedAt),
  };
}

const aiStatsLegacy = objectFile<StatsData>('.ai-stats.json', normalizeAiStats, (s) => s.aiSentMessages.length + 1);

/** The datasets of function data, caches and secrets, in registry order. */
export const FUNCTION_DATASETS: DatasetEntry<unknown>[] = [
  { name: 'publish-queue', scope: 'user', group: 'function', schema: queueSchema, version: 1, read: 'users', mode: 0o600, legacy: publishQueueLegacy },
  { name: 'publish-log', scope: 'global', group: 'function', schema: publishLogSchema, version: 1, read: 'server', mode: 0o600, legacy: publishLogLegacy },
  { name: 'pending-replacements', scope: 'user', group: 'function', schema: pendingReplacementsSchema, version: 1, read: 'users', mode: 0o600, legacy: pendingReplacementsLegacy },
  { name: 'ka-drafts', scope: 'user', group: 'function', schema: kaDraftsSchema, version: 1, read: 'users', mode: 0o600, legacy: kaDraftsLegacy },
  { name: 'messaging-protection', scope: 'user', group: 'function', schema: protectionStateSchema, version: 1, read: 'users', mode: 0o600, legacy: messagingProtectionLegacy },
  { name: 'push-deferred', scope: 'user', group: 'function', schema: deferredSchema, version: 1, read: 'server', mode: 0o600, legacy: pushDeferredLegacy },
  { name: 'push-subscriptions', scope: 'user', group: 'function', schema: subscriptionsSchema, version: 1, read: 'server', mode: 0o600, legacy: pushSubscriptionsLegacy },
  { name: 'push-vapid', scope: 'global', group: 'function', schema: vapidSchema, version: 1, read: 'server', mode: 0o600, legacy: pushVapidLegacy },
  { name: 'ka-profile', scope: 'user', group: 'function', schema: kaProfileSchema, version: 1, read: 'users', mode: 0o600, ttlMs: KA_PROFILE_TTL_MS, legacy: kaProfileLegacy },
  { name: 'category-fields', scope: 'user', group: 'function', schema: categoryFieldsSchema, version: 1, read: 'users', mode: 0o600, legacy: categoryFieldsLegacy },
  { name: 'ai-stats', scope: 'user', group: 'account', schema: aiStatsSchema, version: 1, read: 'users', mode: 0o600, legacy: aiStatsLegacy },
];
