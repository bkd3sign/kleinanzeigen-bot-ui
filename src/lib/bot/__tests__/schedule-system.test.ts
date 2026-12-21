import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { isSystemSchedule, DEFAULT_SCHEDULE_IDS } from '../schedule-system';

let botDir: string;

async function loadScheduler() {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  vi.doMock('@/lib/bot/runner', () => ({ BOT_DIR: botDir }));
  return import('../scheduler');
}

const entry = (id: string, created_by?: string) => ({ id, name: id, command: 'verify', cron: '0 6 * * *', enabled: false, ...(created_by ? { created_by } : {}) });

beforeEach(() => { botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-system-')); });
afterEach(() => { delete process.env.BOT_DIR; fs.rmSync(botDir, { recursive: true, force: true }); });

describe('isSystemSchedule', () => {
  it.each(DEFAULT_SCHEDULE_IDS)('treats the default %s as system', (id) => {
    expect(isSystemSchedule({ id, created_by: 'system' })).toBe(true);
  });

  it('treats an entry owned by the app as system whatever its id', () => {
    expect(isSystemSchedule({ id: 'old-nightly', created_by: 'system' })).toBe(true);
  });

  it.each(['custom-abc', 'demo-publish-daily', 'anything'])('treats %s owned by a user as their own', (id) => {
    expect(isSystemSchedule({ id, created_by: 'u1' })).toBe(false);
  });
});

describe('default ids', () => {
  it('match the schedules the scheduler creates on a fresh install', async () => {
    const { loadSchedules } = await loadScheduler();
    expect(loadSchedules().map((s) => s.id).sort()).toEqual([...DEFAULT_SCHEDULE_IDS].sort());
    expect(loadSchedules().every((s) => isSystemSchedule(s))).toBe(true);
  });
});

describe.each([
  ['single-user', ['u1']],
  ['multi-user', ['u1', 'u2']],
])('removeSchedule (%s)', (_mode, users) => {
  it('never removes a default, in either mode', async () => {
    fs.writeFileSync(path.join(botDir, 'users.yaml'), `users:\n${users.map((id) => `  - id: ${id}\n    email: ${id}@x.de\n    role: owner`).join('\n')}\ninvites: []\n`);
    const { removeSchedule, loadSchedules } = await loadScheduler();
    for (const id of DEFAULT_SCHEDULE_IDS) expect(removeSchedule(id)).toBe(false);
    expect(loadSchedules().map((s) => s.id).sort()).toEqual([...DEFAULT_SCHEDULE_IDS].sort());
  });
});

describe('removeSchedule', () => {
  it('refuses the defaults and entries owned by the app, removes every other one', async () => {
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
      entry('old-nightly', 'system'), entry('demo-publish-daily', 'u1'), entry('custom-1', 'u1'),
    ] }));
    const { removeSchedule, loadSchedules } = await loadScheduler();
    for (const id of DEFAULT_SCHEDULE_IDS) expect(removeSchedule(id)).toBe(false);
    expect(removeSchedule('old-nightly')).toBe(false);
    expect(removeSchedule('demo-publish-daily')).toBe(true);
    expect(removeSchedule('custom-1')).toBe(true);
    expect(removeSchedule('missing')).toBe(false);
    const ids = loadSchedules().map((s) => s.id);
    expect(ids).toContain('old-nightly');
    expect(ids).not.toContain('demo-publish-daily');
    expect(ids).not.toContain('custom-1');
  });
});
