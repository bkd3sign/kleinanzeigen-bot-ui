import { z } from 'zod';
import { catalogFamilies } from '@/lib/dashboard/seen-widgets';
import { WIDGET_META } from '@/lib/dashboard/widget-meta';
import {
  appVersionLegacy,
  autoVisibleLegacy,
  botChannelLegacy,
  dashboardLayoutLegacy,
  dashboardSeenLegacy,
  lastDownloadLegacy,
  pushQuotaWarnLegacy,
  pushStateLegacy,
  shippingReviewLegacy,
} from './legacy-settings';
import { AD_STATS_DATASETS } from './ad-stats-dataset';
import { FUNCTION_DATASETS } from './function-datasets';
import { HISTORY_DATASETS } from './history-datasets';
import { ACCOUNT_RETENTION_OPTIONS, ADS_RETENTION_OPTIONS } from './retention-periods';
import type { DatasetEntry, SettingEntry } from './types';

/** Every dataset the app keeps under `.data/`. Entries are added by the code that owns the data. */
export const REGISTRY: DatasetEntry<unknown>[] = [...FUNCTION_DATASETS, ...AD_STATS_DATASETS, ...HISTORY_DATASETS];

/** Every single value kept in `.data/settings.json`. */
export const SETTINGS: SettingEntry<unknown>[] = [
  // Written only through /api/admin/storage, which asks for confirmation before a shorter period is stored.
  {
    key: 'storage.retention.ads',
    scope: 'global',
    schema: z.enum(ADS_RETENTION_OPTIONS),
    default: '1y',
  },
  {
    key: 'storage.retention.account',
    scope: 'global',
    schema: z.enum(ACCOUNT_RETENTION_OPTIONS),
    default: 'unlimited',
  },
  {
    // null: never arranged, the board shows the default
    key: 'dashboard.layout',
    scope: 'user',
    schema: z.array(z.object({ id: z.string(), size: z.enum(['s', 'm', 'l']), stacked: z.literal(true).optional() })).nullable(),
    default: null,
    revisioned: true,
    legacy: dashboardLayoutLegacy,
  },
  {
    // null: nothing stored yet. Start seeds the catalog of that day, so a widget added later shows as new
    key: 'dashboard.seenWidgets',
    scope: 'user',
    schema: z.array(z.string()).nullable(),
    default: null,
    seed: () => catalogFamilies(WIDGET_META),
    legacy: dashboardSeenLegacy,
  },
  { key: 'shipping.reviewIds', scope: 'user', schema: z.array(z.number()), default: [], legacy: shippingReviewLegacy },
  {
    key: 'push.state',
    scope: 'user',
    schema: z.looseObject({ expiryNotified: z.record(z.string(), z.string()).optional(), guiUpdateNotified: z.string().optional() }),
    default: {},
    legacy: pushStateLegacy,
  },
  { key: 'push.quotaWarn', scope: 'user', schema: z.record(z.string(), z.number()), default: {}, legacy: pushQuotaWarnLegacy },
  { key: 'bot.channel', scope: 'global', schema: z.enum(['latest', 'preview']).nullable(), default: null, legacy: botChannelLegacy },
  { key: 'app.version', scope: 'global', schema: z.string().nullable(), default: null, legacy: appVersionLegacy },
  { key: 'browser.autoVisibleUntil', scope: 'user', schema: z.string().nullable(), default: null, legacy: autoVisibleLegacy },
  {
    key: 'download.lastAll',
    scope: 'user',
    schema: z.object({ timestamp: z.string(), ids: z.array(z.number()) }).nullable(),
    default: null,
    legacy: lastDownloadLegacy,
  },
  // Account-level browser preferences, handed over once from localStorage
  { key: 'adList.sort', scope: 'user', client: true, schema: z.object({ key: z.string(), dir: z.enum(['asc', 'desc']) }).nullable(), default: null },
  { key: 'update.checkDate', scope: 'user', client: true, schema: z.string().nullable(), default: null },
  { key: 'update.checkResult', scope: 'user', client: true, schema: z.string().nullable(), default: null },
  { key: 'update.dismissed', scope: 'user', client: true, schema: z.string().nullable(), default: null },
  { key: 'quotaBar.hiddenUntil', scope: 'user', client: true, schema: z.number().nullable(), default: null },
  { key: 'quotaBar.stopHiddenUntil', scope: 'user', client: true, schema: z.number().nullable(), default: null },
  // The Kleinanzeigen account (internal id) the workspace's history belongs to, and a different one seen since; never sent to the browser
  { key: 'ka.userId', scope: 'user', schema: z.string().nullable(), default: null },
  { key: 'ka.pendingUserId', scope: 'user', schema: z.string().nullable(), default: null },
];

/** Whether a gitignore pattern list covers `rel` (a path relative to the repo root). Handles `*`, `/` anchors and `dir/`. */
function ignored(rel: string, gitignoreText: string): boolean {
  for (const raw of gitignoreText.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const anchored = line.startsWith('/') || line.slice(0, -1).includes('/');
    const dirOnly = line.endsWith('/');
    const body = line.replace(/^\//, '').replace(/\/$/, '');
    const re = body
      .split('*')
      .map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^/]*');
    const prefix = anchored ? '^' : '(^|/)';
    if (new RegExp(`${prefix}${re}${dirOnly ? '/' : '(/|$)'}`).test(rel)) return true;
    if (dirOnly) continue;
    if (new RegExp(`${prefix}${re}$`).test(rel)) return true;
  }
  return false;
}

/** Problems in a registry, one message each; empty when the registry is consistent. */
export function validateRegistry(
  entries: ReadonlyArray<Pick<DatasetEntry<unknown>, 'name' | 'version' | 'migrate' | 'legacy'>>,
  gitignoreText: string,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name)) problems.push(`${e.name}: duplicate name`);
    seen.add(e.name);
    for (let from = 1; from < e.version; from++) {
      if (!e.migrate?.[from]) problems.push(`${e.name}: missing migrate step ${from} -> ${from + 1}`);
    }
    const file = e.legacy?.file;
    if (file && !ignored(file, gitignoreText)) problems.push(`${e.name}: legacy file "${file}" is not covered by .gitignore`);
  }
  return problems;
}

/** Same checks for settings keys (unique, legacy covered by .gitignore). */
export function validateSettings(
  entries: ReadonlyArray<Pick<SettingEntry<unknown>, 'key' | 'legacy'>>,
  gitignoreText: string,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.key)) problems.push(`${e.key}: duplicate key`);
    seen.add(e.key);
    const file = e.legacy?.file;
    if (file && !ignored(file, gitignoreText)) problems.push(`${e.key}: legacy file "${file}" is not covered by .gitignore`);
  }
  return problems;
}
