// The only place that talks HTTP to the AI provider (OpenAI-compatible /chat/completions). Every caller gets a mapped result: content, or a
// failure reason with one German message (see messages.ts). Retries once for 429/5xx/timeout/network, never for 401/402; refused photos are resent without photos;
// a capped answer that a reasoning model spent entirely on thinking is asked again once with room for it.

import { setTimeout as sleep } from 'node:timers/promises';

import { budgetRemainingMs, budgetSpent, type AiBudget } from './budget';
import type { AiFailureReason } from './messages';

export const AI_CALL_TIMEOUT_MS = 60_000;
const RETRY_DELAY_MS = 1500;
/** Shortest attempt worth starting; short per-attempt timeouts (tests, quick calls) scale it to a quarter of theirs. */
const MIN_ATTEMPT_MS = 5_000;
// Reasoning tokens count against max_tokens (OpenRouter): room added when a reasoning model used up the cap before writing.
const REASONING_HEADROOM_TOKENS = 4000;

export interface AiConnection {
  baseUrl: string;
  apiKey: string;
  referer?: string;
  appName?: string;
}

/** Connection plus the models the app uses: text model and, for photos, the vision model. */
export interface AiCallConfig extends AiConnection {
  model: string;
  visionModel?: string;
}

export type AiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface AiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | AiContentPart[];
}

export interface AiRequest {
  model: string;
  messages: AiMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  /** Per attempt; the whole call (retry included) stays under twice this. */
  timeoutMs?: number;
  retryDelayMs?: number;
  /** Shared per-request budget: attempts are cut to what is left, nothing starts once it is spent. */
  budget?: AiBudget;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
}

export type AiResult =
  | { ok: true; content: string; usage: AiUsage; withoutPhotos: boolean }
  | { ok: false; reason: AiFailureReason };

type Attempt =
  | { ok: true; content: string; usage: AiUsage }
  | { ok: false; reason: AiFailureReason; retryable: boolean; imagesRefused: boolean; detail: string };

interface ChatResponse {
  choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

interface ErrorResponse {
  error?: { message?: unknown };
}

function failed(reason: AiFailureReason, retryable = false, imagesRefused = false, detail = ''): Attempt {
  return { ok: false, reason, retryable, imagesRefused, detail };
}

function hasImages(messages: AiMessage[]): boolean {
  return messages.some((m) => Array.isArray(m.content) && m.content.some((p) => p.type === 'image_url'));
}

function withoutImages(messages: AiMessage[]): AiMessage[] {
  return messages.map((m) =>
    Array.isArray(m.content)
      ? { ...m, content: m.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n') }
      : m,
  );
}

function providerMessage(text: string): string {
  try {
    const parsed: ErrorResponse | null = JSON.parse(text);
    const message = parsed?.error?.message;
    return typeof message === 'string' ? message : '';
  } catch {
    return '';
  }
}

function classify(status: number, message: string): Attempt {
  const detail = `HTTP ${status}${message ? `: ${message.slice(0, 200)}` : ''}`;
  if (/content policy/i.test(message)) return failed('image-blocked', false, true, detail);
  if (status === 402) return failed('limit', false, false, detail);
  if (status === 401 || status === 403) return failed('auth', false, false, detail);
  if (status === 404 && /guardrail|data policy|no endpoints/i.test(message)) return failed('model-unavailable', false, false, detail);
  if (status === 429) return failed('rate', true, false, detail);
  if (status >= 500) return failed('server', true, false, detail);
  return failed('server', false, false, detail);
}

async function attempt(conn: AiConnection, body: Record<string, unknown>, timeoutMs: number): Promise<Attempt> {
  let resp: Response;
  try {
    resp = await fetch(`${conn.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conn.apiKey}`,
        'Content-Type': 'application/json',
        ...(conn.referer ? { 'HTTP-Referer': conn.referer } : {}),
        ...(conn.appName ? { 'X-Title': conn.appName } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return failed(timedOut ? 'timeout' : 'network', true, false, err instanceof Error ? err.message : '');
  }

  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    return classify(resp.status, providerMessage(text));
  }

  let data: ChatResponse;
  try {
    data = await resp.json();
  } catch {
    return failed('network', true, false, 'unreadable response body');
  }
  const raw = data.choices?.[0]?.message?.content;
  const content = typeof raw === 'string' ? raw : '';
  if (!content.trim()) {
    // Cut at the token cap with nothing written: the model spent the whole budget reasoning.
    if (data.choices?.[0]?.finish_reason === 'length') return failed('reasoning-limit', false, false, 'token cap used up before any answer');
    console.warn(`[ai] ${String(body.model)} returned an empty answer`);
    return failed('empty');
  }
  return {
    ok: true,
    content,
    usage: { promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0 },
  };
}

export async function aiChat(conn: AiConnection, req: AiRequest): Promise<AiResult> {
  const timeoutMs = req.timeoutMs ?? AI_CALL_TIMEOUT_MS;
  const retryDelay = req.retryDelayMs ?? RETRY_DELAY_MS;
  if (budgetSpent(req.budget)) return { ok: false, reason: 'timeout' };
  const deadline = Date.now() + Math.min(timeoutMs * 2, budgetRemainingMs(req.budget));
  const minAttempt = Math.min(MIN_ATTEMPT_MS, timeoutMs / 4);
  // Another attempt only when, after the wait, enough time is left for it to get an answer.
  const roomFor = (wait: number) => deadline - Date.now() - wait >= minAttempt;
  let messages = req.messages;
  let maxTokens = req.maxTokens;
  let withoutPhotos = false;
  let retried = false;

  for (;;) {
    const result = await attempt(
      conn,
      {
        model: req.model,
        messages,
        ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
        ...(req.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      },
      Math.max(1, Math.min(timeoutMs, deadline - Date.now())),
    );
    if (result.ok) return { ok: true, content: result.content, usage: result.usage, withoutPhotos };
    if (result.imagesRefused && !withoutPhotos && hasImages(messages)) {
      messages = withoutImages(messages);
      withoutPhotos = true;
      continue;
    }
    if (result.reason === 'reasoning-limit' && req.maxTokens !== undefined && maxTokens === req.maxTokens && roomFor(0)) {
      maxTokens = req.maxTokens + REASONING_HEADROOM_TOKENS;
      continue;
    }
    if (result.retryable && !retried && roomFor(retryDelay)) {
      retried = true;
      if (retryDelay > 0) await sleep(retryDelay);
      continue;
    }
    console.warn(`[ai] ${req.model} failed (${result.reason})${result.detail ? `: ${result.detail}` : ''}`);
    return { ok: false, reason: result.reason };
  }
}

export interface AiDefaults {
  base_url: string;
  model: string;
  model_vision: string;
}

/** Connection and models from the `ai:` config section (ai.* overrides, then env key, then defaults). */
export function aiCallConfig(aiConfig: Record<string, string>, defaults: AiDefaults): AiCallConfig {
  return {
    baseUrl: aiConfig.base_url ?? defaults.base_url,
    apiKey: aiConfig.api_key ?? process.env.OPENROUTER_API_KEY ?? '',
    model: aiConfig.model ?? defaults.model,
    visionModel: aiConfig.model_vision ?? defaults.model_vision,
    referer: aiConfig.referer ? String(aiConfig.referer) : undefined,
    appName: aiConfig.app_name ? String(aiConfig.app_name) : undefined,
  };
}
