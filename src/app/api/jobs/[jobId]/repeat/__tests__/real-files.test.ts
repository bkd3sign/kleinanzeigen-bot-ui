import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

// The REAL file validator and ad list (the sibling test mocks them): „Wiederholen“ of a partial publish must cope
// with what happened since — a partly worked run, a scheduled due run, a moved file.
const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  jobs: new Map<string, Record<string, unknown>>(),
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: unknown, _vis?: boolean, options?: Record<string, unknown>) => ({ job_id: 'new', command, status: 'queued', ...options })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, jobs: m.jobs, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'auto' } }), readConfig: () => ({}), adDefaultRepublicationInterval: () => undefined }));
// One account: the throttle reads the other accounts' queues from the users file, which the test must not see.
vi.mock('@/lib/yaml/users', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), loadUsers: () => null }));

import { POST } from '../route';
import { goodsLeaf, requiredAttributesOf } from '@/lib/publish-throttle/__tests__/leaf-categories';

const GOODS = goodsLeaf().category;

let ws: string;
const writeAd = (name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  const category = typeof fields.category === 'string' ? fields.category : GOODS;
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: `Titel ${name}`, special_attributes: requiredAttributesOf(category), ...fields, category }));
  return rel;
};
const job = (command: string, files: string[]) => m.jobs.set('old', { job_id: 'old', command, status: 'failed', workspace: ws, user_id: 'u1', output: '', files });
const repeat = () => POST(new NextRequest('http://localhost/api/jobs/old/repeat', { method: 'POST' }), { params: Promise.resolve({ jobId: 'old' }) });
const startedFiles = () => (m.startJob.mock.calls.at(-1)?.[5] as { files?: string[] }).files;

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'repeat-files-'));
  process.env.BOT_DIR = ws;
  m.user = { id: 'u1', role: 'owner', workspace: ws };
  m.jobs.clear();
  m.startJob.mockClear();
});
afterEach(() => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('repeat of a partial `publish --ads=new`', () => {
  it('drops the ads that got an id meanwhile and retries the rest (the run partly worked)', async () => {
    const done = writeAd('done', { id: 4711 });
    const failed = writeAd('failed');
    job('publish --ads=new', [done, failed]);
    const res = await repeat();
    expect(res.status).toBe(200);
    expect(startedFiles()).toEqual([failed]);
  });

  it('answers 400 „Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht“ when nothing is left', async () => {
    job('publish --ads=new', [writeAd('a', { id: 1 }), writeAd('b', { id: 2 })]);
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('names an archived ad by its title, not by a position', async () => {
    const rel = writeAd('x', { title: 'Sofa Geändert' });
    fs.mkdirSync(path.join(ws, 'archive'), { recursive: true });
    fs.renameSync(path.join(ws, rel), path.join(ws, 'archive', path.basename(rel)));
    job('publish --ads=new', [`archive/${path.basename(rel)}`, writeAd('other')]);
    const res = await repeat();
    expect(res.status).toBe(400);
    const { detail } = await res.json();
    expect(detail).toContain('„Sofa Geändert“');
    expect(detail).not.toMatch(/Anzeigendatei \d/);
  });
  it('drops a file that is gone (download --ads=all removes the ads/ copy of online ads) like a published one', async () => {
    const failed = writeAd('failed');
    job('publish --ads=new', ['ads/ad_weg.yaml', failed]);
    const res = await repeat();
    expect(res.status).toBe(200);
    expect(startedFiles()).toEqual([failed]);
  });

  it('says all are published when the rest of the run was published or removed', async () => {
    job('publish --ads=new', ['ads/ad_weg.yaml', writeAd('done', { id: 3 })]);
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht');
  });

  it('does not call deactivated ads „published“ when only those are left', async () => {
    job('publish --ads=new', [writeAd('off', { active: false })]);
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Keine Anzeige dieses Laufs ist mehr zu veröffentlichen');
  });
});

describe('repeat of a partial run of another selector (scheduled due / all)', () => {
  it.each(['publish --ads=due', 'publish --force', 'publish --ads=all'])('keeps the published ads of `%s`', async (command) => {
    const online = writeAd('online', { id: 99, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    job(command, [online]);
    const res = await repeat();
    expect(res.status).toBe(200);
    expect(startedFiles()).toEqual([online]);
  });
});

describe('repeat after a run that already published some ads (every selector)', () => {
  const STARTED = '2026-12-13T10:00:00.000Z';
  const jobSince = (command: string, files: string[]) => m.jobs.set('old', { job_id: 'old', command, status: 'failed', workspace: ws, user_id: 'u1', output: '', files, started_at: STARTED });

  it.each(['publish --ads=new', 'publish --ads=due', 'publish --force', 'publish --ads=all'])('repeats only the ads of `%s` the run did not publish', async (command) => {
    const done = writeAd('done', { id: 10, created_on: '2026-12-13T10:10:00.000Z', updated_on: '2026-12-13T10:10:00.000Z' });
    // With `--ads=new` the validator itself drops published ads (they have an id), so the open one is a new ad there.
    const open = writeAd('open', { ...(command.endsWith('new') ? {} : { id: 11 }), updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    jobSince(command, [done, open]);
    const res = await repeat();
    expect(res.status).toBe(200);
    expect(startedFiles()).toEqual([open]);
  });

  it('refuses to run again when every ad of the run was published', async () => {
    const done = writeAd('done', { id: 10, created_on: '2026-12-13T10:10:00.000Z', updated_on: '2026-12-13T10:10:00.000Z' });
    jobSince('publish --ads=due', [done]);
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Alle Anzeigen dieses Laufs sind bereits veröffentlicht – kein erneuter Lauf');
    expect(m.startJob).not.toHaveBeenCalled();
  });
});
