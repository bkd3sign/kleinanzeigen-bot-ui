import { describe, it, expect } from 'vitest';
import { queueLineOf } from '../queue-label';
import type { PublishQueueState } from '@/types/publish-queue';

const state = (over: Partial<PublishQueueState>): PublishQueueState => ({ enabled: true, waiting: 2, entries: [], ...over });

describe('queueLineOf', () => {
  it('shows the next start on the viewer\'s clock while files wait', () => {
    const at = new Date(2026, 10, 28, 15, 0);
    expect(queueLineOf(state({ next_start_at: at.toISOString() }))).toBe('Warteschlange: nächster Start 15:00');
  });

  it('says the queue is stopped, with or without a start time, also when the admin paused it', () => {
    const stop = { reason: 'captcha' as const, since: '2026-11-28T08:00:00Z' };
    expect(queueLineOf(state({ stop }))).toBe('Warteschlange angehalten');
    expect(queueLineOf(state({ stop, next_start_at: '2026-11-28T14:00:00Z' }))).toBe('Warteschlange angehalten');
    expect(queueLineOf(state({ admin_paused: { since: '2026-11-28T08:00:00Z' } }))).toBe('Warteschlange angehalten');
  });

  it('shows nothing while nothing waits, nothing is loaded, or no start is known', () => {
    expect(queueLineOf(undefined)).toBeNull();
    expect(queueLineOf(state({ waiting: 0, next_start_at: '2026-11-28T14:00:00Z' }))).toBeNull();
    expect(queueLineOf(state({}))).toBeNull();
  });
});
