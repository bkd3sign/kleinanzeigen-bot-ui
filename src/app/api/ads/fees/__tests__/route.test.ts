import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  callKaAction: vi.fn(async () => ({ status: 'blocked' })),
  limiterCheck: vi.fn((_userId: string) => true),
}));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
// No real calls to Kleinanzeigen: the live question answers „blocked“ (the help rule decides).
vi.mock('@/lib/ka/action', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), callKaAction: m.callKaAction }));
vi.mock('@/lib/auth/rate-limiter', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), mayCallKleinanzeigen: m.limiterCheck }));

import { formatKaDate } from '@/lib/ads/status';
import { GET } from '../route';
import { POST } from '../../fee-check/route';
import { seedAdStats } from '@/lib/store/__tests__/seed';

let ws: string;
const writeAd = (name: string, fields: Record<string, unknown>): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, ...fields }));
  return rel;
};
const check = (body: unknown) => POST(new NextRequest('http://localhost/api/ads/fee-check', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fees-route-'));
  m.user = { id: 'u1', role: 'owner', workspace: ws };
  m.callKaAction.mockClear();
  m.limiterCheck.mockClear();
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('GET /api/ads/fees', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await GET(new NextRequest('http://localhost/api/ads/fees'))).status).toBe(401);
  });

  it('marks a new car from 30.000 € and leaves free ads out', async () => {
    const car = writeAd('porsche', { category: '210/216', price: 35_000 });
    writeAd('shirt', { category: '161/173', price: 10 });
    const body = await (await GET(new NextRequest('http://localhost/api/ads/fees'))).json();
    expect(Object.keys(body.notices)).toEqual([car]);
    expect(body.notices[car]).toMatchObject({ reason: 'price', price: '9,99 €' });
  });

  it('is rule-only: the list refresh never asks Kleinanzeigen and never uses the limiter', async () => {
    writeAd('porsche', { category: '210/216', price: 35_000 });
    await GET(new NextRequest('http://localhost/api/ads/fees'));
    expect(m.callKaAction).not.toHaveBeenCalled();
    expect(m.limiterCheck).not.toHaveBeenCalled();
  });

  describe('targets: the files a publish would post anew', () => {
    const targetsOf = async () => (await (await GET(new NextRequest('http://localhost/api/ads/fees'))).json()).targets as string[];
    const online = (id: number, endsInDays = 20) => ({
      current: { views: 0, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: formatKaDate(new Date(Date.now() + endsInDays * 86_400_000)) },
      history: {},
      id,
    });
    const sync = (ids: number[]) => seedAdStats(ws, {
      last_updated: new Date().toISOString(), ads: Object.fromEntries(ids.map((id) => [String(id), online(id)])),
    });
    const fresh = () => new Date().toISOString();

    it('lists a car that costs nothing yet: it is the ad the form would post', async () => {
      const draft = writeAd('draft', { category: '210/216', price: 5_000 });
      expect(await targetsOf()).toEqual([draft]);
    });

    it('leaves out inactive ads, and a published ad before the first sync (state unknown)', async () => {
      writeAd('off', { category: '210/216', price: 35_000, active: false });
      writeAd('published', { category: '210/216', price: 35_000, id: 5, updated_on: fresh(), republication_interval: 7 });
      expect(await targetsOf()).toEqual([]);
    });

    it('after a sync: a published ad that is not online is a target, an online one is not, a due one is', async () => {
      writeAd('online', { category: '210/216', price: 35_000, id: 5, updated_on: fresh(), republication_interval: 7 });
      const gone = writeAd('gone', { category: '210/216', price: 5_000, id: 6, updated_on: fresh(), republication_interval: 7 });
      const due = writeAd('due', { category: '210/216', price: 25_000, id: 7, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
      sync([5, 7]);
      expect((await targetsOf()).sort()).toEqual([due, gone].sort());
    });
  });
});

describe('POST /api/ads/fee-check', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await check({ category: '210/216', price: 35_000 })).status).toBe(401);
  });

  it('answers the notice of the form\'s values, null when free or the body is wrong', async () => {
    expect((await (await check({ category: '210/216', price: 35_000 })).json()).notice).toMatchObject({ reason: 'price' });
    expect((await (await check({ category: '210/216', price: 5_000 })).json()).notice).toBeNull();
    expect((await (await check({ category: 5 })).json()).notice).toBeNull();
  });

  it('leaves the edited ad out of the counts', async () => {
    const garage = writeAd('garage', { category: '195/197/mieten', price: 50, id: 1, created_on: new Date().toISOString() });
    // The only garage is the edited one: nothing else uses the free slot.
    expect((await (await check({ category: '195/197/mieten', price: 50, file: garage })).json()).notice).toBeNull();
  });

  it('spends Kleinanzeigen budget only for a car with a price on a cache miss; a refusal falls back to the rule (no 429)', async () => {
    await check({ category: '161/173', price: 50_000 });
    await check({ category: '195/197/mieten', price: 50 });
    await check({ category: '210/216', price: null });
    await check({ category: '210/216', price: 0 });
    expect(m.limiterCheck).not.toHaveBeenCalled();
    expect(m.callKaAction).not.toHaveBeenCalled();
    await check({ category: '210/216', price: 41_000 });
    expect(m.limiterCheck).toHaveBeenCalledWith('u1');
    expect(m.callKaAction).toHaveBeenCalledTimes(1);
    // the same question again is a cache hit (also a failed one, for a minute): no budget, no call
    await check({ category: '210/216', price: 41_000 });
    expect(m.limiterCheck).toHaveBeenCalledTimes(1);
    expect(m.callKaAction).toHaveBeenCalledTimes(1);
    // no budget left: no call, the price rule answers
    m.limiterCheck.mockReturnValueOnce(false);
    const res = await check({ category: '210/216', price: 42_000 });
    expect(res.status).toBe(200);
    expect((await res.json()).notice).toMatchObject({ source: 'help', reason: 'price' });
    expect(m.callKaAction).toHaveBeenCalledTimes(1);
  });
});
