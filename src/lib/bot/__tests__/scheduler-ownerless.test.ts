import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const startJob = vi.fn((..._args: unknown[]) => ({ job_id: 'job-1', status: 'queued' }));
const recordSkippedJob = vi.fn((..._args: unknown[]) => ({ job_id: 'skipped-1' }));
const fire: Array<() => void> = [];
let botDir: string;

async function loadScheduler() {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  vi.doMock('@/lib/bot/runner', () => ({ BOT_DIR: botDir }));
  vi.doMock('@/lib/bot/jobs', () => ({ startJob, recordSkippedJob, jobs: new Map() }));
  vi.doMock('node-cron', async (importOriginal) => {
    const real = await importOriginal<typeof import('node-cron')>();
    const schedule = (_expr: string, callback: () => void) => {
      fire.push(callback);
      return { stop: () => {}, start: () => {}, destroy: () => {} };
    };
    return { ...real, default: { ...real.default, schedule } };
  });
  return import('../scheduler');
}

function seed(userIds: string[]): void {
  const users = userIds.map((id) => `  - id: ${id}\n    email: ${id}@x.de\n    role: owner`).join('\n');
  fs.writeFileSync(path.join(botDir, 'users.yaml'), `users:\n${users}\ninvites: []\n`);
  fs.writeFileSync(
    path.join(botDir, 'schedules.yaml'),
    'schedules:\n  - id: verify\n    name: v\n    command: verify\n    cron: 0 6 * * *\n    enabled: true\n    created_by: system\n',
  );
}

beforeEach(() => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-ownerless-'));
  startJob.mockClear();
  recordSkippedJob.mockClear();
  fire.length = 0;
});

afterEach(() => {
  delete process.env.BOT_DIR;
  fs.rmSync(botDir, { recursive: true, force: true });
});

describe('an enabled system schedule fired by cron', () => {
  it('multi-user: leaves a skipped job with the German reason instead of running or vanishing', async () => {
    seed(['u1', 'u2']);
    const { initScheduler } = await loadScheduler();
    initScheduler();
    expect(fire).toHaveLength(1);
    fire[0]();
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(recordSkippedJob).toHaveBeenCalledWith(
      'verify', botDir, 'scheduler', 'verify',
      expect.stringContaining('Systemplan übersprungen'),
      { kind: 'no-owner' },
    );
  });

  it('single-user: runs in BOT_DIR and records nothing as skipped', async () => {
    seed(['u1']);
    const { initScheduler } = await loadScheduler();
    initScheduler();
    fire[0]();
    expect(startJob).toHaveBeenCalledWith('verify', botDir, 'scheduler', 'verify');
    expect(recordSkippedJob).not.toHaveBeenCalled();
  });
});
