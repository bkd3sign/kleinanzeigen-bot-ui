import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { QueueEntry, QueueState } from '@/types/publish-throttle';
import type * as RuntimeModule from '../runtime';
import type * as StoreModule from '../store';

vi.mock('@/lib/bot/jobs', () => ({ startJob: vi.fn(), recordSkippedJob: vi.fn(), jobs: new Map(), withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/push/messages', () => ({
  notifyCaptchaStop: vi.fn(), notifyPublishFailedStop: vi.fn(), notifyQuotaStop: vi.fn(), notifyQuotaResume: vi.fn(),
}));
vi.mock('../fees', () => ({ paidScheduledAds: () => [] }));
vi.mock('../quota-brake', () => ({ refreshQuotaForRelease: vi.fn(async () => ({ freeQuota: null, quotaPercent: null, used: null, limit: null })) }));

let dir: string;
const prevBotDir = process.env.BOT_DIR;

const entry = (file: string): QueueEntry => ({
  file, kind: 'due', enqueuedAt: '2026-12-13T10:00:00.000Z', feesConfirmed: false, inGeneralQuota: true, keepOld: false, source: 'manual',
});

/** Each call loads a module instance of its own, as a second route bundle gets it. */
async function freshRuntime(): Promise<typeof RuntimeModule> {
  vi.resetModules();
  return import('../runtime');
}
async function freshStore(): Promise<typeof StoreModule> {
  vi.resetModules();
  return import('../store');
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-runtime-concurrency-'));
  process.env.BOT_DIR = dir;
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
});

afterEach(() => {
  const state = (globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout } }).__publishThrottle;
  clearTimeout(state?.timer);
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

const stored = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'publish-queue.json'), 'utf-8')).value;

describe.each([
  ['single user', () => dir],
  ['multi user', () => path.join(dir, 'users', 'alice')],
])('queue changes of the runtime and a second module instance (%s)', (_name, workspace) => {
  let ws: string;
  beforeEach(() => {
    ws = workspace();
    fs.mkdirSync(ws, { recursive: true });
  });

  /** Seeds a state through the runtime's own instance, then enqueues an ad through another instance while `change` runs. */
  async function raceWithEnqueue(seed: (state: QueueState) => QueueState, change: (runtime: typeof RuntimeModule) => Promise<void>) {
    const runtime = await freshRuntime();
    const store = await freshStore();
    await store.updateQueue(ws, (state) => ({ state: seed(state), result: undefined }));
    await Promise.all([change(runtime), store.enqueue(ws, [entry('ads/new.yaml')])]);
    return stored(ws);
  }

  it('resumeAccount keeps an ad enqueued at the same time and lifts the stop', async () => {
    const state = await raceWithEnqueue(
      (s) => ({ ...s, stop: { reason: 'captcha', since: '2026-12-13T09:00:00.000Z' }, captchaAutoResumed: true }),
      (runtime) => runtime.resumeAccount(ws),
    );
    expect(state.stop).toBeUndefined();
    expect(state.captchaAutoResumed).toBeUndefined();
    expect(state.entries.map((e: QueueEntry) => e.file)).toEqual(['ads/new.yaml']);
  });

  it('liftLoginStop keeps an ad enqueued at the same time and lifts the login stop', async () => {
    const state = await raceWithEnqueue(
      (s) => ({ ...s, stop: { reason: 'failed', detail: 'login', since: '2026-12-13T09:00:00.000Z' }, failures: 2 }),
      (runtime) => runtime.liftLoginStop(ws),
    );
    expect(state.stop).toBeUndefined();
    expect(state.entries.map((e: QueueEntry) => e.file)).toEqual(['ads/new.yaml']);
  });

  it('resumeAdminPause keeps an ad enqueued at the same time and lifts the pause', async () => {
    const state = await raceWithEnqueue(
      (s) => ({ ...s, adminPaused: { since: '2026-12-13T09:00:00.000Z' } }),
      (runtime) => runtime.resumeAdminPause(ws),
    );
    expect(state.adminPaused).toBeUndefined();
    expect(state.entries.map((e: QueueEntry) => e.file)).toEqual(['ads/new.yaml']);
  });
});
