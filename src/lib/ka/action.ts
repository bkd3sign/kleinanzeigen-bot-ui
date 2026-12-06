// One call of a Kleinanzeigen `_actions/<name>/` endpoint with the workspace's login (the same transport for
// every action: category suggestions, price comparison, fee check), through the messaging transport so the bot
// protection sees a real browser where one can be used.

import { kaSessionFetch } from '@/lib/messaging/gateway';
import { GatewayBlockedError } from '@/lib/messaging/protection';
import { kaSessionHeaders, loadSessionCookies } from './management-api';
import { isKaActionBlocked, startKaActionCooldown } from './action-cooldown';

const ACTIONS_URL = 'https://www.kleinanzeigen.de/_actions/';
const REQUEST_TIMEOUT_MS = 6000;

export type KaActionResult =
  /** `answer` is the parsed JSON; `undefined` when the body was not JSON. */
  | { status: 'ok'; answer: unknown }
  /** A bot job or the login window holds the browser: nothing was asked, no cooldown. Consumers treat it like `unreachable`. */
  | { status: 'busy' }
  | { status: 'no-session' | 'expired' | 'blocked' | 'unreachable' };

/** POST `body` to the action. Never throws. 401 = session expired; 403/429/HTML = refused (cooldown per workspace). */
export async function callKaAction(workspace: string, action: string, body: unknown): Promise<KaActionResult> {
  if (isKaActionBlocked(workspace)) return { status: 'blocked' };
  const cookies = loadSessionCookies(workspace);
  if (!cookies) return { status: 'no-session' };

  const url = `${ACTIONS_URL}${action}/`;
  const payload = JSON.stringify(body);
  let res: Response;
  try {
    res = await kaSessionFetch(workspace, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: payload,
      timeoutMs: REQUEST_TIMEOUT_MS,
    }) ?? await fetch(url, {
      method: 'POST',
      headers: { ...kaSessionHeaders(cookies), 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    if (!(err instanceof GatewayBlockedError)) return { status: 'unreachable' };
    if (err.reason === 'profile-busy') return { status: 'busy' };
    startKaActionCooldown(workspace, null);
    return { status: 'blocked' };
  }
  if (res.status === 401) return { status: 'expired' };
  // A login or block page answers 200 with HTML: a refusal, not a changed format.
  if (res.status === 403 || res.status === 429 || res.headers.get('content-type')?.includes('text/html')) {
    startKaActionCooldown(workspace, res.headers.get('retry-after'));
    return { status: 'blocked' };
  }
  if (!res.ok) return { status: 'unreachable' };

  try {
    return { status: 'ok', answer: JSON.parse(await res.text()) };
  } catch {
    return { status: 'ok', answer: undefined };
  }
}

const MAX_DECODE_DEPTH = 64;
// A Set, not an object: `{ __proto__: … }` would set a prototype, and inherited keys (toString) would read as unsafe.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Decode a devalue-style flat answer (entry 0 is the root, numbers inside objects/arrays are indices);
 * `undefined` when it is not an array or nests deeper than MAX_DECODE_DEPTH (a format break, never a stack overflow).
 * Keys that could reach the prototype chain are dropped.
 */
export function decodeFlatAnswer(flat: unknown): unknown {
  if (!Array.isArray(flat) || flat.length === 0) return undefined;
  const memo = new Map<number, unknown>();
  let tooDeep = false;
  const hydrate = (index: unknown, depth: number): unknown => {
    if (typeof index !== 'number' || index < 0) return undefined;
    if (memo.has(index)) return memo.get(index);
    const value: unknown = flat[index];
    if (value === null || typeof value !== 'object') return value;
    if (depth >= MAX_DECODE_DEPTH) {
      tooDeep = true;
      return undefined;
    }
    if (Array.isArray(value)) {
      if (typeof value[0] === 'string') return null; // tagged values (Date, Set) carry no catalog data
      const list: unknown[] = [];
      memo.set(index, list);
      for (const item of value) list.push(hydrate(item, depth + 1));
      return list;
    }
    const record: Record<string, unknown> = {};
    memo.set(index, record);
    for (const [key, item] of Object.entries(value)) {
      if (!UNSAFE_KEYS.has(key)) record[key] = hydrate(item, depth + 1);
    }
    return record;
  };
  const root = hydrate(0, 0);
  return tooDeep ? undefined : root;
}
