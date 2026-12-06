import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let dir: string;
let botCmd: string;

function writeFakeBot(commands: string[]): void {
  const help = ['Commands:', ...commands.map((c) => `  ${c} - does ${c}`), '', 'Options:'].join('\\n');
  fs.writeFileSync(botCmd, `#!/bin/sh\nprintf '${help}\\n'\n`, { mode: 0o755 });
}

// BOT_CMD is read at module load, so each test imports a fresh module instance
// (intentional module-loading boundary, not a static-import candidate).
async function loadModule() {
  vi.resetModules();
  return import('../compatibility');
}

describe('installed bot command detection (existing installs keep older binaries)', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-cmds-'));
    botCmd = path.join(dir, 'kleinanzeigen-bot');
    process.env.BOT_CMD = botCmd;
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    delete process.env.BOT_CMD;
  });

  it('an older bot without reserve/activate/list gets a clear error instead of a failing job', async () => {
    writeFakeBot(['publish', 'delete', 'extend']);
    const { unsupportedBotCommandMessage } = await loadModule();

    expect(await unsupportedBotCommandMessage('reserve')).toContain('„reserve“');
    expect(await unsupportedBotCommandMessage('extend')).toBeNull();
  });

  it('picks up new commands after a bot update (binary changed)', async () => {
    writeFakeBot(['publish']);
    const { getInstalledBotCommands } = await loadModule();
    expect(await getInstalledBotCommands()).toEqual(['publish']);

    writeFakeBot(['publish', 'reserve', 'activate']);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(botCmd, later, later);
    expect(await getInstalledBotCommands()).toEqual(['publish', 'reserve', 'activate']);
  });

  it('does not block anything when the binary is missing (unknown, not "unsupported")', async () => {
    const { getInstalledBotCommands, unsupportedBotCommandMessage } = await loadModule();
    expect(await getInstalledBotCommands()).toBeNull();
    expect(await unsupportedBotCommandMessage('reserve')).toBeNull();
  });

  it('a bot update that adds `login` (#1361) is reported as covered, while other new commands still warn', async () => {
    // "constructor" guards the lookup: it must not resolve via Object.prototype.
    writeFakeBot(['publish', 'login', 'brand-new', 'constructor']);
    const { checkCompatibility } = await loadModule();
    const byCommand = Object.fromEntries(checkCompatibility().commands.map((c) => [c.command, c.status]));

    expect(byCommand.login).toBe('ok');
    expect(byCommand['brand-new']).toBe('warning');
    expect(byCommand.constructor).toBe('warning');
  });

  it('the latest bot help (draft, fields, sync-status, --category) is fully covered: no warning, no error', async () => {
    const fixture = path.join(__dirname, 'fixtures', 'bot-help-latest.txt');
    fs.writeFileSync(botCmd, `#!/bin/sh\ncat '${fixture}'\n`, { mode: 0o755 });
    const { checkCompatibility } = await loadModule();
    const result = checkCompatibility();
    const byCommand = Object.fromEntries(result.commands.map((c) => [c.command, c.status]));

    expect([byCommand.draft, byCommand.fields, byCommand['sync-status']]).toEqual(['ok', 'ok', 'ok']);
    expect(result.flags.filter((f) => f.status !== 'ok')).toEqual([]);
    expect(result.commands.filter((c) => c.status !== 'ok')).toEqual([]);
    expect(result.overallStatus).toBe('ok');
  });
});
