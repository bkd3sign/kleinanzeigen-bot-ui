import fs from 'fs';
import path from 'path';
import { generateVAPIDKeys } from 'web-push';
import { atomicWritePrivate } from './store';
import { isEnvFlagOn } from './env-flag';

const DEFAULT_SUBJECT = 'https://github.com/bkd3sign/kleinanzeigen-bot-ui';

export function isPushDisabled(): boolean {
  return isEnvFlagOn('PUSH_DISABLED');
}

export function getVapidSubject(): string {
  return process.env.PUSH_VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
}

function isKeyPair(v: unknown): v is { publicKey: string; privateKey: string } {
  const k = v as { publicKey?: unknown; privateKey?: unknown } | null;
  return !!k && typeof k.publicKey === 'string' && typeof k.privateKey === 'string' && !!k.publicKey && !!k.privateKey;
}

/** Lazy: generated once into BOT_DIR/push-vapid.json (0600), then read from there. */
export function getVapidKeys(): { publicKey: string; privateKey: string } {
  const file = path.join(process.env.BOT_DIR || process.cwd(), 'push-vapid.json');
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (isKeyPair(parsed)) return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
  } catch {
    // missing or unreadable: generate below
  }
  const keys = generateVAPIDKeys();
  atomicWritePrivate(file, JSON.stringify(keys));
  return { publicKey: keys.publicKey, privateKey: keys.privateKey };
}
