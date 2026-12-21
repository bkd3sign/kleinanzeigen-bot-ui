import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { legacyFileOf } from '@/lib/store/__tests__/seed';
import type { QueueEntry } from '@/types/publish-throttle';
import type * as StoreModule from '../store';

type Store = typeof StoreModule;

let dir: string;
const prevBotDir = process.env.BOT_DIR;

const entry = (file: string): QueueEntry => ({
  file,
  kind: 'due',
  enqueuedAt: '2026-12-13T10:00:00.000Z',
  feesConfirmed: false,
  inGeneralQuota: true,
  keepOld: false,
  source: 'manual',
});

/** A module instance of its own, as a second route bundle gets it. */
async function freshStore(): Promise<Store> {
  vi.resetModules();
  return import('../store');
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-concurrency-'));
  process.env.BOT_DIR = dir;
});

afterEach(() => {
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

const stored = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'publish-queue.json'), 'utf-8')).value;
const legacy = (ws: string) => JSON.parse(fs.readFileSync(legacyFileOf(ws, 'publish-queue'), 'utf-8'));

describe.each([
  ['single user', () => dir],
  ['multi user', () => path.join(dir, 'users', 'alice')],
])('queue changes of two module instances (%s)', (_name, workspace) => {
  let ws: string;
  beforeEach(() => {
    ws = workspace();
    fs.mkdirSync(ws, { recursive: true });
  });

  const reserve = (store: Store, file: string) => store.updateQueue(ws, (state) => {
    const taken = state.entries.find((e) => e.file === file);
    if (!taken) return { result: false };
    return { state: { ...state, entries: state.entries.filter((e) => e !== taken), reserved: [...state.reserved, file] }, result: true };
  });

  it('keeps a reservation and an ad enqueued at the same time', async () => {
    const a = await freshStore();
    const b = await freshStore();
    await a.enqueue(ws, [entry('ads/one.yaml')]);

    const [reserved, enqueued] = await Promise.all([reserve(a, 'ads/one.yaml'), b.enqueue(ws, [entry('ads/two.yaml')])]);

    expect(reserved).toBe(true);
    expect(enqueued).toEqual({ added: 1, existing: 0 });
    expect(stored(ws)).toMatchObject({ reserved: ['ads/one.yaml'], entries: [{ file: 'ads/two.yaml' }] });
    expect(legacy(ws)).toMatchObject({ reserved: ['ads/one.yaml'], entries: [{ file: 'ads/two.yaml' }] });
  });

  it('lets only one instance reserve the same file', async () => {
    const a = await freshStore();
    const b = await freshStore();
    await a.enqueue(ws, [entry('ads/one.yaml')]);

    const results = await Promise.all([reserve(a, 'ads/one.yaml'), reserve(b, 'ads/one.yaml')]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(stored(ws)).toMatchObject({ reserved: ['ads/one.yaml'], entries: [] });
  });

  it('loses none of the additions and removals made from both instances', async () => {
    const a = await freshStore();
    const b = await freshStore();
    await a.enqueue(ws, [entry('ads/old.yaml')]);

    await Promise.all([
      ...[1, 2, 3, 4].map((i) => (i % 2 ? a : b).enqueue(ws, [entry(`ads/n${i}.yaml`)])),
      b.removeFromQueue(ws, ['ads/old.yaml']),
      a.enqueue(ws, [entry('ads/n1.yaml')]),
    ]);

    expect(stored(ws).entries.map((e: QueueEntry) => e.file).sort()).toEqual(['ads/n1.yaml', 'ads/n2.yaml', 'ads/n3.yaml', 'ads/n4.yaml']);
    expect(legacy(ws).entries).toHaveLength(4);
  });
});
