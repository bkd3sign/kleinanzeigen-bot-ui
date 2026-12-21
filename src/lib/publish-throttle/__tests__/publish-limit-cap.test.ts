import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const h = vi.hoisted(() => ({
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: string, _vis?: boolean, options?: { files?: string[] }) => ({ job_id: 'j1', command, ...options })),
}));
vi.mock('@/lib/bot/jobs', () => ({ startJob: h.startJob, jobs: new Map(), withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => null,
  getUserWorkspace: () => undefined,
}));

import { submitPublish } from '../enqueue';
import { readQueue } from '../store';
import { goodsLeaf, requiredAttributesOf } from './leaf-categories';
import { protectionOn } from './protection';

const GOODS = goodsLeaf().category;
let ws: string;

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-limit-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  h.startJob.mockReset().mockImplementation((command, _ws, _uid, _by, _vis, options) => ({ job_id: 'j1', command, ...options }));
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

const writeSixtyAds = () => {
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  for (let i = 0; i < 60; i++) {
    fs.writeFileSync(path.join(ws, `ads/ad_${i}.yaml`), yaml.dump({
      title: `ad${i}`, category: GOODS, special_attributes: requiredAttributesOf(GOODS),
    }));
  }
};

describe('publish limit: 20 per 3h per account', () => {
  it('caps a 60-ad submit at 20 started files', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({
      publish_limit: { enabled: true, per_window: 20, window_hours: 3, scope: 'account', resume_at_percent: 100 },
    }));
    writeSixtyAds();
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    const startedFiles = result.startedJobs.flatMap((j) => j.files ?? []);
    expect(startedFiles.length).toBe(20);
    expect(result.queued).toBe(40);
    expect(readQueue(ws).reserved.length).toBe(20);
  });

  it('with the limit off everything starts at once', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({}));
    writeSixtyAds();
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    const startedFiles = result.startedJobs.flatMap((j) => j.files ?? []);
    expect(startedFiles.length).toBe(60);
    expect(result.queued).toBe(0);
  });
});
