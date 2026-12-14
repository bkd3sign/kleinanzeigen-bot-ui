import fs from 'fs';
import path from 'path';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { consumerGoodsLimit } from '@/lib/ads/quota-view';
import { reasonOf } from '@/lib/log/reason';
import { generalQuotaSnapshot } from '@/lib/stats/quota';
import { sendPush } from './send';
import { atomicWritePrivate, readSubscriptions } from './store';
import type { PushMessage, PushSubscriptionRecord, QuotaWarn } from './types';
import { DEFAULT_QUOTA_WARN } from './types';
import { isPushDisabled } from './vapid';

// Warns a device once when the used share of the free-ads quota reaches the percent it chose (default: off). The share is the combined general bucket
// (goods + vehicle parts) of the same snapshot the publish quota brake uses. What a device was told lives per endpoint in one file: the usage falling
// below the percent re-arms the warning, a repeated sync alone never warns again.

const MEMORY_FILE = '.push-quota-warn.json';
const memoryFile = (ws: string): string => path.join(ws, MEMORY_FILE);

/** endpoint -> the percent the device was already told about. */
type Memory = Record<string, number>;

function readMemory(ws: string): Memory {
  try {
    const parsed = JSON.parse(fs.readFileSync(memoryFile(ws), 'utf-8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Memory) : {};
  } catch {
    return {};
  }
}

function writeMemory(ws: string, memory: Memory): void {
  if (Object.keys(memory).length === 0) fs.rmSync(memoryFile(ws), { force: true });
  else atomicWritePrivate(memoryFile(ws), JSON.stringify(memory, null, 2));
}

export interface QuotaUsage { used: number; limit: number; price: string | null }

/** The general free-ads usage (the quota brake's snapshot) with the price of an extra ad; null while the numbers are unknown or stale. */
export function quotaUsageOf(ws: string): QuotaUsage | null {
  const snapshot = generalQuotaSnapshot(ws);
  if (!snapshot || snapshot.limit <= 0) return null;
  const catalog = loadCatAttrsData();
  return { used: snapshot.used, limit: snapshot.limit, price: (catalog ? consumerGoodsLimit(catalog)?.price : null) ?? null };
}

/** Integer maths: 89/100 and 90/100 must not float into each other. */
export const reachesShare = (usage: Pick<QuotaUsage, 'used' | 'limit'>, share: number): boolean => usage.used * 100 >= usage.limit * share;

function messageFor(ws: string, usage: QuotaUsage, percent: number): PushMessage {
  const full = usage.used >= usage.limit;
  const title = full ? 'Kontingent voll' : 'Kontingent';
  const body = full
    ? `${usage.used} von ${usage.limit}${usage.price ? ` – neue Anzeigen kosten ${usage.price}.` : ' genutzt.'}`
    : `${usage.used} von ${usage.limit} kostenlosen Anzeigen genutzt.`;
  return {
    type: 'quota_warning', title, body, url: '/dashboard', tag: 'quota-warning',
    deferKey: 'quota-warn', deferCheck: { kind: 'quota-warn', workspace: path.resolve(ws), threshold: percent },
  };
}

const settingOf = (r: PushSubscriptionRecord): QuotaWarn => r.quota_warn ?? DEFAULT_QUOTA_WARN;

/**
 * Called when a sync stored new quota numbers: tells each device once when its chosen percent was just reached. Inside a device's quiet window the push
 * is deferred like the other deferrable ones. It is its own opt-in, so at 100 % it also goes out next to the quota stop push of the publish protection.
 * Never throws.
 */
export async function checkQuotaWarning(ws: string): Promise<void> {
  try {
    if (isPushDisabled()) return;
    const devices = readSubscriptions(ws);
    const memory = readMemory(ws);
    const before = JSON.stringify(memory);
    for (const endpoint of Object.keys(memory)) {
      if (!devices.some((d) => d.endpoint === endpoint && settingOf(d).enabled)) delete memory[endpoint];
    }
    const wanting = devices.filter((d) => settingOf(d).enabled);
    const usage = wanting.length > 0 ? quotaUsageOf(ws) : null;
    if (usage) {
      const toSend: PushSubscriptionRecord[] = [];
      for (const device of wanting) {
        const { percent } = settingOf(device);
        if (!reachesShare(usage, percent)) { delete memory[device.endpoint]; continue; }
        if (memory[device.endpoint] === percent) continue;
        // Saved before sending: an overlapping sync must not warn twice.
        memory[device.endpoint] = percent;
        toSend.push(device);
      }
      if (JSON.stringify(memory) !== before) writeMemory(ws, memory);
      for (const device of toSend) await sendPush(ws, messageFor(ws, usage, settingOf(device).percent), { endpoint: device.endpoint });
      return;
    }
    if (JSON.stringify(memory) !== before) writeMemory(ws, memory);
  } catch (err) {
    console.warn('[push] quota warning:', reasonOf(err));
  }
}
