// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { recordReputation } from '../history';
import { measureWorkspaceNow } from '../workspace-size';
import { accountHistoryEstimates } from '../retention-estimate';
import type { WorkspaceSize } from '@/types/storage';

const NOW = new Date('2026-12-17T10:00:00Z');
const size = (datasets: Partial<WorkspaceSize['datasets'][number]>[]): WorkspaceSize => ({
  measuredAt: NOW.toISOString(), bytes: 0, files: 0, categories: {} as WorkspaceSize['categories'], oldest: null,
  datasets: datasets.map((d) => ({ name: 'x', bytes: 0, files: 1, oldest: null, lastWrite: null, version: 1, ...d })),
});

describe('accountHistoryEstimates', () => {
  it('extrapolates the growth per day of the account datasets, the capped job log counts once', () => {
    const est = accountHistoryEstimates(size([
      { name: 'reputation', bytes: 3_000, oldest: '2026-11-17' },
      { name: 'jobs', bytes: 500, oldest: '2026-11-17' },
      { name: 'ad-stats', bytes: 99_999, oldest: '2026-01-01' },
    ]), NOW);
    // 3000 B over 30.4 days of history
    expect(est['1y']).toBe(Math.round(12 * 30.4 * (3_000 / (30 + 10 / 24)) + 500));
    expect(est.unlimited).toBeNull();
  });

  it('gives no figure without a measurement or with less than a week of history', () => {
    expect(Object.values(accountHistoryEstimates(null, NOW)).every((v) => v === null)).toBe(true);
    expect(accountHistoryEstimates(size([{ name: 'reputation', bytes: 100, oldest: '2026-12-15' }]), NOW)['1y']).toBeNull();
  });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('account estimate from a measured workspace, %s', (_layout, workspaceOf) => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'retention-estimate-'));
    vi.stubEnv('BOT_DIR', root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('follows the measured bytes and the oldest stored day of the reputation history', async () => {
    const ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
    for (const day of ['2026-11-17', '2026-12-01', '2026-12-16']) {
      await recordReputation(ws, { ratingCount: 10, averageRating: 4.8, followers: 3 }, new Date(`${day}T06:00:00.000Z`));
    }
    const size = await measureWorkspaceNow(ws, NOW);
    const stat = size.datasets.find((d) => d.name === 'reputation')!;
    expect(stat.oldest).toBe('2026-11-17');
    const est = accountHistoryEstimates(size, NOW);
    const perDay = stat.bytes / ((NOW.getTime() - new Date('2026-11-17').getTime()) / 86_400_000);
    expect(est['1y']).toBe(Math.round(12 * 30.4 * perDay));
    expect(est['2y']).toBe(Math.round(24 * 30.4 * perDay));
    expect(est.unlimited).toBeNull();
  });

  it('gives no figure in a fresh workspace', async () => {
    const ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
    const est = accountHistoryEstimates(await measureWorkspaceNow(ws, NOW), NOW);
    expect(Object.values(est).every((v) => v === null)).toBe(true);
  });
});
