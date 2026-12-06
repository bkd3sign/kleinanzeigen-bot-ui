import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { KaSuggestionChips } from '@/lib/ka/suggestions';

const post = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ api: { post } }));

import { isKaSessionRefused, useKaTypingSuggestions, TYPING_DEBOUNCE_MS } from '../useKaTypingSuggestions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const answer = { ka_status: 'ok', ka_suggestions: [{ id: '161/173/apple', level: null, label: 'Apple' }] };
let root: Root;
let host: HTMLElement;
let answers: KaSuggestionChips[];
let asked: { current: string | null };
let cleared: number;

function Probe({ title, enabled = true }: { title: string; enabled?: boolean }) {
  asked = useKaTypingSuggestions({ enabled, title, onAnswer: (ka) => answers.push(ka), onClear: () => { cleared += 1; } });
  return null;
}

const render = (ui: React.ReactNode) => act(async () => { root.render(ui); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** The form opens with an empty title; typing then changes it. */
const openEmpty = () => render(<Probe title="" />);

beforeEach(() => {
  vi.useFakeTimers();
  post.mockReset();
  post.mockResolvedValue(answer);
  answers = [];
  cleared = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('useKaTypingSuggestions', () => {
  it('a burst of keystrokes asks once, after the pause, Kleinanzeigen only', async () => {
    await openEmpty();
    for (const title of ['Fah', 'Fahr', 'Fahrra', 'Fahrrad']) {
      await render(<Probe title={title} />);
      await wait(200);
    }
    expect(post).not.toHaveBeenCalled();
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', { title: 'Fahrrad', ka_only: true });
    expect(answers).toEqual([{ status: 'ok', suggestions: answer.ka_suggestions }]);
    expect(asked.current).toBe('Fahrrad');
  });

  it('asks nothing below three characters', async () => {
    await openEmpty();
    await render(<Probe title="Fa" />);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).not.toHaveBeenCalled();
  });

  it('asks nothing while disabled (AI answers on blur, no session, locked)', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" enabled={false} />);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).not.toHaveBeenCalled();
  });

  it('asks nothing for a form opened with a title, and nothing when `enabled` flips later', async () => {
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).not.toHaveBeenCalled();
    await render(<Probe title="Fahrrad" enabled={false} />);
    await render(<Probe title="Fahrrad" enabled />);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).not.toHaveBeenCalled();
  });

  it('asks nothing when the form opens with a title and the AI is not available', async () => {
    await render(<Probe title="Fahrrad" enabled />);
    await wait(TYPING_DEBOUNCE_MS * 4);
    expect(post).not.toHaveBeenCalled();
    expect(asked.current).toBeNull();
  });

  it('a flip of `enabled` while the pause runs neither asks early nor loses the request', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(100);
    await render(<Probe title="Fahrrad" enabled={false} />);
    await render(<Probe title="Fahrrad" enabled />);
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('whitespace only does not ask again; a changed title does', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS);
    await render(<Probe title="Fahrrad " />);
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(1);
    expect(answers).toHaveLength(1);
    await render(<Probe title="Fahrrad rot" />);
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('a trailing space inside the pause neither cancels nor repeats the request', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(100);
    await render(<Probe title="Fahrrad " />);
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/ads/resolve-category', { title: 'Fahrrad', ka_only: true });
    expect(answers).toHaveLength(1);
    expect(asked.current).toBe('Fahrrad');
  });

  it('a session refused while the pause runs stops the pending request', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(100);
    await render(<Probe title="Fahrrad" enabled={false} />);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).not.toHaveBeenCalled();
    expect(asked.current).toBeNull();
  });

  it('keeps the answer when a space is typed while it is on its way (trimmed titles are the same title)', async () => {
    const late = Promise.withResolvers<unknown>();
    post.mockImplementationOnce(() => late.promise);
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS);
    await render(<Probe title="Fahrrad " />);
    await act(async () => { late.resolve(answer); });
    expect(answers).toHaveLength(1);
  });

  it('drops the answer of a title that was replaced while it was on its way', async () => {
    const late = Promise.withResolvers<unknown>();
    post.mockImplementationOnce(() => late.promise);
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS);
    await render(<Probe title="Fahrrad rot" />);
    await act(async () => { late.resolve(answer); });
    expect(answers).toEqual([]);
  });

  it('does not ask for a title the blur already asked for (it marks it in the returned ref)', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(100);
    asked.current = 'Fahrrad';
    await wait(TYPING_DEBOUNCE_MS);
    expect(post).not.toHaveBeenCalled();
  });

  it('clears the chips once the title is shorter than three characters, like Kleinanzeigen', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS);
    await render(<Probe title="Fa" />);
    expect(cleared).toBe(1);
    await wait(TYPING_DEBOUNCE_MS * 2);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('clears chips the blur asked for, too', async () => {
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    asked.current = 'Fahrrad';
    await render(<Probe title="Fa" />);
    expect(cleared).toBe(1);
  });

  it('a failed request (over the call limit) is silent and keeps the last chips', async () => {
    post.mockRejectedValueOnce(new Error('429'));
    await openEmpty();
    await render(<Probe title="Fahrrad" />);
    await wait(TYPING_DEBOUNCE_MS);
    expect(answers).toEqual([]);
    expect(cleared).toBe(0);
  });
});

describe('isKaSessionRefused', () => {
  it('no session, expired, refused and changed format stop the asking while typing', () => {
    for (const status of ['no-session', 'expired', 'blocked', 'format-changed'] as const) expect(isKaSessionRefused(status)).toBe(true);
    for (const status of ['ok', 'unreachable', 'not-asked'] as const) expect(isKaSessionRefused(status)).toBe(false);
    expect(isKaSessionRefused(null)).toBe(false);
  });
});
