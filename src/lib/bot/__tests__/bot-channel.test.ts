import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { channelUpdateState, readInstalledChannel, writeInstalledChannel, sha256File, inferInstalledChannel, defaultChannelChoice } from '../bot-channel';

describe('inferInstalledChannel', () => {
  const shas = { latest: 'L', preview: 'P' };

  it('takes the channel whose release digest matches the installed binary', () => {
    expect(inferInstalledChannel(null, 'P', shas)).toBe('preview');
  });

  // A Docker image or install.sh may have replaced the binary since the last GUI update.
  it('prefers a digest match over the recorded channel', () => {
    expect(inferInstalledChannel('latest', 'P', shas)).toBe('preview');
  });

  it('falls back to the recorded channel for an older build', () => {
    expect(inferInstalledChannel('latest', 'X', shas)).toBe('latest');
    expect(inferInstalledChannel(null, 'X', shas)).toBeNull();
  });
});

describe('defaultChannelChoice', () => {
  it('is null when neither channel has a different build', () => {
    expect(defaultChannelChoice('latest', { latest: 'current', preview: 'current' })).toBeNull();
  });

  it('preselects the installed channel when it has a new build', () => {
    expect(defaultChannelChoice('preview', { latest: 'switch', preview: 'update' })).toBe('preview');
  });

  it('otherwise preselects the channel with a different build, stable first', () => {
    expect(defaultChannelChoice('latest', { latest: 'current', preview: 'switch' })).toBe('preview');
    expect(defaultChannelChoice(null, { latest: 'install', preview: 'install' })).toBe('latest');
  });
});

describe('channelUpdateState', () => {
  // Rolling tags (2026+<sha>) cannot be ordered: only the digest tells whether the build differs.
  it('is current when the installed binary has the release digest, whatever the channel', () => {
    expect(channelUpdateState({ installedChannel: 'preview', selected: 'latest', installedSha: 'a', releaseSha: 'a' })).toBe('current');
  });

  it('offers an update for a different build on the installed channel', () => {
    expect(channelUpdateState({ installedChannel: 'latest', selected: 'latest', installedSha: 'a', releaseSha: 'b' })).toBe('update');
  });

  it('offers a switch, not an update, for the other channel (may be an older build)', () => {
    expect(channelUpdateState({ installedChannel: 'preview', selected: 'latest', installedSha: 'a', releaseSha: 'b' })).toBe('switch');
  });

  it('offers a neutral install when the installed channel is unknown', () => {
    expect(channelUpdateState({ installedChannel: null, selected: 'preview', installedSha: 'a', releaseSha: 'b' })).toBe('install');
    expect(channelUpdateState({ installedChannel: 'latest', selected: 'latest', installedSha: null, releaseSha: 'b' })).toBe('install');
  });
});

describe('installed channel setting', () => {
  let dir: string;
  const savedBotDir = process.env.BOT_DIR;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-channel-'));
    process.env.BOT_DIR = dir;
  });
  afterEach(() => {
    if (savedBotDir === undefined) delete process.env.BOT_DIR;
    else process.env.BOT_DIR = savedBotDir;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips the channel', async () => {
    await writeInstalledChannel(dir, 'preview');
    expect(readInstalledChannel(dir)).toBe('preview');
  });

  it('returns null when nothing is stored or the stored value is not a known channel', () => {
    expect(readInstalledChannel(dir)).toBeNull();
    fs.mkdirSync(path.join(dir, '.data'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.data', 'settings.json'), JSON.stringify({ version: 1, values: { 'bot.channel': 'nightly' }, revisions: {} }));
    expect(readInstalledChannel(dir)).toBeNull();
  });

  it('hashes a file and returns null when it does not exist', async () => {
    const file = path.join(dir, 'bin');
    fs.writeFileSync(file, 'abc');
    expect(await sha256File(file)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256File(path.join(dir, 'missing'))).toBeNull();
  });
});
