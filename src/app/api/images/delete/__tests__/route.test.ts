// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

let root: string;
const currentUser = { id: 'u', workspace: '' };

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: vi.fn(async () => currentUser) }));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdelete-test-'));
  process.env.BOT_DIR = root;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

/** Seeds ads/a/ad_a.yaml with one image in `workspace`. */
function seed(workspace: string): string {
  const adDir = path.join(workspace, 'ads', 'a');
  fs.mkdirSync(adDir, { recursive: true });
  fs.writeFileSync(path.join(adDir, 'ad_a.yaml'), yaml.dump({ title: 'A', images: ['p.jpg'] }));
  fs.writeFileSync(path.join(adDir, 'p.jpg'), 'img');
  fs.writeFileSync(path.join(adDir, 'ad_b.yaml'), yaml.dump({ title: 'B' }));
  return adDir;
}

async function del(name: string) {
  const { DELETE } = await import('../route');
  return DELETE(new NextRequest(`http://localhost/api/images/delete?file=ads/a/ad_a.yaml&name=${encodeURIComponent(name)}`, { method: 'DELETE' }));
}

describe.each([
  ['single-user (workspace === BOT_DIR)', () => root],
  ['multi-user (workspace !== BOT_DIR)', () => path.join(root, 'users', 'a')],
])('DELETE /api/images/delete — %s', (_label, workspace) => {
  it('deletes an image and removes it from the ad', async () => {
    currentUser.workspace = workspace();
    const adDir = seed(currentUser.workspace);
    const res = await del('p.jpg');
    expect(res.status).toBe(200);
    expect((await res.json()).images).toEqual([]);
    expect(fs.existsSync(path.join(adDir, 'p.jpg'))).toBe(false);
  });

  it.each(['ad_b.yaml', 'ad_a.yaml'])('refuses to delete %s: only image files can be removed', async (name) => {
    currentUser.workspace = workspace();
    const adDir = seed(currentUser.workspace);
    const res = await del(name);
    expect(res.status).toBe(400);
    expect(fs.existsSync(path.join(adDir, name))).toBe(true);
  });
});
