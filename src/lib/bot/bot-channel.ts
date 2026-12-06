import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export type BotChannel = 'latest' | 'preview';
export const BOT_CHANNELS: readonly BotChannel[] = ['latest', 'preview'];

/** What the About dialog offers for the selected channel. */
export type ChannelUpdateState = 'current' | 'update' | 'switch' | 'install';

// Channel of the binary the GUI installed last; the binary is shared by all users (BOT_DIR/bot).
const CHANNEL_FILE = path.join('.temp', 'bot-channel.json');

export function isBotChannel(value: unknown): value is BotChannel {
  return value === 'latest' || value === 'preview';
}

export function readInstalledChannel(botDir: string): BotChannel | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(botDir, CHANNEL_FILE), 'utf-8')) as { channel?: unknown };
    return isBotChannel(data.channel) ? data.channel : null;
  } catch {
    return null;
  }
}

export function writeInstalledChannel(botDir: string, channel: BotChannel): void {
  const file = path.join(botDir, CHANNEL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ channel }), 'utf-8');
}

/** Lowercase hex SHA256 of a file, or null when it cannot be read (bot not installed yet). */
export async function sha256File(filePath: string): Promise<string | null> {
  try {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  } catch {
    return null;
  }
}

/**
 * Rolling tags (2026+<sha>) cannot be ordered, so "newer" is unknowable: compare digests. A different
 * build on the installed channel is an update; the other channel is a switch and may be older.
 */
export function channelUpdateState(opts: {
  installedChannel: BotChannel | null;
  selected: BotChannel;
  installedSha: string | null;
  releaseSha: string;
}): ChannelUpdateState {
  if (opts.installedSha === opts.releaseSha) return 'current';
  if (!opts.installedSha || !opts.installedChannel) return 'install';
  return opts.installedChannel === opts.selected ? 'update' : 'switch';
}

/**
 * Channel of the installed binary: the channel whose release digest it matches (a Docker image or
 * install.sh may have swapped it since the last GUI update), else the recorded one, else unknown.
 */
export function inferInstalledChannel(
  recorded: BotChannel | null,
  installedSha: string | null,
  releaseShas: Record<BotChannel, string>,
): BotChannel | null {
  return BOT_CHANNELS.find((c) => installedSha !== null && releaseShas[c] === installedSha) ?? recorded;
}

/** Channel the dropdown preselects after a check; null hides it (nothing new in either channel). */
export function defaultChannelChoice(
  installed: BotChannel | null,
  states: Record<BotChannel, ChannelUpdateState>,
): BotChannel | null {
  if (installed && states[installed] !== 'current') return installed;
  return BOT_CHANNELS.find((c) => states[c] !== 'current') ?? null;
}