import { generateVAPIDKeys } from 'web-push';
import { dataset } from '@/lib/store/dataset';
import { botDir } from '@/lib/store/file';
import { isEnvFlagOn } from './env-flag';

const DEFAULT_SUBJECT = 'https://github.com/bkd3sign/kleinanzeigen-bot-ui';

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

export function isPushDisabled(): boolean {
  return isEnvFlagOn('PUSH_DISABLED');
}

export function getVapidSubject(): string {
  return process.env.PUSH_VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;
}

/** Lazy: generated once into the dataset `push-vapid` (0600, one per installation), then read from there. */
export async function getVapidKeys(): Promise<VapidKeys> {
  const keys = dataset<VapidKeys>('push-vapid', botDir());
  const stored = keys.read();
  if (stored) return { publicKey: stored.publicKey, privateKey: stored.privateKey };
  // Two first calls at once generate twice; the lock lets the first stored pair win for both.
  const { publicKey, privateKey } = await keys.update((cur) => cur ?? generateVAPIDKeys());
  return { publicKey, privateKey };
}
