// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/bot/runner', () => ({ runBotCommand: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/push/send', () => ({ notify: vi.fn() }));

import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';
import { readQueue, writeQueue } from '@/lib/publish-throttle/store';
import { cancelJob, jobs } from '../jobs';

let root: string;
const saved = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cancel-queue-'));
  process.env.BOT_DIR = root;
  protectionOn(root);
  jobs.clear();
});
afterEach(() => {
  jobs.clear();
  if (saved === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = saved;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('cancelling a queued publish batch', () => {
  it('the queue shows the cancelled state once the background settle ran', async () => {
    await writeQueue(root, { entries: [], reserved: ['ads/a.yaml'] });
    jobs.set('j1', { job_id: 'j1', command: 'publish --ads=all', status: 'queued', started_at: new Date().toISOString(), output: '', user_id: 'u', workspace: root, files: ['ads/a.yaml'] });
    expect(cancelJob('j1')).toBe(true);
    await vi.waitFor(() => expect(readQueue(root).stop?.reason).toBe('cancelled'));
    expect(readQueue(root).reserved).toEqual([]);
  });
});
