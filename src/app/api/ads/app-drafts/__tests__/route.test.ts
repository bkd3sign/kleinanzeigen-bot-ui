import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';

const m = vi.hoisted(() => ({ user: null as { id: string; role: string; workspace: string } | null }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
import { GET } from '../route';
import { markKaDrafts } from '@/lib/ads/ka-drafts';

let root: string;
let wsA: string;
let wsB: string;

// Mirrors the bot's import layout: <download dir>/drafts/<id>/ad_<id>.yaml.draft
const writeAppDraft = (ws: string, id: string, title: string): void => {
  const dir = path.join(ws, 'downloaded-ads', 'drafts', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `ad_${id}.yaml.draft`), `title: ${JSON.stringify(title)}\ncategory: "161/173"\n`);
};

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'app-drafts-route-'));
  process.env.BOT_DIR = root;
  wsA = path.join(root, 'a'); wsB = path.join(root, 'b');
  fs.mkdirSync(wsA); fs.mkdirSync(wsB);
  m.user = { id: 'ua', role: 'user', workspace: wsA };
});
afterEach(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const get = async (): Promise<string[]> => {
  const res = await GET(new NextRequest('http://localhost/api/ads/app-drafts'));
  return ((await res.json()).drafts as Array<{ title: string }>).map((d) => d.title);
};

describe('GET /api/ads/app-drafts', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await GET(new NextRequest('http://localhost/api/ads/app-drafts'))).status).toBe(401);
  });

  it('hides a draft whose title equals a marked ad, case-insensitive and trimmed', async () => {
    writeAppDraft(wsA, '1', 'Fahrradlampe LED');
    writeAppDraft(wsA, '2', 'Andere Anzeige');
    expect(await get()).toHaveLength(2);
    await markKaDrafts(wsA, { 'ads/a/ad_a.yaml': { saved_at: 'x', title: '  fahrradlampe led ' } });
    expect(await get()).toEqual(['Andere Anzeige']);
  });

  it('a mark of another workspace hides nothing', async () => {
    writeAppDraft(wsA, '1', 'Fahrradlampe LED');
    await markKaDrafts(wsB, { 'ads/a/ad_a.yaml': { saved_at: 'x', title: 'Fahrradlampe LED' } });
    expect(await get()).toEqual(['Fahrradlampe LED']);
  });
});
