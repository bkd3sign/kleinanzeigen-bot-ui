import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import type { QueueEntry, QueueStop } from '@/types/publish-throttle';
import { goodsLeaf, requiredAttributesOf } from '@/lib/publish-throttle/__tests__/leaf-categories';

const GOODS = goodsLeaf().category;

/** A valid, active goods ad in `dir`; returns its workspace-relative path. */
export function writeAd(dir: string, name: string): string {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(dir, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), yaml.dump({ title: name, category: GOODS, special_attributes: requiredAttributesOf(GOODS) }));
  return rel;
}

export const queueEntry = (file: string, inGeneralQuota = false): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota, keepOld: false,
});

export const stopOf = (reason: QueueStop['reason']): QueueStop => ({ reason, since: '2026-12-13T10:00:00.000Z' });

/** The root config's publish limit (`per_window` null = unlimited). */
export function setLimit(dir: string, perWindow: 5 | 10 | null, scope: 'shared' | 'account'): void {
  fs.writeFileSync(path.join(dir, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope, resume_at_percent: 100 } }));
}
