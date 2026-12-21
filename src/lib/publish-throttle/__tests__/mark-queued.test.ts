import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { QueueEntry } from '@/types/publish-throttle';
import { protectionOn } from './protection';

let ws: string;

const entry = (file: string): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: false, keepOld: false,
});

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-list-queue-'));
  vi.stubEnv('BOT_DIR', ws);
  vi.stubEnv('BOT_CMD', path.join(ws, 'no-bot'));
  vi.resetModules();
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  for (const name of ['a', 'b', 'c']) fs.writeFileSync(path.join(ws, 'ads', `ad_${name}.yaml`), `title: ${name}\ncategory: 161/173\n`);
  protectionOn(ws);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  fs.rmSync(ws, { recursive: true, force: true });
});

async function list() {
  const { buildAdList } = await import('@/lib/ads/ad-list');
  const { markQueued } = await import('../mark-queued');
  const { ads } = buildAdList(ws, { migrate: false });
  markQueued(ws, ads);
  return new Map(ads.map((a) => [a.item.title, a.item]));
}

describe('markQueued', () => {
  it('marks the waiting files with the planned start of their batch', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: 5, window_hours: 3, scope: 'account', resume_at_percent: 100 } }));
    const { writeQueue, recordPublished } = await import('@/lib/publish-throttle/store');
    await recordPublished({ at: new Date(Date.now() - 3600_000).toISOString(), workspace: ws, count: 5 });
    await writeQueue(ws, { entries: [entry('ads/ad_a.yaml')], reserved: [] });
    const ads = await list();
    expect(ads.get('a')).toMatchObject({ queued: true });
    expect(ads.get('a')?.queued_start_at).toBeTruthy();
    expect(ads.get('b')?.queued).toBeUndefined();
  });

  it('a file of a batch that already runs is not waiting', async () => {
    const { writeQueue } = await import('@/lib/publish-throttle/store');
    await writeQueue(ws, { entries: [entry('ads/ad_b.yaml')], reserved: ['ads/ad_a.yaml'], reservedEntries: [entry('ads/ad_a.yaml')] });
    const ads = await list();
    expect(ads.get('a')?.queued).toBeUndefined();
    expect(ads.get('b')?.queued).toBe(true);
  });

  it('lists the ads of a workspace without a queue as before', async () => {
    const ads = await list();
    expect([...ads.values()].some((a) => a.queued)).toBe(false);
  });
});
