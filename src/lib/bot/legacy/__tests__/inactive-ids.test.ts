import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';

const { help } = vi.hoisted(() => ({ help: { value: null as string | null } }));
vi.mock('@/lib/bot/compatibility', () => ({ getInstalledBotHelp: async () => help.value }));

import { activateForLegacyBot, restoreLegacyFlips } from '../inactive-ids';
import { jobs } from '@/lib/bot/jobs';

// Help excerpts: the newer one documents --ads for delete, the older one does not.
const OLD_HELP = 'Commands:\n  delete   - deletes ads\nOptions:\n  --ads=all|new (download)\n';
const NEW_HELP = `${OLD_HELP}  --ads=all|due|<id(s)> (delete) - specifies which ads to delete (REQUIRED)\n`;

let ws: string;
const adPath = (id: number, dir = 'downloaded-ads') => path.join(ws, dir, `ad_${id}`, `ad_${id}.yaml`);
const writeAd = (id: number, active: boolean, dir?: string) => {
  fs.mkdirSync(path.dirname(adPath(id, dir)), { recursive: true });
  fs.writeFileSync(adPath(id, dir), yaml.dump({ id, title: `T${id}`, active }));
};
const isActive = (id: number, dir?: string): unknown => {
  const ad: unknown = yaml.load(fs.readFileSync(adPath(id, dir), 'utf-8'));
  return ad !== null && typeof ad === 'object' && 'active' in ad ? ad.active : undefined;
};
const addJob = (jobId: string, command: string) =>
  jobs.set(jobId, { job_id: jobId, command, status: 'running', started_at: '', output: '', user_id: '', workspace: ws });

describe.each([
  ['single-user (workspace = BOT_DIR)', (root: string) => root],
  ['multi-user (workspace = BOT_DIR/users/u1)', (root: string) => path.join(root, 'users', 'u1')],
])('legacy inactive-ID shim — %s', (_mode, workspaceOf) => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-ids-'));
    process.env.BOT_DIR = root;
    ws = workspaceOf(root);
    help.value = OLD_HELP;
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('old bot: activates the named inactive ads for the run and restores them afterwards', async () => {
    writeAd(1, false);
    writeAd(2, false); // not named → untouched
    addJob('j1', 'delete --ads=1');

    await activateForLegacyBot('j1', 'delete --ads=1', ws);
    expect(isActive(1)).toBe(true);
    expect(isActive(2)).toBe(false);

    restoreLegacyFlips('j1');
    expect(isActive(1)).toBe(false);
    expect(jobs.get('j1')!.output).toContain('[Kompatibilität]');
  });

  it('old bot: also flips an archived inactive ad (the bot loads archive/ too)', async () => {
    writeAd(8, false, 'archive/downloads');
    addJob('j7', 'delete --ads=8');

    await activateForLegacyBot('j7', 'delete --ads=8', ws);
    expect(isActive(8, 'archive/downloads')).toBe(true);
    restoreLegacyFlips('j7');
    expect(isActive(8, 'archive/downloads')).toBe(false);
  });

  it('old bot: restores only the flipped file, not an already active copy with the same id', async () => {
    writeAd(9, true, 'ads');
    writeAd(9, false);
    addJob('j8', 'extend --ads=9');

    await activateForLegacyBot('j8', 'extend --ads=9', ws);
    restoreLegacyFlips('j8');

    expect(isActive(9, 'ads')).toBe(true);
    expect(isActive(9)).toBe(false);
  });

  it('old bot: keeps an ad active when the bot confirmed the activate', async () => {
    writeAd(3, false);
    writeAd(4, false);
    addJob('j2', 'activate --ads=3,4');

    await activateForLegacyBot('j2', 'activate --ads=3,4', ws);
    jobs.get('j2')!.output = "[INFO]  -> SUCCESS: ad 'T3' (ID: 3) is now active\n";
    restoreLegacyFlips('j2');

    expect(isActive(3)).toBe(true);
    expect(isActive(4)).toBe(false); // not confirmed → still reserved on KA
  });

  it('current bot (≥ d211ca4): no-op — the bot acts on explicit IDs itself', async () => {
    help.value = NEW_HELP;
    writeAd(5, false);
    addJob('j3', 'delete --ads=5');

    await activateForLegacyBot('j3', 'delete --ads=5', ws);
    expect(isActive(5)).toBe(false);
    restoreLegacyFlips('j3');
    expect(jobs.get('j3')!.output).toBe('');
  });

  it('old bot: keyword selectors and other commands are left alone (the bot skips inactive ads there by design)', async () => {
    writeAd(6, false);
    await activateForLegacyBot('j4', 'delete --ads=all', ws);
    await activateForLegacyBot('j5', 'publish --ads=6', ws);
    expect(isActive(6)).toBe(false);
  });

  it('unknown binary: assumes the current bot and changes nothing', async () => {
    help.value = null;
    writeAd(7, false);
    await activateForLegacyBot('j6', 'activate --ads=7', ws);
    expect(isActive(7)).toBe(false);
  });
});
