import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { readQueue, writeQueue } from '@/lib/publish-throttle/store';
import type { QueueEntry } from '@/types/publish-throttle';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  startJob: vi.fn((command: string) => ({ job_id: 'j1', command, status: 'queued' })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/bot/compatibility', () => ({ getInstalledBotFeatures: async () => ['delete-online-all'], unsupportedBotCommandMessage: async () => null }));
vi.mock('@/lib/ads/ad-list', () => ({
  buildAdList: () => ({
    ads: [
      { item: { id: 1, file: 'downloaded-ads/ad_1/ad_1.yaml' } },
      { item: { id: 2, file: 'downloaded-ads/ad_2/ad_2.yaml' } },
      { item: { id: null, file: 'ads/new/new.yaml' } },
    ],
    legacyNotes: [],
  }),
}));

import { POST as deleteOnlineAll } from '../route';
import { POST as deleteAds } from '../../delete/route';

const entry = (file: string): QueueEntry => ({ file, kind: 'due', enqueuedAt: '2026-12-14T08:00:00Z', feesConfirmed: true, inGeneralQuota: true, keepOld: false, source: 'manual' });
const post = (url: string, body: unknown) => new NextRequest(`http://localhost${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const queued = (ws: string) => readQueue(ws).entries.map((e) => e.file);

let ws: string;

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'delete-queue-'));
  m.user = { id: 'u1', role: 'user', workspace: ws };
  await writeQueue(ws, { entries: [entry('downloaded-ads/ad_1/ad_1.yaml'), entry('downloaded-ads/ad_2/ad_2.yaml'), entry('ads/new/new.yaml')], reserved: [] });
});

afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('deleting online ads takes them out of the publish queue', () => {
  it('delete --ads=<id> drops only that ad', async () => {
    expect((await deleteAds(post('/api/bot/delete', { ads: '2' }))).status).toBe(200);
    expect(queued(ws)).toEqual(['downloaded-ads/ad_1/ad_1.yaml', 'ads/new/new.yaml']);
  });

  it('delete --ads=all drops every ad with an id, keeps ads never published', async () => {
    expect((await deleteAds(post('/api/bot/delete', { ads: 'all' }))).status).toBe(200);
    expect(queued(ws)).toEqual(['ads/new/new.yaml']);
  });

  it('delete --ads=online-all drops every ad with an id', async () => {
    expect((await deleteOnlineAll(post('/api/bot/delete-online-all', { confirm: 'ALLE LÖSCHEN' }))).status).toBe(200);
    expect(queued(ws)).toEqual(['ads/new/new.yaml']);
  });

  it('a refused request leaves the queue alone', async () => {
    expect((await deleteOnlineAll(post('/api/bot/delete-online-all', { confirm: 'nein' }))).status).toBe(400);
    expect(queued(ws)).toHaveLength(3);
  });
});
