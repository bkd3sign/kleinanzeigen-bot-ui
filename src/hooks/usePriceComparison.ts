'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import type { PriceComparisonResult } from '@/types/price-comparison';

export type PriceComparisonState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'done'; result: PriceComparisonResult };

const DEBOUNCE_MS = 800;
const MIN_TITLE_LENGTH = 3;
// Answers that will not change by asking again for another title: no session, refused, changed format.
const STICKY: PriceComparisonResult['status'][] = ['no-session', 'expired', 'blocked', 'format-changed'];

interface PriceComparisonInput {
  /** False while the price is hidden by the category's rules or the form is not ready. */
  enabled: boolean;
  title: string;
  category: string;
  attributes: Record<string, unknown>;
}

interface PriceRequestBody {
  title: string;
  category: string;
  special_attributes: Record<string, unknown>;
}

interface SharedRequest {
  promise: Promise<PriceComparisonResult>;
  controller: AbortController;
  users: number;
}

// Requests in flight by key: forms asking the same thing share one call; the call is aborted once nobody waits.
const inFlight = new Map<string, SharedRequest>();

function acquire(key: string, body: PriceRequestBody): SharedRequest {
  const existing = inFlight.get(key);
  if (existing) {
    existing.users++;
    return existing;
  }
  const controller = new AbortController();
  const shared: SharedRequest = {
    controller,
    users: 1,
    promise: api.post<PriceComparisonResult>('/api/ads/price-suggest', body, controller.signal).finally(() => {
      if (inFlight.get(key) === shared) inFlight.delete(key);
    }),
  };
  inFlight.set(key, shared);
  return shared;
}

function release(key: string, shared: SharedRequest): void {
  if (--shared.users > 0) return;
  shared.controller.abort();
  if (inFlight.get(key) === shared) inFlight.delete(key);
}

/**
 * Price comparison for the form: asks once category and title are set (debounced, one request per category + title +
 * attributes; a replaced request is aborted). Answers live for the form's lifetime; a refusal (403, no session) is
 * remembered so it is not retried on every title change. `loading` shows from the first change until the answer is in.
 */
export function usePriceComparison({ enabled, title, category, attributes }: PriceComparisonInput): PriceComparisonState {
  const trimmed = title.trim();
  const active = enabled && !!category && trimmed.length >= MIN_TITLE_LENGTH;
  const attributeKey = JSON.stringify(Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b)));
  const requestKey = `${category}\n${trimmed}\n${attributeKey}`;
  // The effect runs per request key only; the attributes it sends are the ones that key was made from.
  const attributesRef = useRef(attributes);
  attributesRef.current = attributes;
  const answers = useRef(new Map<string, PriceComparisonResult>());
  const refusal = useRef<PriceComparisonResult | null>(null);
  const [state, setState] = useState<PriceComparisonState>({ kind: 'idle' });

  useEffect(() => {
    if (!active) {
      setState({ kind: 'idle' });
      return;
    }
    const known = answers.current.get(requestKey) ?? refusal.current;
    if (known) {
      setState({ kind: 'done', result: known });
      return;
    }
    let live = true;
    let shared: SharedRequest | null = null;
    setState({ kind: 'loading' });
    const timer = setTimeout(() => {
      shared = acquire(requestKey, { title: trimmed, category, special_attributes: attributesRef.current });
      shared.promise
        .then((result) => {
          if (!live) return;
          if (result.status === 'ok' || result.status === 'no-data') answers.current.set(requestKey, result);
          if (STICKY.includes(result.status)) refusal.current = result;
          setState({ kind: 'done', result });
        })
        .catch(() => { if (live) setState({ kind: 'done', result: { status: 'unreachable' } }); });
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
      if (shared) release(requestKey, shared);
    };
  }, [active, requestKey, trimmed, category]);

  return state;
}
