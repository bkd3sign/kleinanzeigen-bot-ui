import { describe, it, expect, beforeEach, vi } from 'vitest';

beforeEach(() => {
  delete (globalThis as { __pushBadgeSources?: unknown }).__pushBadgeSources;
  vi.resetModules();
});

const ALL = { messages: true, reviews: true, actions: true };

describe('badge registry', () => {
  it('badge sums only the selected sources', async () => {
    const b = await import('../badge');
    b.registerBadgeSource('messages', () => 3);
    b.registerBadgeSource('reviews', () => 2);
    b.registerBadgeSource('actions', () => 1);
    expect(b.badgeCount('ws', ALL)).toBe(6);
    expect(b.badgeCount('ws', { messages: true, reviews: false, actions: true })).toBe(4);
    expect(b.badgeCount('ws', { messages: false, reviews: false, actions: false })).toBe(0);
  });

  it('unregistered source counts 0', async () => {
    const b = await import('../badge');
    b.registerBadgeSource('messages', () => 5);
    expect(b.badgeCount('ws', ALL)).toBe(5);
  });

  it('passes the workspace to the counter', async () => {
    const b = await import('../badge');
    b.registerBadgeSource('actions', (ws) => (ws === 'a' ? 2 : 0));
    expect(b.badgeCount('a', ALL)).toBe(2);
    expect(b.badgeCount('b', ALL)).toBe(0);
  });

  it('two imports share one registry (instrumentation and routes bundle separately)', async () => {
    const first = await import('../badge');
    first.registerBadgeSource('messages', () => 4);
    vi.resetModules();
    const second = await import('../badge');
    expect(second).not.toBe(first);
    expect(second.badgeCount('ws', ALL)).toBe(4);
  });
});
