import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import phone from '@/lib/ka/__tests__/fixtures/price-phone.json';
import { comparisonOf } from '@/lib/ka/__tests__/fixtures/price-fixtures';
import type { PriceComparisonResult } from '@/types/price-comparison';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { post } }));

import { usePriceComparison, type PriceComparisonState } from '../usePriceComparison';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ok: PriceComparisonResult = { status: 'ok', comparison: comparisonOf(phone.answer) };
let root: Root;
let host: HTMLElement;
let latest: PriceComparisonState[];

function Probe({ title, index = 0 }: { title: string; index?: number }) {
  latest[index] = usePriceComparison({ enabled: true, title, category: '161/173/apple', attributes: { art_s: 'apple' } });
  return null;
}

const render = (ui: React.ReactNode) => act(async () => { root.render(ui); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  latest = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('usePriceComparison', () => {
  it('asks once after the debounce and shows loading meanwhile', async () => {
    post.mockResolvedValue(ok);
    await render(<Probe title="Smartphone 1" />);
    expect(latest[0].kind).toBe('loading');
    expect(post).not.toHaveBeenCalled();
    await wait(900);
    expect(post).toHaveBeenCalledTimes(1);
    expect(latest[0]).toEqual({ kind: 'done', result: ok });
  });

  it('aborts the request of a title that was replaced while it was in flight', async () => {
    const signals: AbortSignal[] = [];
    post.mockImplementation((_url: string, _body: unknown, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise(() => {});
    });
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    await render(<Probe title="Smartphone 12" />);
    expect(signals[0].aborted).toBe(true);
    await wait(900);
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);
  });

  it('two forms asking the same thing share one request in flight', async () => {
    const pending = Promise.withResolvers<PriceComparisonResult>();
    post.mockReturnValue(pending.promise);
    await render(<><Probe title="Smartphone 1" index={0} /><Probe title="Smartphone 1" index={1} /></>);
    await wait(900);
    expect(post).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(ok); });
    expect(latest[0]).toEqual({ kind: 'done', result: ok });
    expect(latest[1]).toEqual({ kind: 'done', result: ok });
  });

  it('a refusal is remembered for the form: no retry on the next title', async () => {
    post.mockResolvedValue({ status: 'blocked' });
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    await render(<Probe title="Smartphone 12" />);
    await wait(900);
    expect(post).toHaveBeenCalledTimes(1);
    expect(latest[0]).toEqual({ kind: 'done', result: { status: 'blocked' } });
  });

  it('no data is not a refusal: the next title asks again', async () => {
    post.mockResolvedValue({ status: 'no-data' });
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    expect(latest[0]).toEqual({ kind: 'done', result: { status: 'no-data' } });
    await render(<Probe title="Smartphone 12" />);
    await wait(900);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('an unreachable answer is retried with the next title', async () => {
    post.mockResolvedValue({ status: 'unreachable' });
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    await render(<Probe title="Smartphone 12" />);
    await wait(900);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('answers of one form are not reused by the next one opened (Stand beim Öffnen)', async () => {
    post.mockResolvedValue(ok);
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('going back to an earlier title inside the same form asks nothing', async () => {
    post.mockResolvedValue(ok);
    await render(<Probe title="Smartphone 1" />);
    await wait(900);
    await render(<Probe title="Smartphone 12" />);
    await wait(900);
    await render(<Probe title="Smartphone 1" />);
    expect(post).toHaveBeenCalledTimes(2);
    expect(latest[0]).toEqual({ kind: 'done', result: ok });
  });
});
