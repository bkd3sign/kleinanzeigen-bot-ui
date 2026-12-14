import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';

let sandbox: string;
const failingBot = () => '#!/bin/sh\nexit 1\n';
const workingBot = () => '#!/bin/sh\nfor a in "$@"; do case "$a" in --config=*) printf "bot_marker: from-bot\\n" > "${a#--config=}";; esac; done\n';

function installBot(content: string): string {
  const bin = path.join(sandbox, 'bot.sh');
  fs.writeFileSync(bin, content, { mode: 0o755 });
  return bin;
}

const leftovers = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('bot-defaults-'));

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'botdef-sandbox-'));
  vi.stubEnv('TMPDIR', sandbox);
  vi.resetModules();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(sandbox, { recursive: true, force: true });
});

describe('loadBotDefaults', () => {
  it('removes its temp directory when the bot fails', async () => {
    vi.stubEnv('BOT_CMD', installBot(failingBot()));
    const { loadBotDefaults } = await import('../config');
    loadBotDefaults();
    expect(leftovers()).toEqual([]);
  });

  it('removes its temp directory after a successful run too', async () => {
    vi.stubEnv('BOT_CMD', installBot(workingBot()));
    const { loadBotDefaults } = await import('../config');
    expect(loadBotDefaults()).toMatchObject({ bot_marker: 'from-bot' });
    expect(leftovers()).toEqual([]);
  });

  it('asks the bot again later after a failure instead of keeping the fallback until restart', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('BOT_CMD', installBot(failingBot()));
    const { loadBotDefaults } = await import('../config');
    expect(loadBotDefaults()).not.toHaveProperty('bot_marker');

    installBot(workingBot());
    // Within the retry window the fallback is reused (no 15 s stall per request)
    expect(loadBotDefaults()).not.toHaveProperty('bot_marker');
    vi.setSystemTime(Date.now() + 6 * 60_000);
    expect(loadBotDefaults()).toMatchObject({ bot_marker: 'from-bot' });
  });

  it('logs once per retry window when it falls back to the built-in defaults', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bin = installBot(failingBot());
    vi.stubEnv('BOT_CMD', bin);
    const { loadBotDefaults } = await import('../config');
    loadBotDefaults();
    loadBotDefaults();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(new RegExp(`^\\[config\\] bot defaults unavailable \\(${bin.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}\\): .+ — using built-in defaults$`));
    warn.mockRestore();
  });
});
