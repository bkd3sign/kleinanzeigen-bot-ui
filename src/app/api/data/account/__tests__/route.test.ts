// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ user: { workspace: '' } }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u', role: 'user', workspace: h.user.workspace }) }));

import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import { recordReputation } from '@/lib/store/history';
import { checkKaAccount } from '@/lib/store/ka-account';
import { getSetting } from '@/lib/store/settings';
import { readReputation } from '@/lib/store/views/reputation';
import { GET, POST } from '../route';

let root: string;
let ws: string;
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/data/account', { method: 'POST', body: JSON.stringify(body) }));
const get = () => GET(new NextRequest('http://localhost/api/data/account'));

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'account-route-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  ws = path.join(root, 'users', 'anna');
  fs.mkdirSync(ws, { recursive: true });
  h.user.workspace = ws;
  await checkKaAccount(ws, 1);
  await recordReputation(ws, { ratingCount: 4 });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('/api/data/account', () => {
  it('says nothing is pending while the account is the stored one', async () => {
    expect(await (await get()).json()).toEqual({ pending: false });
    expect((await post({ choice: 'continue' })).status).toBe(409);
  });

  it('asks the question once another account was seen, and "Neu beginnen" clears the history', async () => {
    await checkKaAccount(ws, 2);
    expect(await (await get()).json()).toEqual({ pending: true, message: ACCOUNT_CHANGED_PROMPT });
    expect((await post({ choice: 'later' })).status).toBe(400);
    expect((await post({ choice: 'restart' })).status).toBe(200);
    expect(getSetting(ws, 'ka.userId')).toBe('2');
    expect(readReputation(ws, 30)).toEqual([]);
    expect(await (await get()).json()).toEqual({ pending: false });
  });

  it('"Fortsetzen" keeps the history', async () => {
    await checkKaAccount(ws, 2);
    expect((await post({ choice: 'continue' })).status).toBe(200);
    expect(readReputation(ws, 30)).toHaveLength(1);
  });
});
