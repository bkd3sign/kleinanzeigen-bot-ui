import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'health-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const CONFIG = {
  login: { username: 'max@example.test', password: 'secret-pw' },
  ad_defaults: { contact: { name: 'Max', zipcode: '10115' } },
  browser: { arguments: ['--x'] },
};

function seedCliWorkspace() {
  fs.writeFileSync(path.join(tmpDir, 'config.yaml'), yaml.dump(CONFIG));
  fs.mkdirSync(path.join(tmpDir, 'ads', 'a1'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'ads', 'a1', 'ad_a1.yaml'), 'title: Test\n');
}

async function health() {
  const { GET } = await import('../route');
  return GET(new NextRequest('http://localhost/api/system/health'));
}

function readConfig(dir: string) {
  return yaml.load(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf-8')) as Record<string, unknown>;
}

describe('GET /api/system/health — auto-migration of a CLI workspace', () => {
  it('single-user (workspace === BOT_DIR): creates users.yaml but keeps login, ad_defaults and ads in place', async () => {
    seedCliWorkspace();
    const res = await health();
    expect(res.status).toBe(200);

    expect(fs.existsSync(path.join(tmpDir, 'users.yaml'))).toBe(true);
    const cfg = readConfig(tmpDir);
    expect(cfg.login).toEqual(CONFIG.login);
    expect(cfg.ad_defaults).toEqual(CONFIG.ad_defaults);
    expect(cfg.browser).toEqual(CONFIG.browser);
    expect(fs.existsSync(path.join(tmpDir, 'ads', 'a1', 'ad_a1.yaml'))).toBe(true);
  });

  it('workspace !== BOT_DIR (users/<id> already exists): moves user keys and ads there, strips them from root', async () => {
    seedCliWorkspace();
    const userWs = path.join(tmpDir, 'users', 'max_example.test');
    fs.mkdirSync(userWs, { recursive: true });

    await health();

    const userCfg = readConfig(userWs);
    expect(userCfg.login).toEqual(CONFIG.login);
    expect(userCfg.ad_defaults).toEqual(CONFIG.ad_defaults);
    const rootCfg = readConfig(tmpDir);
    expect(rootCfg.login).toBeUndefined();
    expect(rootCfg.ad_defaults).toBeUndefined();
    expect(rootCfg.browser).toEqual(CONFIG.browser);
    expect(fs.existsSync(path.join(userWs, 'ads', 'a1', 'ad_a1.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, 'ads', 'a1'))).toBe(false);
  });
});
