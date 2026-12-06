import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FeeNotice } from '@/lib/ads/fee-rules';

interface Pending {
  body: { category: string; price: number | null; file?: string };
  signal: AbortSignal;
  resolve(value: { notice: FeeNotice | null }): void;
  reject(err: Error): void;
}
const { calls } = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('@/lib/api/client', () => ({
  api: {
    post: (_url: string, body: Pending['body'], signal: AbortSignal) => {
      const { promise, resolve, reject } = Promise.withResolvers();
      (calls as Pending[]).push({ body, signal, resolve, reject });
      return promise;
    },
  },
}));

import { FEE_CHECK_DELAY_MS, useFeeCheck } from '../useFeeCheck';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const pending = calls as Pending[];
const notice = (price: string): FeeNotice => ({ reason: 'price', price, text: 'kostet', source: 'ka', approximate: false });

type Input = Parameters<typeof useFeeCheck>[0];
let root: Root;
let host: HTMLElement;
let seen: FeeNotice | null;
function Probe(input: Input) { seen = useFeeCheck(input); return null; }
const render = (input: Input) => act(async () => { root.render(<Probe {...input} />); });
const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
const settle = (index: number, value: { notice: FeeNotice | null }) => act(async () => { pending[index].resolve(value); });

beforeEach(() => {
  vi.useFakeTimers();
  pending.length = 0;
  seen = null;
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.useRealTimers();
});

describe('useFeeCheck', () => {
  it('asks 500 ms after the last change, once, with the latest values', async () => {
    await render({ category: '210/216', price: 100 });
    await wait(FEE_CHECK_DELAY_MS - 1);
    expect(pending).toHaveLength(0);
    await render({ category: '210/216', price: 35_000, file: 'ads/a.yaml' });
    await wait(FEE_CHECK_DELAY_MS - 1);
    expect(pending).toHaveLength(0);
    await wait(1);
    expect(pending).toHaveLength(1);
    expect(pending[0].body).toEqual({ category: '210/216', price: 35_000, file: 'ads/a.yaml' });
  });

  it('shows the answer of the current input, null while checking', async () => {
    await render({ category: '210/216', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS);
    expect(seen).toBeNull();
    await settle(0, { notice: notice('9,99 €') });
    expect(seen).toMatchObject({ price: '9,99 €' });
  });

  it('discards the answer of an older input and aborts its request', async () => {
    await render({ category: '210/216', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS);
    await render({ category: '210/216', price: 40_000 });
    expect(pending[0].signal.aborted).toBe(true);
    await wait(FEE_CHECK_DELAY_MS);
    expect(pending).toHaveLength(2);
    // the first request answers late: it must not show, and must not replace the pending state
    await settle(0, { notice: notice('1,11 €') });
    expect(seen).toBeNull();
    await settle(1, { notice: notice('9,99 €') });
    expect(seen).toMatchObject({ price: '9,99 €' });
  });

  it('shows nothing for an input that has no answer yet, also right after a change', async () => {
    await render({ category: '210/216', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS);
    await settle(0, { notice: notice('9,99 €') });
    await render({ category: '210/216', price: 100 });
    expect(seen).toBeNull();
  });

  it('aborts the request on unmount and never calls when unmounted before the delay', async () => {
    await render({ category: '210/216', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS);
    await act(async () => { root.unmount(); });
    expect(pending[0].signal.aborted).toBe(true);

    root = createRoot(host);
    await render({ category: '210/216', price: 41_000 });
    await act(async () => { root.unmount(); });
    await wait(FEE_CHECK_DELAY_MS * 2);
    expect(pending).toHaveLength(1);
    root = createRoot(host);
  });

  it('does not ask without a category (a template or an empty form)', async () => {
    await render({ category: '', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS * 2);
    expect(pending).toHaveLength(0);
    expect(seen).toBeNull();
  });

  it('shows nothing when the check fails', async () => {
    await render({ category: '210/216', price: 35_000 });
    await wait(FEE_CHECK_DELAY_MS);
    await act(async () => { pending[0].reject(new Error('offline')); });
    expect(seen).toBeNull();
  });
});
