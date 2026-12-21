// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ user: { value: null as null | { id: string; role: string; workspace: string } } }));
vi.mock('@/lib/auth/middleware', async () => {
  const { ApiError } = await import('@/lib/security/validation'); // the factory is hoisted above static imports
  return {
    getCurrentUser: async () => {
      if (!h.user.value) throw new ApiError(401, 'Anmeldung erforderlich');
      return h.user.value;
    },
  };
});

import { dayKey } from '@/lib/format-date';
import { dataset } from '@/lib/store/dataset';
import { recordReputation } from '@/lib/store/history';
import { cachedSize, forgetSizes } from '@/lib/store/workspace-size';
import { CLEAR_HISTORY_PHRASE } from '@/validation/schemas';
import { DELETE, GET, POST } from '../route';

let root: string;
let anna: string;
let ben: string;
const as = (id: string, ws: string) => { h.user.value = { id, role: 'user', workspace: ws }; };
const get = () => GET(new NextRequest('http://localhost/api/data/history'));
const del = (body: unknown) => DELETE(new NextRequest('http://localhost/api/data/history', { method: 'DELETE', body: JSON.stringify(body) }));
const days = (ws: string) => dataset('reputation', ws).months().flatMap(m => dataset('reputation', ws).entriesOf(m)).length;
const ago = (n: number) => new Date(Date.now() - n * 24 * 3600_000);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'history-route-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  forgetSizes();
  anna = path.join(root, 'users', 'anna');
  ben = path.join(root, 'users', 'ben');
  fs.mkdirSync(anna, { recursive: true });
  fs.mkdirSync(ben, { recursive: true });
  as('anna', anna);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('/api/data/history', () => {
  it('needs a signed-in user', async () => {
    h.user.value = null;
    expect((await get()).status).toBe(401);
    expect((await del({ confirm: CLEAR_HISTORY_PHRASE })).status).toBe(401);
  });

  it('user B cannot read A: each user gets the size of his own workspace', async () => {
    fs.mkdirSync(path.join(anna, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(anna, 'ads', 'a.yaml'), 'x'.repeat(1000));
    fs.mkdirSync(path.join(ben, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(ben, 'ads', 'b.yaml'), 'y'.repeat(10));
    await recordReputation(anna, { ratingCount: 1 }, ago(4));

    expect((await (await get()).json()).size).toBeNull();
    await vi.waitFor(() => expect(cachedSize(anna)).not.toBeNull());
    const own = (await (await get()).json()).size;
    expect(own.categories.ads.bytes).toBe(1000);
    expect(own.oldest).toBe(dayKey(ago(4)));

    as('ben', ben);
    await get();
    await vi.waitFor(() => expect(cachedSize(ben)).not.toBeNull());
    const bens = (await (await get()).json()).size;
    expect(bens.categories.ads.bytes).toBe(10);
    expect(bens.oldest).toBeNull();
  });

  it('answers with the retention periods', async () => {
    expect((await (await get()).json()).retention).toEqual({ ads: '1y', account: 'unlimited' });
  });

  it('„Aktualisieren“ starts a new measurement and answers at once', async () => {
    const res = await POST(new NextRequest('http://localhost/api/data/history', { method: 'POST', body: JSON.stringify({ action: 'refresh' }) }));
    expect(res.status).toBe(202);
    await vi.waitFor(() => expect(cachedSize(anna)).not.toBeNull());
    expect((await POST(new NextRequest('http://localhost/api/data/history', { method: 'POST', body: '{}' }))).status).toBe(400);
  });

  it('user deletes own history with "VERLAUF LÖSCHEN" and nothing else of his, nothing of another user', async () => {
    await recordReputation(anna, { ratingCount: 1 }, ago(4));
    await recordReputation(ben, { ratingCount: 2 }, ago(4));
    fs.mkdirSync(path.join(anna, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(anna, 'ads', 'keep.yaml'), 'title: x');

    expect((await del({})).status).toBe(400);
    expect((await del({ confirm: 'verlauf löschen' })).status).toBe(400);
    expect(days(anna)).toBe(1);

    expect((await del({ confirm: CLEAR_HISTORY_PHRASE })).status).toBe(200);
    expect(days(anna)).toBe(0);
    expect(days(ben)).toBe(1);
    expect(fs.existsSync(path.join(anna, 'ads', 'keep.yaml'))).toBe(true);
  });
});
