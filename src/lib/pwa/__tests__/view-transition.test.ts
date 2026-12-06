// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canViewTransition, isViewTransitionActive, runStateTransition, runViewTransition } from '../view-transition';

interface Stub {
  start: ReturnType<typeof vi.fn>;
  /** Settled once the transition callback's promise resolved (the page would be captured now). */
  captured: Promise<void>[];
  finish: () => void;
}

interface DocumentWithVt {
  startViewTransition?: unknown;
}

function setMotion(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: reduced && query.includes('reduce') }),
  });
}

let current: Stub | null = null;

function stubSupport(reduced = false): Stub {
  setMotion(reduced);
  const stub: Stub = { start: vi.fn(), captured: [], finish: () => {} };
  stub.start.mockImplementation((cb: () => void | Promise<void>) => {
    stub.captured.push(Promise.resolve(cb()));
    const finished = new Promise<void>((resolve) => { stub.finish = resolve; });
    return { finished };
  });
  const doc: DocumentWithVt = document;
  doc.startViewTransition = stub.start;
  current = stub;
  return stub;
}

function track(promise: Promise<void>): { done: boolean } {
  const state = { done: false };
  void promise.then(() => { state.done = true; });
  return state;
}

beforeEach(() => {
  vi.useFakeTimers();
  setMotion(false);
});

afterEach(async () => {
  // A failed assertion must not leave a running transition (module state) or the data-vt scope behind for the next test.
  current?.finish();
  await vi.advanceTimersByTimeAsync(0);
  current = null;
  delete document.documentElement.dataset.vt;
  delete document.documentElement.dataset.vtDirection;
  const doc: DocumentWithVt = document;
  delete doc.startViewTransition;
  vi.useRealTimers();
});

describe('view transition', () => {
  it('navigates directly when unsupported', () => {
    const navigate = vi.fn();
    expect(canViewTransition()).toBe(false);
    runViewTransition(navigate, () => true);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('navigates directly under reduced motion', () => {
    const stub = stubSupport(true);
    const navigate = vi.fn();
    runViewTransition(navigate, () => true);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(stub.start).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.vt).toBeUndefined();
  });

  it('resolves when isDone turns true and clears the scope on finish', async () => {
    const stub = stubSupport();
    let done = false;
    const navigate = vi.fn();
    runViewTransition(navigate, () => done);
    const state = track(stub.captured[0]);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.vt).toBe('page');
    expect(isViewTransitionActive()).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(state.done).toBe(false);
    done = true;
    await vi.advanceTimersByTimeAsync(50);
    expect(state.done).toBe(true);
    stub.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.documentElement.dataset.vt).toBeUndefined();
    expect(isViewTransitionActive()).toBe(false);
  });

  it('resolves after timeout when page never finishes', async () => {
    const stub = stubSupport();
    runViewTransition(() => {}, () => false, 800);
    const state = track(stub.captured[0]);
    await vi.advanceTimersByTimeAsync(700);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(state.done).toBe(true);
    stub.finish();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('falls back to a plain navigation while another transition runs', async () => {
    const stub = stubSupport();
    runViewTransition(() => {}, () => true);
    expect(isViewTransitionActive()).toBe(true);
    const navigate = vi.fn();
    runViewTransition(navigate, () => true);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(stub.start).toHaveBeenCalledTimes(1);
    stub.finish();
    await vi.advanceTimersByTimeAsync(0);
  });

  it('runStateTransition sets the direction and applies the update inside the transition', async () => {
    const stub = stubSupport();
    const update = vi.fn();
    runStateTransition(update, 'back');
    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.dataset.vtDirection).toBe('back');
    stub.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(document.documentElement.dataset.vtDirection).toBeUndefined();
    expect(document.documentElement.dataset.vt).toBeUndefined();
  });

  it('runStateTransition just updates without support', () => {
    const update = vi.fn();
    runStateTransition(update);
    expect(update).toHaveBeenCalledTimes(1);
  });
});
