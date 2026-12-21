// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/security/validation';

const { currentUser, all } = vi.hoisted(() => ({
  currentUser: { id: 'a', role: 'user', workspace: '', unauthenticated: false },
  all: { workspaces: [] as string[] },
}));
vi.mock('@/lib/auth/middleware', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getCurrentUser: async () => {
    if (currentUser.unauthenticated) throw new ApiError(401, 'Anmeldung erforderlich');
    return { ...currentUser };
  },
}));
vi.mock('@/lib/push/workspaces', () => ({ allWorkspaces: () => all.workspaces }));

import { GET } from '../route';

let root: string;
const ws = (id: string) => path.join(root, 'users', id);
const savedBotDir = process.env.BOT_DIR;

/** A failed write of `quota` that no later write has fixed. */
const failWrite = (dir: string, dataset: string) => {
  fs.mkdirSync(path.join(dir, '.data'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.data', 'journal.jsonl'),
    `${JSON.stringify({ at: '2026-12-17T08:00:00.000Z', event: 'write-failed', file: `${dataset}.json`, path: `${dataset}.json`, code: 'ENOSPC' })}\n`,
  );
};
const names = async () => ((await (await GET(new NextRequest('http://localhost/api/system/store-health'))).json()) as { issues: { name: string }[] }).issues.map((i) => i.name);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-health-route-'));
  process.env.BOT_DIR = root;
  all.workspaces = [root, ws('a'), ws('b')];
  failWrite(ws('a'), 'quota');
  failWrite(ws('b'), 'jobs');
  currentUser.unauthenticated = false;
  currentUser.id = 'a';
  currentUser.role = 'user';
  currentUser.workspace = ws('a');
});
afterEach(() => {
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/system/store-health', () => {
  it('rejects an unauthenticated request', async () => {
    currentUser.unauthenticated = true;
    expect((await GET(new NextRequest('http://localhost/api/system/store-health'))).status).toBe(401);
  });

  it('a user sees only the problems of their own workspace', async () => {
    expect(await names()).toEqual(['quota']);
    currentUser.id = 'b';
    currentUser.workspace = ws('b');
    expect(await names()).toEqual(['jobs']);
  });

  it('an admin sees the problems of every workspace', async () => {
    currentUser.role = 'admin';
    expect((await names()).sort()).toEqual(['jobs', 'quota']);
  });
});
