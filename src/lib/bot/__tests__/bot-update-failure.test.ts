import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

// A bot build that needs AVX dies with SIGILL on older CPUs before printing anything.
const CRASHING_BINARY = Buffer.from('#!/bin/sh\nkill -ILL $$\n');
const sha256 = crypto.createHash('sha256').update(CRASHING_BINARY).digest('hex');

vi.mock('@/lib/bot/release-asset', () => ({
  botAssetName: () => 'kleinanzeigen-bot-linux-amd64',
  fetchRelease: async () => ({}),
  findReleaseAsset: () => ({ url: 'https://example.invalid/bot', sha256, size: CRASHING_BINARY.length }),
}));

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-update-'));
  fs.mkdirSync(path.join(dir, 'bot'));
  fs.writeFileSync(path.join(dir, 'bot', 'kleinanzeigen-bot'), '#!/bin/sh\necho 2026+old\n', { mode: 0o755 });
  vi.stubEnv('BOT_DIR', dir);
  vi.stubEnv('BOT_CMD', path.join(dir, 'bot', 'kleinanzeigen-bot'));
  vi.stubGlobal('fetch', async () => new Response(CRASHING_BINARY));
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('startBotUpdateJob with a new binary that crashes on start', () => {
  it('keeps the working bot, fails with exit 132 and shows the AVX hint', async () => {
    const { startBotUpdateJob } = await import('../bot-update');
    const { job, done } = startBotUpdateJob('latest', { userId: 'u1', workspace: dir });
    await done;

    expect(job.status).toBe('failed');
    expect(job.exit_code).toBe(132);
    expect(job.output).toContain('Signal SIGILL');
    expect(job.hints?.join(' ')).toContain('AVX');
    expect(fs.readFileSync(path.join(dir, 'bot', 'kleinanzeigen-bot'), 'utf8')).toContain('2026+old');
    expect(fs.existsSync(path.join(dir, 'bot', 'kleinanzeigen-bot.update-tmp'))).toBe(false);
  });
});
