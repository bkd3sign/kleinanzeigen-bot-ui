// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ user: { workspace: '' } as { workspace: string } | null }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (!h.user) throw new Error('Anmeldung erforderlich');
    return { id: 'u', role: 'user', workspace: h.user.workspace };
  },
}));

import { recordReputation } from '@/lib/store/history';
import { GET } from '../route';

let root: string;
let anna: string;
let ben: string;

const get = async () => (await GET(new NextRequest('http://localhost/api/data/revisions'))).json();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'data-revisions-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  anna = path.join(root, 'users', 'anna');
  ben = path.join(root, 'users', 'ben');
  fs.mkdirSync(anna, { recursive: true });
  fs.mkdirSync(ben, { recursive: true });
  h.user = { workspace: anna };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/data/revisions', () => {
  it('names the readable datasets and moves only the revision of the one that was written', async () => {
    const before = await get();
    expect(before.reputation).toBe('0');
    expect(before).not.toHaveProperty('publish-log');

    await recordReputation(anna, { ratingCount: 10 });
    const after = await get();
    expect(after.reputation).not.toBe('0');
    expect({ ...after, reputation: before.reputation }).toEqual(before);
  });

  it('does not show one user the revisions of another', async () => {
    await recordReputation(ben, { ratingCount: 77 });
    expect((await get()).reputation).toBe('0');
    h.user = { workspace: ben };
    expect((await get()).reputation).not.toBe('0');
  });

  it('is not answered without a signed-in user', async () => {
    h.user = null;
    expect((await GET(new NextRequest('http://localhost/api/data/revisions'))).status).not.toBe(200);
  });
});
