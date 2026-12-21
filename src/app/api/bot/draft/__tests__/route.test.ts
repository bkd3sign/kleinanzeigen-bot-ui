import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  unsupported: null as string | null,
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: string, _vis?: boolean, options?: { files?: string[] }) => ({ job_id: 'j1', command, status: 'queued', ...options })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/bot/compatibility', () => ({ unsupportedBotCommandMessage: async () => m.unsupported }));
import { POST } from '../route';
import { markKaDrafts } from '@/lib/ads/ka-drafts';

let root: string;
let wsA: string;
let wsB: string;

const writeAd = (ws: string, name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, category: '161/173', ...fields }));
  return rel;
};

const draft = (body: unknown) => POST(new NextRequest('http://localhost/api/bot/draft', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'draft-route-'));
  wsA = path.join(root, 'a');
  wsB = path.join(root, 'b');
  fs.mkdirSync(wsA); fs.mkdirSync(wsB);
  m.user = { id: 'ua', role: 'user', workspace: wsA };
  m.unsupported = null;
  m.startJob.mockClear();
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('POST /api/bot/draft', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await draft({})).status).toBe(401);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 when the installed bot lacks the command', async () => {
    m.unsupported = 'Der installierte Bot kennt „draft“ nicht';
    writeAd(wsA, 'a');
    const res = await draft({ files: ['ads/ad_a.yaml'] });
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toContain('draft');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts `draft --ads=new` for exactly the chosen files', async () => {
    const a = writeAd(wsA, 'a'); writeAd(wsA, 'b');
    const res = await draft({ files: [a] });
    expect(res.status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('draft --ads=new', wsA, 'ua', undefined, false, { files: [a] });
    expect((await res.json()).files).toEqual([a]);
  });

  it('without files drafts every new ad and passes verbose on', async () => {
    const a = writeAd(wsA, 'a'); writeAd(wsA, 'live', { id: 5 });
    expect((await draft({ ads: 'new', verbose: true })).status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('draft --ads=new --verbose', wsA, 'ua', undefined, false, { files: [a] });
  });

  // The bot cannot delete drafts: a run over all new ads must not save a second draft of an ad that already lies there.
  it('without files skips ads already saved as a draft, keeps uncertain ones, and answers 400 when none is left', async () => {
    const a = writeAd(wsA, 'a'); const b = writeAd(wsA, 'b'); const c = writeAd(wsA, 'c');
    await markKaDrafts(wsA, { [a]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'a' }, [c]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'c', uncertain: true } });
    expect((await draft({ ads: 'new' })).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toEqual({ files: [b, c] });
    m.startJob.mockClear();
    await markKaDrafts(wsA, { [b]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'b' }, [c]: { saved_at: '2026-12-05T10:00:00.000Z', title: 'c' } });
    const res = await draft({ ads: 'new' });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Alle neuen Anzeigen liegen schon als Entwurf bei Kleinanzeigen');
    expect(m.startJob).not.toHaveBeenCalled();
    // The marks of user A never hide user B's ads.
    const own = writeAd(wsB, 'a');
    m.user = { id: 'ub', role: 'user', workspace: wsB };
    expect((await draft({ ads: 'new' })).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toEqual({ files: [own] });
  });

  it('without files answers 400 when there is no new ad', async () => {
    writeAd(wsA, 'live', { id: 5 });
    const res = await draft({ ads: 'new' });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Keine neue Anzeige zum Speichern als Entwurf');
  });

  it('refuses anything but ads=new', async () => {
    writeAd(wsA, 'a');
    for (const ads of ['all', 'due', '12', 'new,13']) expect((await draft({ ads })).status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('words the 400 for a draft, not a publish', async () => {
    writeAd(wsA, 'live', { id: 5 }); writeAd(wsA, 'off', { active: false });
    expect((await (await draft({ files: ['ads/ad_live.yaml'] })).json()).detail).toContain('Kleinanzeigen-ID');
    expect((await (await draft({ files: ['ads/ad_off.yaml'] })).json()).detail).toContain('als Entwurf gespeichert');
  });

  it('refuses a file with an id, an unknown file, traversal and an empty list', async () => {
    writeAd(wsA, 'live', { id: 5 });
    for (const files of [['ads/ad_live.yaml'], ['ads/ad_missing.yaml'], ['../ad_x.yaml'], []]) {
      expect((await draft({ files })).status).toBe(400);
    }
    expect((await draft({ files: 'ads/ad_a.yaml' })).status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('user B cannot draft the file of user A', async () => {
    const a = writeAd(wsA, 'secret');
    m.user = { id: 'ub', role: 'user', workspace: wsB };
    const res = await draft({ files: [a] });
    expect(res.status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });
});
