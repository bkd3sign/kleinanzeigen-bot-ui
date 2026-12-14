import { describe, expect, it } from 'vitest';
import type { PublishedRecord, QueueEntry, QueueState } from '@/types/publish-throttle';
import type { PublishLimitSettings } from '../limits';
import { planRelease, sortQueue, type AccountInput } from '../plan';

const NOW = new Date('2026-12-13T13:00:00.000Z');
const iso = (hhmm: string) => `2026-12-13T${hhmm}:00.000Z`;

const settings = (over: Partial<PublishLimitSettings> = {}): PublishLimitSettings => ({
  enabled: true,
  perWindow: 20,
  windowHours: 3,
  scope: 'account',
  resumeAtPercent: 100,
  captchaResumeHours: 6,
  ...over,
});

function entry(file: string, over: Partial<QueueEntry> = {}): QueueEntry {
  return { file, kind: 'new', enqueuedAt: iso('10:00'), feesConfirmed: true, inGeneralQuota: true, keepOld: false, source: 'manual', ...over };
}

function entries(prefix: string, n: number, enqueuedAt: string): QueueEntry[] {
  return Array.from({ length: n }, (_, i) => entry(`${prefix}${i}.yaml`, { enqueuedAt }));
}

function account(workspace: string, over: Partial<AccountInput> = {}, queue: Partial<QueueState> = {}): AccountInput {
  return {
    workspace,
    queue: { entries: entries(workspace, 30, iso('09:00')), reserved: [], ...queue },
    freeQuota: null,
    quotaPercent: null,
    ...over,
  };
}

const rec = (workspace: string, at: string, count: number): PublishedRecord => ({ at, workspace, count });
const countOf = (r: { files: string[] }[], i = 0) => r[i].files.length;

describe('sortQueue', () => {
  it('orders due by earliest expiry then new by enqueue time', () => {
    const sorted = sortQueue([
      entry('n2', { enqueuedAt: iso('11:00') }),
      entry('d2', { kind: 'due', expiresOn: '2026-12-20', enqueuedAt: iso('08:00') }),
      entry('n1', { enqueuedAt: iso('09:00') }),
      entry('d1', { kind: 'due', expiresOn: '2026-12-15', enqueuedAt: iso('12:00') }),
    ]);
    expect(sorted.map((e) => e.file)).toEqual(['d1', 'd2', 'n1', 'n2']);
  });

  it('puts a due entry without expiresOn after dated due and before new', () => {
    const sorted = sortQueue([
      entry('n', { enqueuedAt: iso('08:00') }),
      entry('dNone', { kind: 'due', enqueuedAt: iso('07:00') }),
      entry('dDated', { kind: 'due', expiresOn: '2026-12-30', enqueuedAt: iso('12:00') }),
    ]);
    expect(sorted.map((e) => e.file)).toEqual(['dDated', 'dNone', 'n']);
  });

  it('puts an ad the bot rejected behind the others, whatever its kind', () => {
    const sorted = sortQueue([
      entry('rejectedDue', { kind: 'due', expiresOn: '2026-12-14', rejections: 1 }),
      entry('n', { enqueuedAt: iso('11:00') }),
      entry('d', { kind: 'due', expiresOn: '2026-12-20' }),
    ]);
    expect(sorted.map((e) => e.file)).toEqual(['d', 'n', 'rejectedDue']);
  });
});

describe('planRelease budget', () => {
  it('per-account scope gives each account 20', () => {
    const r = planRelease([account('/a'), account('/b')], settings(), NOW, []);
    expect(r.map((x) => x.files.length)).toEqual([20, 20]);
  });

  it('shared scope splits 20 as 7/7/6 across three accounts, longest waiting first', () => {
    const a = account('/a', {}, { entries: entries('a', 30, iso('11:00')) });
    const b = account('/b', {}, { entries: entries('b', 30, iso('09:00')) });
    const c = account('/c', {}, { entries: entries('c', 30, iso('10:00')) });
    const r = planRelease([a, b, c], settings({ scope: 'shared' }), NOW, []);
    const by = Object.fromEntries(r.map((x) => [x.workspace, x.files.length]));
    expect(by).toEqual({ '/b': 7, '/c': 7, '/a': 6 });
  });

  it('rolling window: 20 published at 12:00 → 0 at 13:00, nextStartAt 15:00', () => {
    const r = planRelease([account('/a')], settings(), NOW, [rec('/a', iso('12:00'), 20)]);
    expect(r[0].files).toEqual([]);
    expect(r[0].waitReason).toBe('limit');
    expect(r[0].nextStartAt).toBe(iso('15:00'));
  });

  it('rolling window: 5 published at 12:00 → 15 at 13:00', () => {
    const r = planRelease([account('/a')], settings(), NOW, [rec('/a', iso('12:00'), 5)]);
    expect(countOf(r)).toBe(15);
  });

  it('ignores records outside the window and from other accounts (account scope)', () => {
    const log = [rec('/a', iso('09:59'), 20), rec('/b', iso('12:00'), 20)];
    const r = planRelease([account('/a')], settings(), NOW, log);
    expect(countOf(r)).toBe(20);
  });

  it('shared scope counts every account in the log', () => {
    const log = [rec('/b', iso('12:00'), 20)];
    const r = planRelease([account('/a')], settings({ scope: 'shared' }), NOW, log);
    expect(r[0].files).toEqual([]);
    expect(r[0].nextStartAt).toBe(iso('15:00'));
  });

  it('nextStartAt is when enough old records have left the window for one slot', () => {
    const log = [rec('/a', iso('11:00'), 10), rec('/a', iso('12:00'), 10)];
    const r = planRelease([account('/a')], settings(), NOW, log);
    expect(r[0].nextStartAt).toBe(iso('14:00'));
  });

  it('reserved entries count against the window', () => {
    const reserved = Array.from({ length: 8 }, (_, i) => `r${i}.yaml`);
    const r = planRelease([account('/a', {}, { reserved })], settings(), NOW, [rec('/a', iso('12:00'), 5)]);
    expect(countOf(r)).toBe(7);
  });

  const plusWindow = new Date(NOW.getTime() + 3 * 3_600_000).toISOString();

  it('sets nextStartAt when the budget runs out within this call', () => {
    const r = planRelease([account('/a', {}, { entries: entries('a', 50, iso('09:00')) })], settings(), NOW, []);
    expect(countOf(r)).toBe(20);
    expect(r[0].nextStartAt).toBe(plusWindow);
  });

  it('reserved files that fill the budget hold with limit and nextStartAt', () => {
    const reserved = Array.from({ length: 20 }, (_, i) => `r${i}.yaml`);
    const r = planRelease([account('/a', {}, { reserved })], settings(), NOW, []);
    expect(r[0]).toMatchObject({ files: [], waitReason: 'limit', nextStartAt: plusWindow });
  });

  it('log records free slots sooner than reserved files', () => {
    const reserved = Array.from({ length: 15 }, (_, i) => `r${i}.yaml`);
    const r = planRelease([account('/a', {}, { reserved })], settings(), NOW, [rec('/a', iso('11:00'), 5)]);
    expect(r[0].nextStartAt).toBe(iso('14:00'));
  });

  it('shared 5 per window with six accounts: the sixth waits with limit and nextStartAt', () => {
    const accounts = ['/a', '/b', '/c', '/d', '/e', '/f'].map((w, i) =>
      account(w, {}, { entries: entries(w, 30, iso(`0${i}:00`)) }),
    );
    const r = planRelease(accounts, settings({ scope: 'shared', perWindow: 5 }), NOW, []);
    expect(r.map((x) => x.files.length)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(r[5]).toMatchObject({ waitReason: 'limit', nextStartAt: plusWindow });
  });

  it('shared scope counts reserved files of an account with an empty queue', () => {
    const idle = account('/idle', {}, { entries: [], reserved: Array.from({ length: 15 }, (_, i) => `r${i}.yaml`) });
    const r = planRelease([idle, account('/a')], settings({ scope: 'shared' }), NOW, []);
    expect(r).toHaveLength(1);
    expect(countOf(r)).toBe(5);
  });

  it('no limit releases all unless stopped', () => {
    const r = planRelease([account('/a'), account('/b', {}, { stop: { reason: 'cancelled', since: iso('12:00') } })], settings({ perWindow: null }), NOW, [
      rec('/a', iso('12:00'), 99),
    ]);
    expect(countOf(r, 0)).toBe(30);
    expect(r[1].files).toEqual([]);
    expect(r[1].waitReason).toBe('cancelled');
  });

  it('a failed stop holds only its own account and ranks below captcha and cancelled', () => {
    const stopped = account('/b', {}, { stop: { reason: 'failed', since: iso('12:00') } });
    const r = planRelease([account('/a'), stopped], settings({ perWindow: null, scope: 'shared' }), NOW, []);
    expect(countOf(r, 0)).toBe(30);
    expect(r[1]).toMatchObject({ files: [], waitReason: 'failed' });

    const both = account('/c', {}, { stop: { reason: 'failed', since: iso('12:00') } });
    const withCaptcha = planRelease([account('/a', {}, { stop: { reason: 'captcha', since: iso('12:00') } }), account('/c', {}, { stop: { reason: 'failed', since: iso('12:00') }, captchaHold: { since: iso('12:00'), source: '/a' } })], settings({ perWindow: null, scope: 'shared' }), NOW, []);
    expect(withCaptcha[1].waitReason).toBe('captcha');
  });
});

describe('planRelease quota', () => {
  it('free quota caps the batch: free 3, budget 20 → 3', () => {
    const r = planRelease([account('/a', { freeQuota: 3, quotaPercent: 97 })], settings(), NOW, []);
    expect(countOf(r)).toBe(3);
  });

  it('no free quota waits with reason quota', () => {
    const r = planRelease([account('/a', { freeQuota: 0, quotaPercent: 100 })], settings(), NOW, []);
    expect(r[0].files).toEqual([]);
    expect(r[0].waitReason).toBe('quota');
  });

  it('quota stop holds until quotaPercent <= resumeAtPercent', () => {
    const stop = { reason: 'quota' as const, since: iso('08:00') };
    const s = settings({ resumeAtPercent: 80 });
    const held = planRelease([account('/a', { freeQuota: 19, quotaPercent: 81 }, { stop })], s, NOW, []);
    expect(held[0].files).toEqual([]);
    expect(held[0].waitReason).toBe('quota');
    expect(held[0].nextStartAt).toBeUndefined();
    const free = planRelease([account('/a', { freeQuota: 20, quotaPercent: 80 }, { stop })], s, NOW, []);
    expect(countOf(free)).toBe(20);
    expect(free[0].waitReason).toBeUndefined();
  });

  it('quota stop with resumeAtPercent 100 releases at 99', () => {
    const stop = { reason: 'quota' as const, since: iso('08:00') };
    const at100 = planRelease([account('/a', { freeQuota: 0, quotaPercent: 100 }, { stop })], settings(), NOW, []);
    expect(at100[0].files).toEqual([]);
    const at99 = planRelease([account('/a', { freeQuota: 1, quotaPercent: 99 }, { stop })], settings(), NOW, []);
    expect(countOf(at99)).toBe(1);
  });

  it('freeQuota null does not limit and does not hold a quota stop', () => {
    const stop = { reason: 'quota' as const, since: iso('08:00') };
    const r = planRelease([account('/a', { freeQuota: null, quotaPercent: null }, { stop })], settings(), NOW, []);
    expect(countOf(r)).toBe(20);
    const stale = planRelease([account('/a', { freeQuota: null, quotaPercent: 100 }, { stop })], settings(), NOW, []);
    expect(countOf(stale)).toBe(20);
  });

  it('the free quota caps only entries inside the general quota', () => {
    const mixed = [
      ...entries('g', 5, iso('09:00')),
      ...Array.from({ length: 4 }, (_, i) => entry(`v${i}.yaml`, { inGeneralQuota: false, enqueuedAt: iso('09:30') })),
    ];
    const r = planRelease([account('/a', { freeQuota: 2, quotaPercent: 98 }, { entries: mixed })], settings(), NOW, []);
    expect(r[0].files.filter((f) => f.startsWith('g'))).toHaveLength(2);
    expect(r[0].files.filter((f) => f.startsWith('v'))).toHaveLength(4);
  });

  it('a quota stop holds only entries inside the general quota', () => {
    const stop = { reason: 'quota' as const, since: iso('08:00') };
    const mixed = [entry('g.yaml'), entry('v.yaml', { inGeneralQuota: false })];
    const r = planRelease([account('/a', { freeQuota: 0, quotaPercent: 100 }, { stop, entries: mixed })], settings(), NOW, []);
    expect(r[0].files).toEqual(['v.yaml']);
    expect(r[0].waitReason).toBeUndefined();
  });

  it('entries outside the general quota are still limited by the window', () => {
    const only = [entry('v.yaml', { inGeneralQuota: false })];
    const r = planRelease([account('/a', { freeQuota: 0, quotaPercent: 100 }, { entries: only })], settings(), NOW, [rec('/a', iso('12:00'), 20)]);
    expect(r[0]).toMatchObject({ files: [], waitReason: 'limit', nextStartAt: iso('15:00') });
  });
});

describe('planRelease stops', () => {
  const captcha = { reason: 'captcha' as const, since: iso('12:00') };

  it('a captcha stop holds only its own account; an account carrying the shared hold stamp is held too', () => {
    const r = planRelease([account('/a', {}, { stop: captcha }), account('/b'), account('/c', {}, { captchaHold: { since: iso('12:00'), source: '/a' } })], settings({ scope: 'shared' }), NOW, []);
    expect(r.map((x) => x.waitReason)).toEqual(['captcha', undefined, 'captcha']);
  });

  it('captcha stop in per-account scope holds only that account', () => {
    const r = planRelease([account('/a', {}, { stop: captcha }), account('/b')], settings(), NOW, []);
    expect(r[0].waitReason).toBe('captcha');
    expect(countOf(r, 1)).toBe(20);
  });

  it('cancelled holds only that account, even in shared scope', () => {
    const cancelled = { reason: 'cancelled' as const, since: iso('12:00') };
    const r = planRelease([account('/a', {}, { stop: cancelled }), account('/b')], settings({ scope: 'shared' }), NOW, []);
    expect(r[0]).toMatchObject({ files: [], waitReason: 'cancelled' });
    expect(countOf(r, 1)).toBe(20);
  });

  it('captcha wins over a quota wait', () => {
    const r = planRelease([account('/a', { freeQuota: 0, quotaPercent: 100 }, { stop: captcha })], settings(), NOW, []);
    expect(r[0].waitReason).toBe('captcha');
  });
});
