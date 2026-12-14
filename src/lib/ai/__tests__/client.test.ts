// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { aiChat, type AiMessage } from '../client';
import { AI_FAILURE_MESSAGES, type AiFailureReason } from '../messages';
import { createAiBudget } from '../budget';

const conn = { baseUrl: 'https://ai.example.invalid/v1', apiKey: 'k' };
const text: AiMessage[] = [{ role: 'user', content: 'hallo' }];
const withPhoto: AiMessage[] = [
  { role: 'user', content: [{ type: 'text', text: 'Was ist das?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAA' } }] },
];
const call = (messages = text) => aiChat(conn, { model: 'm', messages, retryDelayMs: 0 });

const answer = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
const failure = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });
const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });

afterEach(() => vi.restoreAllMocks());

describe('aiChat', () => {
  it('maps 401, 402, 429, 500, timeout and network errors to their reason', async () => {
    const cases: Array<[() => Response | Promise<Response>, AiFailureReason]> = [
      [() => failure(401, 'bad key'), 'auth'],
      [() => failure(403, 'forbidden'), 'auth'],
      [() => failure(402, 'weekly limit'), 'limit'],
      [() => failure(429, 'slow down'), 'rate'],
      [() => failure(500, 'boom'), 'server'],
      [() => { throw timeout(); }, 'timeout'],
      [() => { throw new TypeError('fetch failed'); }, 'network'],
      [() => answer(''), 'empty'],
    ];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [respond, reason] of cases) {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
      expect(await call()).toEqual({ ok: false, reason });
      vi.restoreAllMocks();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    }
  });

  it('each reason has one German message', () => {
    const reasons: AiFailureReason[] = ['limit', 'auth', 'rate', 'timeout', 'server', 'empty', 'network', 'image-blocked', 'model-unavailable', 'reasoning-limit'];
    for (const reason of reasons) expect(AI_FAILURE_MESSAGES[reason]).toMatch(/\S{3}/);
    expect(AI_FAILURE_MESSAGES.limit).toBe('KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen');
    expect(AI_FAILURE_MESSAGES.auth).toBe('KI-Schlüssel ungültig – in den Einstellungen prüfen');
    expect(AI_FAILURE_MESSAGES.rate).toBe('KI ist gerade ausgelastet – gleich nochmal versuchen');
    for (const r of ['timeout', 'server', 'network'] as const) expect(AI_FAILURE_MESSAGES[r]).toBe('KI nicht erreichbar');
  });

  it('returns content and usage on success', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer('42'));
    expect(await call()).toEqual({ ok: true, content: '42', usage: { promptTokens: 3, completionTokens: 1 }, withoutPhotos: false });
  });

  it('one retry only for 429/5xx/timeout, never for 401/402', async () => {
    for (const [status, calls] of [[401, 1], [402, 1], [429, 2], [503, 2]] as const) {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => failure(status, 'x'));
      await call();
      expect(spy, `status ${status}`).toHaveBeenCalledTimes(calls);
      vi.restoreAllMocks();
    }
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw timeout(); });
    const started = Date.now();
    expect(await call()).toEqual({ ok: false, reason: 'timeout' });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('recovers when the retry succeeds', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => failure(429, 'slow down'))
      .mockImplementationOnce(async () => answer('ok'));
    expect(await call()).toMatchObject({ ok: true, content: 'ok' });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('keeps the whole call under twice the per-attempt timeout', async () => {
    // The provider never answers: the fetch only ends when the call's own signal aborts it.
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }));
    const started = Date.now();
    expect(await aiChat(conn, { model: 'm', messages: text, timeoutMs: 100, retryDelayMs: 50 })).toEqual({ ok: false, reason: 'timeout' });
    const elapsed = Date.now() - started;
    expect(spy).toHaveBeenCalledTimes(2);
    expect(elapsed).toBeGreaterThanOrEqual(190);
    // Without the cap the call would take 100 + 50 + 100 = 250 ms.
    expect(elapsed).toBeLessThan(235);
  });

  it('cuts the attempt to what the request budget has left', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }));
    const started = Date.now();
    const budget = createAiBudget(80);
    // retryDelayMs above 0: abort timers can fire a tick before the budget ends, which must not buy a 1 ms retry.
    expect(await aiChat(conn, { model: 'm', messages: text, timeoutMs: 5000, retryDelayMs: 50, budget })).toEqual({ ok: false, reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(400);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('starts no call once the budget is spent', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await aiChat(conn, { model: 'm', messages: text, budget: createAiBudget(0) })).toEqual({ ok: false, reason: 'timeout' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('logs one warning per failed call with status and provider message, never key or request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => failure(503, 'upstream down'));
    await aiChat({ ...conn, apiKey: 'sk-secret' }, { model: 'm', messages: [{ role: 'user', content: 'geheimer Prompt' }], retryDelayMs: 0 });
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain('503');
    expect(line).toContain('server');
    expect(line).toContain('upstream down');
    expect(line).not.toContain('sk-secret');
    expect(line).not.toContain('geheimer Prompt');
  });

  it('photos blocked by the provider are sent again without photos', async () => {
    const bodies: Array<{ messages: AiMessage[] }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return bodies.length === 1
        ? failure(502, 'Image processing blocked due to content policy violation.')
        : answer('Hemd');
    });
    const result = await call(withPhoto);
    expect(result).toMatchObject({ ok: true, content: 'Hemd', withoutPhotos: true });
    expect(bodies).toHaveLength(2);
    expect(bodies[1].messages[0].content).toBe('Was ist das?');
  });

  it('reports image-blocked when there are no photos to drop', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => failure(502, 'blocked due to content policy'));
    expect(await call()).toEqual({ ok: false, reason: 'image-blocked' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('model blocked by the account\'s data policy', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      failure(404, '0 endpoints out of 1 requested are available matching your guardrail restrictions and data policy'));
    expect(await call()).toEqual({ ok: false, reason: 'model-unavailable' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('sends json mode, temperature and token cap only when asked', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return answer('{}');
    });
    await aiChat(conn, { model: 'm', messages: text });
    await aiChat(conn, { model: 'm', messages: text, temperature: 0, jsonMode: true, maxTokens: 300 });
    expect(bodies[0]).not.toHaveProperty('temperature');
    expect(bodies[0]).not.toHaveProperty('max_tokens');
    expect(bodies[0]).not.toHaveProperty('response_format');
    expect(bodies[1]).toMatchObject({ temperature: 0, max_tokens: 300, response_format: { type: 'json_object' } });
  });

  it('a reasoning model that used the whole token cap for thinking is asked once more with room for it', async () => {
    const cutOff = () => new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }));
    const bodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return cutOff(); })
      .mockImplementationOnce(async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return answer('Gern, heute ab 18 Uhr.'); });
    expect(await aiChat(conn, { model: 'm', messages: text, maxTokens: 300, retryDelayMs: 0 })).toMatchObject({ ok: true, content: 'Gern, heute ab 18 Uhr.' });
    expect(bodies.map((b) => b.max_tokens)).toEqual([300, 4300]);
  });

  it('reports reasoning-limit when the larger budget is used up too, or when there was no cap to raise', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const cutOff = async () => new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }));
    const capped = vi.spyOn(globalThis, 'fetch').mockImplementation(cutOff);
    expect(await aiChat(conn, { model: 'm', messages: text, maxTokens: 300, retryDelayMs: 0 })).toEqual({ ok: false, reason: 'reasoning-limit' });
    expect(capped).toHaveBeenCalledTimes(2);
    capped.mockClear();
    expect(await call()).toEqual({ ok: false, reason: 'reasoning-limit' });
    expect(capped).toHaveBeenCalledTimes(1);
    expect(AI_FAILURE_MESSAGES['reasoning-limit']).toContain('Modell ohne Denkmodus');
  });

  describe('starts another attempt only when a useful one still fits', () => {
    // Fixed clock: each mocked call moves "now" to the given offset, so the room left is exact, not timer-dependent.
    const T0 = new Date('2026-12-14T10:00:00Z').getTime();
    const callsUntil = (...offsets: number[]) => {
      let n = 0;
      return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        vi.setSystemTime(T0 + offsets[Math.min(n++, offsets.length - 1)]);
        return failure(503, 'x');
      });
    };
    afterEach(() => vi.useRealTimers());

    it('skips the retry when less than 5 s would be left after the wait', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const budget = createAiBudget(10_000);
      // Fails at 5.0 s: 10 s − 5.0 s − 10 ms wait leaves 4.99 s, under the 5 s minimum.
      const spy = callsUntil(5_000);
      expect(await aiChat(conn, { model: 'm', messages: text, retryDelayMs: 10, budget })).toEqual({ ok: false, reason: 'server' });
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('still retries once when 5 s or more are left', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const budget = createAiBudget(10_000);
      // Fails at 4.9 s: 5.09 s are left after the wait.
      const spy = callsUntil(4_900, 9_000);
      await aiChat(conn, { model: 'm', messages: text, retryDelayMs: 10, budget });
      expect(spy).toHaveBeenCalledTimes(2);
    });

    it('does not ask a reasoning model again without room for an answer', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const budget = createAiBudget(10_000);
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        vi.setSystemTime(T0 + 6_000);
        return new Response(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'length' }] }));
      });
      expect(await aiChat(conn, { model: 'm', messages: text, maxTokens: 300, retryDelayMs: 0, budget })).toEqual({ ok: false, reason: 'reasoning-limit' });
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });
});
