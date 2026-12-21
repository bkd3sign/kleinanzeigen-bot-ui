import fs from 'fs';
import path from 'path';
import { writeFileAtomicSync } from '@/lib/security/private-file';
import { dataset } from '../dataset';
import { botDir, journal } from '../file';
import { handoverIncomplete } from '../migrate';
import { REGISTRY } from '../registry';

// Dual write for exactly four datasets whose stale legacy copy would misbehave towards Kleinanzeigen or buyers if
// a rollback read it: publish-queue, publish-log, pending-replacements and messaging-protection. After every write
// to the dataset the previous release's file is written again in its own format, so a rollback finds the live state.
//
// Removal: one release after the one that introduced the datasets, together with every call site below and
// `handoverIncomplete` in `../migrate.ts` (this file is its only caller);
// `grep -rn "dual-write\|updateWithLegacy" src/` must be empty afterwards.
// Call sites: src/lib/publish-throttle/store.ts (publish-queue, publish-log), src/lib/bot/retained-old-ads.ts
// (pending-replacements), src/lib/messaging/protection.ts (messaging-protection).

export type DualWritten = 'publish-queue' | 'publish-log' | 'pending-replacements' | 'messaging-protection';

/** Legacy text and mode per dataset: what the previous release's reader expects. */
const LEGACY_FORMAT: Record<DualWritten, { text: (value: unknown) => string; mode?: number }> = {
  'publish-queue': { text: (v) => JSON.stringify(v, null, 2), mode: 0o600 },
  'publish-log': { text: (v) => JSON.stringify(v, null, 2), mode: 0o600 },
  'pending-replacements': { text: (v) => JSON.stringify(v, null, 2), mode: 0o600 },
  'messaging-protection': { text: (v) => JSON.stringify(v) },
};

const warned = new Set<string>();
// globalThis typed once (the repo's cross-bundle state pattern); the map is shared across bundles.
const g = globalThis as unknown as { __dualWriteLast?: Map<string, string> };
/** The text last written per legacy file: an unchanged state is not written again. */
const lastWritten = (g.__dualWriteLast ??= new Map<string, string>());

/**
 * Write `value` to the legacy file of the dataset (same path, same mode, atomic). Never throws: the dataset is the truth.
 * While the hand-over of that file is failed or unfinished the file is the only complete copy and stays untouched.
 */
export function dualWriteLegacy(name: DualWritten, ws: string, value: unknown): void {
  const entry = REGISTRY.find((e) => e.name === name);
  const file = entry?.legacy?.file;
  if (!entry || !file) throw new Error(`Dataset "${name}" has no legacy file`);
  const root = entry.scope === 'global' ? botDir() : ws;
  const target = path.join(root, file);
  try {
    if (handoverIncomplete(root, name)) return;
  } catch {
    // an unreadable journal: leave the legacy file alone as well
    return;
  }
  const format = LEGACY_FORMAT[name];
  const text = format.text(value);
  if (lastWritten.get(target) === text && fs.existsSync(target)) return;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    writeFileAtomicSync(target, text, format.mode === undefined ? {} : { mode: format.mode });
    lastWritten.set(target, text);
    warned.delete(target);
  } catch (err) {
    if (!warned.has(target)) {
      warned.add(target);
      console.warn(`[Kompatibilität] ${name}: Altdatei nicht geschrieben (${err instanceof Error ? err.message : String(err)})`);
      // Journaled in the owning workspace's `.data`, so "Über" shows it; the path points at the legacy file.
      const root = entry.scope === 'global' ? botDir() : ws;
      journal(path.join(root, '.data', 'legacy'), 'write-failed', {
        dataset: name,
        path: path.join('..', file),
        code: (err as NodeJS.ErrnoException).code ?? null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * Read the dataset fresh under its lock and replace it with `fn(current)`; once that is stored, the legacy file gets
 * the stored state (read at that moment, so overlapping updates never leave an older state behind).
 */
export async function updateWithLegacy<T>(name: DualWritten, ws: string, fn: (cur: T | null) => T): Promise<T> {
  const entry = REGISTRY.find((e) => e.name === name);
  if (!entry) throw new Error(`Unknown dataset "${name}"`);
  const ds = dataset<T>(name, ws);
  const next = await ds.update((cur) => entry.schema.parse(fn(cur)) as T);
  dualWriteLegacy(name, ws, ds.read());
  return next;
}
