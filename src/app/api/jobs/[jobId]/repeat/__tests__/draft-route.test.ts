import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  jobs: new Map<string, Record<string, unknown>>(),
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: string, _vis?: boolean, options?: { files?: string[] }) => ({ job_id: 'j2', command, status: 'queued', ...options })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ jobs: m.jobs, startJob: m.startJob, withUserLabel: (j: unknown) => j }));
import { POST } from '../route';
import { markKaDrafts } from '@/lib/ads/ka-drafts';

let ws: string;

const writeAd = (name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, category: '161/173', ...fields }));
  return rel;
};

const repeat = () => POST(new NextRequest('http://localhost/api/jobs/j1/repeat', { method: 'POST', body: '{}' }), { params: Promise.resolve({ jobId: 'j1' }) });

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'repeat-draft-'));
  m.user = { id: 'u1', role: 'user', workspace: ws };
  m.jobs.clear();
  m.startJob.mockClear();
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('POST /api/jobs/[jobId]/repeat for a draft job', () => {
  const draftJob = (files: string[]) => m.jobs.set('j1', { job_id: 'j1', command: 'draft --ads=new', status: 'failed', workspace: ws, user_id: 'u1', files });

  it('repeats `draft --ads=new` on the stored files', async () => {
    const a = writeAd('a');
    draftJob([a]);
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][0]).toBe('draft --ads=new');
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ files: [a] });
  });

  it('drops an ad that got an id meanwhile', async () => {
    const a = writeAd('a'); const b = writeAd('b', { id: 7 });
    draftJob([a, b]);
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ files: [a] });
  });

  it('answers 400 when every ad got an id meanwhile', async () => {
    const b = writeAd('b', { id: 7 });
    draftJob([b]);
    expect((await repeat()).status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  // The bot cannot delete drafts: a repeat must not make a second one for an ad that already lies there.
  it('drops ads already saved as a draft, keeps uncertain ones, and answers 400 when nothing is left', async () => {
    const a = writeAd('a'); const b = writeAd('b'); const c = writeAd('c');
    await markKaDrafts(ws, { [a]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'a' }, [c]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'c', uncertain: true } });
    draftJob([a, b, c]);
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ files: [b, c] });
    m.startJob.mockClear();
    draftJob([a]);
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Alle Anzeigen dieses Laufs liegen schon als Entwurf bei Kleinanzeigen');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('scopes a repeat of a run over all new ads to the new ads that are no draft yet', async () => {
    const a = writeAd('a'); const b = writeAd('b'); writeAd('c', { id: 9 });
    await markKaDrafts(ws, { [a]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'a' } });
    m.jobs.set('j1', { job_id: 'j1', command: 'draft --ads=new', status: 'completed_with_errors', workspace: ws, user_id: 'u1' });
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ files: [b] });
  });

  it('answers 400 when a run over all new ads is repeated and no new ad is left', async () => {
    writeAd('c', { id: 9 });
    m.jobs.set('j1', { job_id: 'j1', command: 'draft --ads=new', status: 'failed', workspace: ws, user_id: 'u1' });
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Keine neue Anzeige zum Speichern als Entwurf');
  });
});

describe('POST /api/jobs/[jobId]/repeat for other GUI-only commands', () => {
  const job = (command: string) => m.jobs.set('j1', { job_id: 'j1', command, status: 'failed', workspace: ws, user_id: 'u1' });

  it('repeats sync-status', async () => {
    job('sync-status --ads=all');
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][0]).toBe('sync-status --ads=all');
  });

  it('never repeats the mass delete of every online ad: it needs the typed phrase again', async () => {
    job('delete --ads=online-all');
    const res = await repeat();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toContain('Gefahrenzone');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('repeats a mass delete that stopped at the login wall: nothing was deleted yet', async () => {
    m.jobs.set('j1', { job_id: 'j1', command: 'delete --ads=online-all', status: 'login_required', workspace: ws, user_id: 'u1' });
    expect((await repeat()).status).toBe(200);
    expect(m.startJob.mock.calls[0][0]).toBe('delete --ads=online-all');
  });
});
