import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Schedule } from '@/types/bot';

const startJob = vi.fn(() => ({ job_id: 'job-1' }));
let botDir: string;

async function loadScheduler() {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  vi.doMock('@/lib/bot/runner', () => ({ BOT_DIR: botDir }));
  vi.doMock('@/lib/bot/jobs', () => ({ startJob, jobs: new Map() }));
  return import('../scheduler');
}

function writeUsers(ids: string[]): void {
  const users = ids.map((id) => `  - id: ${id}\n    email: ${id}@x.de\n    role: owner`).join('\n');
  fs.writeFileSync(path.join(botDir, 'users.yaml'), `users:\n${users}\ninvites: []\n`);
}

const userSchedule: Schedule = {
  id: 'custom-1', name: 'x', command: 'download --ads=new', cron: '0 6 * * *', enabled: true, created_by: 'u1',
};

beforeEach(async () => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-ws-'));
  startJob.mockClear();
});

afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(botDir, { recursive: true, force: true });
});

describe('getWorkspaceForSchedule', () => {
  it('single-user: a user schedule runs in BOT_DIR when users/<id>/ does not exist', async () => {
    writeUsers(['u1']);
    const { getWorkspaceForSchedule } = await loadScheduler();
    expect(getWorkspaceForSchedule(userSchedule)).toBe(botDir);
  });

  it('multi-user: a user schedule runs in users/<id>', async () => {
    writeUsers(['u1', 'u2']);
    fs.mkdirSync(path.join(botDir, 'users', 'u1'), { recursive: true });
    const { getWorkspaceForSchedule } = await loadScheduler();
    expect(getWorkspaceForSchedule(userSchedule)).toBe(path.join(botDir, 'users', 'u1'));
  });

  it('system schedule runs in BOT_DIR', async () => {
    writeUsers(['u1', 'u2']);
    const { getWorkspaceForSchedule } = await loadScheduler();
    expect(getWorkspaceForSchedule({ ...userSchedule, created_by: 'system' })).toBe(botDir);
  });
});

describe('triggerSchedule', () => {
  it('skips a schedule whose workspace is missing instead of starting a job', async () => {
    writeUsers(['u1', 'u2']); // multi-user, but users/u1 was never created
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), `schedules:\n  - id: custom-1\n    name: x\n    command: download --ads=new\n    cron: 0 6 * * *\n    enabled: true\n    created_by: u1\n`);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('custom-1')).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });

  // After the admin deletes u2 only one user is left: getUserWorkspace('u2') would fall back to
  // BOT_DIR, and the orphaned schedule would run in the owner's root workspace on every tick.
  it('skips schedules of a deleted user instead of running them in BOT_DIR', async () => {
    writeUsers(['u1']); // u2 was deleted
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), `schedules:\n  - id: custom-2\n    name: x\n    command: download --ads=new\n    cron: 0 6 * * *\n    enabled: true\n    created_by: u2\n`);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('custom-2')).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });
});

describe('triggerSchedule of a system schedule', () => {
  const seed = `schedules:\n  - id: verify\n    name: v\n    command: verify\n    cron: 0 6 * * *\n    enabled: false\n    created_by: system\n`;

  it('multi-user: runs in the triggering user\'s workspace, never in BOT_DIR', async () => {
    writeUsers(['u1', 'u2']);
    fs.mkdirSync(path.join(botDir, 'users', 'u2'), { recursive: true });
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), seed);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('verify', 'u2')).toBe('job-1');
    expect(startJob).toHaveBeenCalledWith('verify', path.join(botDir, 'users', 'u2'), 'u2', 'verify');
  });

  it('multi-user: an unattended run (no user) is skipped instead of using BOT_DIR', async () => {
    writeUsers(['u1', 'u2']);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), seed);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('verify')).toBeNull();
    expect(startJob).not.toHaveBeenCalled();
  });

  it('single-user: the owner\'s workspace is BOT_DIR', async () => {
    writeUsers(['u1']);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), seed);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('verify', 'u1')).toBe('job-1');
    expect(startJob).toHaveBeenCalledWith('verify', botDir, 'u1', 'verify');
  });
});

describe('loadSchedules robustness', () => {
  it('keeps an unparseable schedules.yaml as .broken instead of overwriting it with defaults', async () => {
    writeUsers(['u1']);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), 'schedules: [unclosed\n  - : :');
    const { loadSchedules, initScheduler } = await loadScheduler();
    expect(loadSchedules().map((s) => s.id)).toContain('publish-new');
    initScheduler();
    expect(fs.readFileSync(path.join(botDir, 'schedules.yaml.broken'), 'utf-8')).toContain('unclosed');
  });

  it('returns defaults that callers can mutate without changing later loads', async () => {
    writeUsers(['u1']);
    const { loadSchedules } = await loadScheduler();
    loadSchedules().push({ id: 'x', name: 'x', command: 'verify', cron: '0 6 * * *', enabled: false });
    fs.rmSync(path.join(botDir, 'schedules.yaml'));
    expect(loadSchedules().some((s) => s.id === 'x')).toBe(false);
  });
});

describe('updateSchedule', () => {
  const seed = `schedules:\n  - id: custom-1\n    name: x\n    command: download --ads=new\n    cron: 0 6 * * *\n    enabled: false\n    created_by: u1\n`;

  it('ignores ownership and metadata fields, applies editable ones', async () => {
    writeUsers(['u1', 'u2']);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), seed);
    const { updateSchedule } = await loadScheduler();
    const result = updateSchedule('custom-1', {
      name: 'renamed',
      created_by: 'u2',
      forked_from: 'publish-new',
      last_run: 'now',
      id: 'other',
    } as never);
    expect(result).toMatchObject({ id: 'custom-1', name: 'renamed', created_by: 'u1' });
    expect(result?.forked_from).toBeUndefined();
    expect(result?.last_run).toBeUndefined();
  });
});

describe('triggerSchedule command re-validation', () => {
  it('rejects a stored command carrying smuggled flags', async () => {
    writeUsers(['u1']);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), `schedules:\n  - id: custom-3\n    name: x\n    command: verify --workspace-mode=xdg --config=/tmp/o.yaml\n    cron: 0 6 * * *\n    enabled: true\n    created_by: u1\n`);
    const { triggerSchedule } = await loadScheduler();
    await expect(triggerSchedule('custom-3')).rejects.toThrow('Ungültiger Bot-Befehl');
    await expect(triggerSchedule('custom-3')).rejects.toThrow(expect.objectContaining({ statusCode: 400 }));
    expect(startJob).not.toHaveBeenCalled();
  });
});
