import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('readMergedConfig for a non-owner workspace', () => {
  it('does not inherit login / ad_defaults from the root config', async () => {
    fs.writeFileSync(
      path.join(tmpDir, 'config.yaml'),
      'login:\n  username: owner@example.test\n  password: owner-secret\nad_defaults:\n  contact:\n    name: Owner\npublishing:\n  delete_old_ads: AFTER_PUBLISH\n',
    );
    const ws = path.join(tmpDir, 'users', 'b');
    fs.mkdirSync(ws, { recursive: true });

    const { readMergedConfig } = await import('../config');
    const merged = readMergedConfig(ws);
    const login = (merged.login ?? {}) as Record<string, unknown>;
    const contact = ((merged.ad_defaults ?? {}) as { contact?: { name?: string } }).contact;
    expect(login.username).not.toBe('owner@example.test');
    expect(login.password).not.toBe('owner-secret');
    expect(contact?.name).not.toBe('Owner');
    // Server-wide keys are still inherited
    expect((merged.publishing as Record<string, unknown>).delete_old_ads).toBe('AFTER_PUBLISH');
  });

  it('still returns the owner values for the root workspace', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.yaml'), 'login:\n  username: owner@example.test\n');
    const { readMergedConfig } = await import('../config');
    expect((readMergedConfig(tmpDir).login as Record<string, unknown>).username).toBe('owner@example.test');
  });
});
