// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { GatewayBlockedError } from '@/lib/messaging/protection';

// The messaging transport: null = no usable session, so the action falls back to Node with the saved cookies.
const transport = vi.hoisted(() => ({ kaSessionFetch: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => transport);

import { callKaAction, decodeFlatAnswer } from '../action';
import { KA_ACTION_COOLDOWN_MS, clearKaActionCooldown } from '../action-cooldown';
import { fetchKaSuggestions } from '../suggestions';
import { fetchPriceComparison } from '../price';
import { writeSessionFile } from '../management-api';

let workspace: string;
beforeEach(() => {
  vi.useFakeTimers();
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-action-'));
  writeSessionFile(workspace, 'access_token=SECRET', 1);
  transport.kaSessionFetch.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(workspace, { recursive: true, force: true });
});

const reply = (init: ResponseInit & { body?: string } = {}) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(init.body ?? '{}', init));

describe('callKaAction through the session transport', () => {
  it('posts through the transport and asks Node directly only without a usable session', async () => {
    const node = reply({ status: 500 });
    transport.kaSessionFetch.mockResolvedValue(new Response('{"a":1}', { status: 200 }));
    expect(await callKaAction(workspace, 'x', { q: 1 })).toEqual({ status: 'ok', answer: { a: 1 } });
    expect(transport.kaSessionFetch).toHaveBeenCalledWith(workspace, expect.stringContaining('/_actions/x/'), expect.objectContaining({ method: 'POST', body: '{"q":1}' }));
    expect(node).not.toHaveBeenCalled();
  });

  it('a refusal no browser could repeat is blocked and starts the cooldown', async () => {
    transport.kaSessionFetch.mockRejectedValue(new GatewayBlockedError('refused'));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
    expect(transport.kaSessionFetch).toHaveBeenCalledTimes(1);
  });

  it('a served www request ends the refusal cooldown: the next action call reaches the transport', async () => {
    transport.kaSessionFetch.mockRejectedValueOnce(new GatewayBlockedError('refused'));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
    expect(transport.kaSessionFetch).toHaveBeenCalledTimes(1);
    clearKaActionCooldown(workspace); // what the gateway's kaSessionFetch does on a www 2xx
    transport.kaSessionFetch.mockResolvedValueOnce(new Response('{"a":1}', { status: 200 }));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'ok', answer: { a: 1 } });
    expect(transport.kaSessionFetch).toHaveBeenCalledTimes(2);
  });

  it('a busy profile (bot or login window) is busy: no cooldown, the next call asks again', async () => {
    transport.kaSessionFetch.mockRejectedValueOnce(new GatewayBlockedError('profile-busy', 'bot'));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'busy' });
    transport.kaSessionFetch.mockResolvedValueOnce(new Response('{"a":1}', { status: 200 }));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'ok', answer: { a: 1 } });
    expect(transport.kaSessionFetch).toHaveBeenCalledTimes(2);
  });

  it('consumers treat busy like unreachable', async () => {
    transport.kaSessionFetch.mockRejectedValue(new GatewayBlockedError('profile-busy', 'login-window'));
    expect(await fetchKaSuggestions(workspace, 'Sofa')).toEqual({ status: 'unreachable' });
    expect(await fetchPriceComparison(workspace, { title: 'Sofa', categoryId: 1, attributes: [] } as never)).toEqual({ status: 'unreachable' });
  });
});

describe('callKaAction', () => {
  it.each([403, 429])('%i is blocked', async (status) => {
    reply({ status });
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
  });

  it('a second call within the cooldown makes no request', async () => {
    const spy = reply({ status: 429 });
    await callKaAction(workspace, 'x', {});
    vi.advanceTimersByTime(KA_ACTION_COOLDOWN_MS - 1000);
    expect(await callKaAction(workspace, 'other-action', {})).toEqual({ status: 'blocked' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('after the cooldown it asks again', async () => {
    const spy = reply({ status: 403 });
    await callKaAction(workspace, 'x', {});
    vi.advanceTimersByTime(KA_ACTION_COOLDOWN_MS + 1000);
    spy.mockImplementation(async () => new Response('{"a":1}'));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'ok', answer: { a: 1 } });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('a longer Retry-After extends the cooldown', async () => {
    const spy = reply({ status: 429, headers: { 'Retry-After': String(KA_ACTION_COOLDOWN_MS / 1000 + 600) } });
    await callKaAction(workspace, 'x', {});
    vi.advanceTimersByTime(KA_ACTION_COOLDOWN_MS + 1000);
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('the cooldown belongs to the workspace', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-action-'));
    writeSessionFile(other, 'access_token=OTHER', 2);
    const spy = reply({ status: 403 });
    await callKaAction(workspace, 'x', {});
    spy.mockImplementation(async () => new Response('{}'));
    expect((await callKaAction(other, 'x', {})).status).toBe('ok');
    fs.rmSync(other, { recursive: true, force: true });
  });

  it('an HTML answer (login or block page) is blocked, not a changed format', async () => {
    reply({ status: 200, body: '<html></html>', headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'blocked' });
  });

  it('401 expired and 500 unreachable do not start a cooldown', async () => {
    const spy = reply({ status: 401 });
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'expired' });
    spy.mockImplementation(async () => new Response('', { status: 500 }));
    expect(await callKaAction(workspace, 'x', {})).toEqual({ status: 'unreachable' });
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe('decodeFlatAnswer hardening', () => {
  it('a deeply nested chain does not throw and counts as a format break', () => {
    const chain = Array.from({ length: 5000 }, (_, i) => [i + 1]);
    chain.push([] as never);
    expect(() => decodeFlatAnswer(chain)).not.toThrow();
    expect(decodeFlatAnswer(chain)).toBeUndefined();
  });

  it('a __proto__ key does not change the prototype', () => {
    const flat = JSON.parse('[{"__proto__":1,"a":2},{"polluted":true},"x"]') as unknown[];
    const decoded = decodeFlatAnswer(flat) as Record<string, unknown>;
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(decoded.polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(decoded.a).toBe('x');
  });

  it('constructor and prototype keys are skipped too', () => {
    const flat = JSON.parse('[{"constructor":1,"prototype":1,"b":2},"x","y"]') as unknown[];
    expect(Object.keys(decodeFlatAnswer(flat) as object)).toEqual(['b']);
  });

  it('the fetches keep their never-throws contract on such an answer', async () => {
    const chain = Array.from({ length: 5000 }, (_, i) => [i + 1]);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(chain)));
    expect(await fetchKaSuggestions(workspace, 'x')).toEqual({ status: 'format-changed' });
    expect(await fetchPriceComparison(workspace, { title: 'x', categoryId: 1, attributes: {} })).toEqual({ status: 'format-changed' });
  });
});
