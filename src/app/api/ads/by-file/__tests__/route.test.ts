import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { PUT, DELETE } from '../[...filename]/route';
import { loadShippingReviewIds, updateShippingReview } from '@/lib/ads/shipping-review';
import { readQueue, writeQueue } from '@/lib/publish-throttle/store';
import { seedAdStats } from '@/lib/store/__tests__/seed';
import type { QueueEntry } from '@/types/publish-throttle';

const { currentUser } = vi.hoisted(() => ({ currentUser: { workspace: '' } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

let root: string;

function writeYaml(file: string, data: object): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump(data), 'utf-8');
}

function writeStats(ws: string, states: Record<number, string>): void {
  const ads = Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { current: { state }, history: {} }]));
  seedAdStats(ws, { last_updated: '', ads });
}

async function put(relFile: string, body: object): Promise<Response> {
  return PUT(
    new NextRequest(`http://localhost/api/ads/by-file/${relFile}`, { method: 'PUT', body: JSON.stringify(body) }),
    { params: Promise.resolve({ filename: relFile.split('/') }) },
  );
}

async function putActive(ws: string, relFile: string, active: boolean): Promise<string> {
  const res = await put(relFile, { active });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { file: string };
  expect(fs.existsSync(path.join(ws, body.file))).toBe(true);
  return body.file;
}

describe.each([
  ['single-user (workspace = BOT_DIR)', (r: string) => r],
  ['multi-user (workspace = BOT_DIR/users/u1)', (r: string) => path.join(r, 'users', 'u1')],
])('PUT /api/ads/by-file active toggle — %s', (_mode, workspaceOf) => {
  let ws: string;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'by-file-route-'));
    process.env.BOT_DIR = root;
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
    currentUser.workspace = ws;
  });

  afterEach(async () => {
    fs.rmSync(root, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('deactivating a published ad moves it to archive/downloads/', async () => {
    writeYaml(path.join(ws, 'downloaded-ads/ad_1/ad_1.yaml'), { id: 1, title: 'X', active: true });
    expect(await putActive(ws, 'downloaded-ads/ad_1/ad_1.yaml', false)).toBe('archive/downloads/ad_1/ad_1.yaml');
  });

  it('deactivating a draft moves it to archive/ads/', async () => {
    writeYaml(path.join(ws, 'ads/ad_d/ad_d.yaml'), { title: 'D', active: true });
    expect(await putActive(ws, 'ads/ad_d/ad_d.yaml', false)).toBe('archive/ads/ad_d/ad_d.yaml');
  });

  it('activating archived ads moves them back to their origin', async () => {
    writeYaml(path.join(ws, 'archive/downloads/ad_2/ad_2.yaml'), { id: 2, title: 'Y', active: false });
    writeYaml(path.join(ws, 'archive/ads/ad_e/ad_e.yaml'), { title: 'E', active: false });
    expect(await putActive(ws, 'archive/downloads/ad_2/ad_2.yaml', true)).toBe('downloaded-ads/ad_2/ad_2.yaml');
    expect(await putActive(ws, 'archive/ads/ad_e/ad_e.yaml', true)).toBe('ads/ad_e/ad_e.yaml');
  });

  it('deactivating a reserved ad (KA "paused") keeps it in place — it is still online', async () => {
    writeYaml(path.join(ws, 'downloaded-ads/ad_3/ad_3.yaml'), { id: 3, title: 'R', active: true });
    writeStats(ws, { 3: 'paused' });
    expect(await putActive(ws, 'downloaded-ads/ad_3/ad_3.yaml', false)).toBe('downloaded-ads/ad_3/ad_3.yaml');
  });

  it('"Versand prüfen": the active toggle keeps the flag, saving shipping settings clears it', async () => {
    const file = 'downloaded-ads/ad_4/ad_4.yaml';
    writeYaml(path.join(ws, file), { id: 4, title: 'V', active: true, shipping_type: 'SHIPPING', shipping_options: [], sell_directly: false });
    await updateShippingReview(ws, new Map([[4, true]]));

    expect((await put(file, { active: true })).status).toBe(200);
    expect(loadShippingReviewIds(ws).has(4)).toBe(true);

    expect((await put(file, { shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] })).status).toBe(200);
    expect(loadShippingReviewIds(ws).has(4)).toBe(false);
  });
});

describe('DELETE /api/ads/by-file image globs', () => {
  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'by-file-delete-'));
    process.env.BOT_DIR = root;
    currentUser.workspace = path.join(root, 'users', 'u1');
    fs.mkdirSync(currentUser.workspace, { recursive: true });
  });

  afterEach(async () => {
    fs.rmSync(root, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('deletes own images but leaves files outside the ad folder untouched', async () => {
    const ws = currentUser.workspace;
    const foreign = path.join(root, 'users', 'u2', 'ads', 'ad_x', 'keep.jpg');
    fs.mkdirSync(path.dirname(foreign), { recursive: true });
    fs.writeFileSync(foreign, 'x');
    writeYaml(path.join(ws, 'ads/ad_1/ad_1.yaml'), { title: 'Mine', images: ['own.jpg', '../../../u2/ads/**/*.jpg'] });
    fs.writeFileSync(path.join(ws, 'ads/ad_1/own.jpg'), 'x');

    const res = await DELETE(
      new NextRequest('http://localhost/api/ads/by-file/ads/ad_1/ad_1.yaml', { method: 'DELETE' }),
      { params: Promise.resolve({ filename: ['ads', 'ad_1', 'ad_1.yaml'] }) },
    );
    expect(res.status).toBe(200);
    expect(fs.existsSync(path.join(ws, 'ads/ad_1/own.jpg'))).toBe(false);
    expect(fs.existsSync(foreign)).toBe(true);
  });

  it('does not delete config.yaml (not an ad file)', async () => {
    const cfg = path.join(currentUser.workspace, 'config.yaml');
    fs.writeFileSync(cfg, 'a: 1\n');
    const res = await DELETE(
      new NextRequest('http://localhost/api/ads/by-file/config.yaml', { method: 'DELETE' }),
      { params: Promise.resolve({ filename: ['config.yaml'] }) },
    );
    expect(res.status).toBe(404);
    expect(fs.existsSync(cfg)).toBe(true);
  });
});

describe('ads leaving their folder take their queue entry with them', () => {
  let ws: string;
  const entry = (file: string): QueueEntry => ({ file, kind: 'due', enqueuedAt: '2026-12-14T08:00:00Z', feesConfirmed: true, inGeneralQuota: true, keepOld: false, source: 'manual' });

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'by-file-queue-'));
    process.env.BOT_DIR = root;
    ws = path.join(root, 'users', 'u1');
    currentUser.workspace = ws;
    writeYaml(path.join(ws, 'ads/ad_1/ad_1.yaml'), { id: 1, title: 'A', active: true });
    writeYaml(path.join(ws, 'ads/ad_2/ad_2.yaml'), { id: 2, title: 'B', active: true });
    await writeQueue(ws, { entries: [entry('ads/ad_1/ad_1.yaml'), entry('ads/ad_2/ad_2.yaml')], reserved: [] });
  });

  afterEach(async () => {
    fs.rmSync(root, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('DELETE removes the ad from the queue', async () => {
    const res = await DELETE(
      new NextRequest('http://localhost/api/ads/by-file/ads/ad_1/ad_1.yaml', { method: 'DELETE' }),
      { params: Promise.resolve({ filename: ['ads', 'ad_1', 'ad_1.yaml'] }) },
    );
    expect(res.status).toBe(200);
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ads/ad_2/ad_2.yaml']);
  });

  it('deactivating an ad (archive move) removes it from the queue', async () => {
    expect((await put('ads/ad_2/ad_2.yaml', { active: false })).status).toBe(200);
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ads/ad_1/ad_1.yaml']);
  });

  it('a failed delete (unknown file) leaves the queue alone', async () => {
    const res = await DELETE(
      new NextRequest('http://localhost/api/ads/by-file/ads/none/none.yaml', { method: 'DELETE' }),
      { params: Promise.resolve({ filename: ['ads', 'none', 'none.yaml'] }) },
    );
    expect(res.status).toBe(404);
    expect(readQueue(ws).entries).toHaveLength(2);
  });
});
