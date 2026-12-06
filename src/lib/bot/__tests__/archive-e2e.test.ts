import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import type * as StatsFetcher from '@/lib/stats/stats-fetcher';

// The post-job KA refresh is a network call — the tests cover the synchronous part.
vi.mock('@/lib/stats/stats-fetcher', async (importOriginal) => ({
  ...(await importOriginal<typeof StatsFetcher>()),
  fetchAdStats: vi.fn(async () => ({ status: 'ok', ads: [] })),
}));
import * as StatsFetcherMock from '@/lib/stats/stats-fetcher';
import {
  archiveAdFolder,
  unarchiveAdFolder,
  migrateArchiveIfNeeded,
  ARCHIVE_SUBDIR_DOWNLOADS,
} from '../archive';
import {
  archiveInactiveAdFolders,
  syncOnlineIdsFromApi,
  onJobStarting,
  onJobCompleted,
  resolveDownloadDir,
} from '../hooks';
import { jobs } from '../jobs';
import type { Job } from '@/types/bot';
import type { KaManageAd } from '@/lib/ka/management-api';
import { loadShippingReviewIds } from '@/lib/ads/shipping-review';

function writeAd(filePath: string, data: object): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, yaml.dump(data), 'utf-8');
}

function readAdYaml(filePath: string): Record<string, unknown> {
  return yaml.load(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
}

function createJob(jobId: string, command: string, workspace: string): Job {
  const job: Job = {
    job_id: jobId,
    command,
    status: 'completed',
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    exit_code: 0,
    output: '',
    user_id: '',
    workspace,
  };
  jobs.set(jobId, job);
  return job;
}

function fakeKaAd(id: number, title: string, state: string = 'active'): KaManageAd {
  return {
    id,
    title,
    price: '10',
    category: 'cat',
    viewCount: 0,
    watchCount: 0,
    replies: 0,
    imageCount: 0,
    state,
  };
}

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'archive-e2e-'));
  // Ensure BOT_DIR doesn't leak across tests (config.ts reads it)
  delete process.env.BOT_DIR;
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  jobs.clear();
  delete process.env.BOT_DIR;
});

// ---------------------------------------------------------------------------
// Group A: archive/unarchive primitives (the PUT toggle itself: by-file/__tests__/route.test.ts)
// ---------------------------------------------------------------------------

describe('Group A: archive primitives', () => {
  it('A5: archiveAdFolder is no-op if destination already exists (no data loss)', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const adFolder = path.join(downloadDir, 'ad_dup');
    const sourceYaml = path.join(adFolder, 'ad_dup.yaml');
    writeAd(sourceYaml, { id: 1, title: 'source', active: false });

    const archiveFolder = path.join(workspace, 'archive', 'downloads', 'ad_dup');
    const archivedYaml = path.join(archiveFolder, 'ad_dup.yaml');
    writeAd(archivedYaml, { id: 1, title: 'preexisting', active: false });

    archiveAdFolder(adFolder, workspace, ARCHIVE_SUBDIR_DOWNLOADS);

    // Both still exist — no data loss
    expect(fs.existsSync(sourceYaml)).toBe(true);
    expect(fs.existsSync(archivedYaml)).toBe(true);
    const archived = readAdYaml(archivedYaml);
    expect(archived.title).toBe('preexisting');
  });

  it('A6: unarchiveAdFolder is no-op if destination already exists', () => {
    const adsDir = path.join(workspace, 'ads');
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const archiveFolder = path.join(workspace, 'archive', 'downloads', 'ad_dup');
    writeAd(path.join(archiveFolder, 'ad_dup.yaml'), { id: 1, title: 'archived', active: true });

    const liveFolder = path.join(downloadDir, 'ad_dup');
    writeAd(path.join(liveFolder, 'ad_dup.yaml'), { id: 1, title: 'live', active: true });

    unarchiveAdFolder(archiveFolder, workspace, adsDir, downloadDir);

    expect(fs.existsSync(archiveFolder)).toBe(true);
    expect(fs.existsSync(liveFolder)).toBe(true);
    expect((readAdYaml(path.join(liveFolder, 'ad_dup.yaml'))).title).toBe('live');
  });
});

// ---------------------------------------------------------------------------
// Group B: Migration scenarios
// ---------------------------------------------------------------------------

describe('Group B: Migration scenarios', () => {
  it('B7: lazy migration moves downloaded-ads/archive/ad_old1 to archive/downloads/ad_old1', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldArchive = path.join(downloadDir, 'archive');
    const oldFolder = path.join(oldArchive, 'ad_old1');
    writeAd(path.join(oldFolder, 'ad_old1.yaml'), { id: 42, title: 'old', active: false });

    migrateArchiveIfNeeded(workspace, downloadDir);

    expect(fs.existsSync(oldFolder)).toBe(false);
    expect(fs.existsSync(oldArchive)).toBe(false);
    const newPath = path.join(workspace, 'archive', 'downloads', 'ad_old1', 'ad_old1.yaml');
    expect(fs.existsSync(newPath)).toBe(true);
    expect(readAdYaml(newPath).id).toBe(42);
  });

  it('B8: stray .DS_Store in old archive is cleaned up after migration', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldArchive = path.join(downloadDir, 'archive');
    writeAd(path.join(oldArchive, 'ad_x', 'ad_x.yaml'), { id: 1 });
    fs.writeFileSync(path.join(oldArchive, '.DS_Store'), 'mac junk');
    fs.writeFileSync(path.join(oldArchive, 'README.txt'), 'stray');

    migrateArchiveIfNeeded(workspace, downloadDir);

    expect(fs.existsSync(oldArchive)).toBe(false);
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_x', 'ad_x.yaml'))).toBe(true);
  });

  it('B9: migration conflict — both preserved, old folder kept', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldFolder = path.join(downloadDir, 'archive', 'ad_conflict');
    const newFolder = path.join(workspace, 'archive', 'downloads', 'ad_conflict');
    writeAd(path.join(oldFolder, 'ad_conflict.yaml'), { id: 1, title: 'old' });
    writeAd(path.join(newFolder, 'ad_conflict.yaml'), { id: 2, title: 'new' });

    migrateArchiveIfNeeded(workspace, downloadDir);

    // Old archive dir remains: a conflict prevented removing the entry
    expect(fs.existsSync(path.join(downloadDir, 'archive'))).toBe(true);
    expect(fs.existsSync(oldFolder)).toBe(true);
    expect(readAdYaml(path.join(oldFolder, 'ad_conflict.yaml')).title).toBe('old');
    expect(readAdYaml(path.join(newFolder, 'ad_conflict.yaml')).title).toBe('new');
  });

  it('B10: empty old archive folder is removed', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldArchive = path.join(downloadDir, 'archive');
    fs.mkdirSync(oldArchive, { recursive: true });

    migrateArchiveIfNeeded(workspace, downloadDir);

    expect(fs.existsSync(oldArchive)).toBe(false);
  });

  it('B11: migration is idempotent (running twice = same result, no errors)', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldFolder = path.join(downloadDir, 'archive', 'ad_idem');
    writeAd(path.join(oldFolder, 'ad_idem.yaml'), { id: 99 });

    migrateArchiveIfNeeded(workspace, downloadDir);
    expect(() => migrateArchiveIfNeeded(workspace, downloadDir)).not.toThrow();

    expect(fs.existsSync(path.join(downloadDir, 'archive'))).toBe(false);
    const newPath = path.join(workspace, 'archive', 'downloads', 'ad_idem', 'ad_idem.yaml');
    expect(fs.existsSync(newPath)).toBe(true);
    expect(readAdYaml(newPath).id).toBe(99);
  });
});

// ---------------------------------------------------------------------------
// Group C: archiveInactiveAdFolders (full workflow)
// ---------------------------------------------------------------------------

describe('Group C: archiveInactiveAdFolders', () => {
  it('C12: only inactive ad in downloaded-ads/ is archived; active one is left', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const inactiveFolder = path.join(downloadDir, 'ad_off');
    const activeFolder = path.join(downloadDir, 'ad_on');
    writeAd(path.join(inactiveFolder, 'ad_off.yaml'), { id: 1, active: false });
    writeAd(path.join(activeFolder, 'ad_on.yaml'), { id: 2, active: true });

    archiveInactiveAdFolders(workspace);

    expect(fs.existsSync(inactiveFolder)).toBe(false);
    expect(fs.existsSync(activeFolder)).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_off', 'ad_off.yaml'))).toBe(true);
  });

  it('C13: inactive ad in ads/ (draft) is archived to archive/ads', () => {
    const adsDir = path.join(workspace, 'ads');
    const inactiveFolder = path.join(adsDir, 'ad_draft_off');
    writeAd(path.join(inactiveFolder, 'ad_draft_off.yaml'), { title: 'D', active: false });

    archiveInactiveAdFolders(workspace);

    expect(fs.existsSync(inactiveFolder)).toBe(false);
    expect(fs.existsSync(path.join(workspace, 'archive', 'ads', 'ad_draft_off', 'ad_draft_off.yaml'))).toBe(true);
  });

  it('C14: mixed: both inactives archived to correct subdirs, actives untouched', () => {
    const adsDir = path.join(workspace, 'ads');
    const downloadDir = path.join(workspace, 'downloaded-ads');
    writeAd(path.join(adsDir, 'ad_draft_off', 'ad_draft_off.yaml'), { active: false });
    writeAd(path.join(adsDir, 'ad_draft_on', 'ad_draft_on.yaml'), { active: true });
    writeAd(path.join(downloadDir, 'ad_dl_off', 'ad_dl_off.yaml'), { id: 1, active: false });
    writeAd(path.join(downloadDir, 'ad_dl_on', 'ad_dl_on.yaml'), { id: 2, active: true });

    archiveInactiveAdFolders(workspace);

    expect(fs.existsSync(path.join(adsDir, 'ad_draft_off'))).toBe(false);
    expect(fs.existsSync(path.join(adsDir, 'ad_draft_on'))).toBe(true);
    expect(fs.existsSync(path.join(downloadDir, 'ad_dl_off'))).toBe(false);
    expect(fs.existsSync(path.join(downloadDir, 'ad_dl_on'))).toBe(true);

    expect(fs.existsSync(path.join(workspace, 'archive', 'ads', 'ad_draft_off'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_dl_off'))).toBe(true);
  });

  it('C15: archiveInactiveAdFolders runs migrateArchiveIfNeeded first', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const oldArchive = path.join(downloadDir, 'archive');
    writeAd(path.join(oldArchive, 'ad_old', 'ad_old.yaml'), { id: 5, active: false });

    // Also create a regular inactive ad to ensure normal flow still works
    writeAd(path.join(downloadDir, 'ad_new', 'ad_new.yaml'), { id: 6, active: false });

    archiveInactiveAdFolders(workspace);

    expect(fs.existsSync(oldArchive)).toBe(false);
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_old', 'ad_old.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_new', 'ad_new.yaml'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group D: Custom download.dir from config.yaml
// ---------------------------------------------------------------------------

describe('Group D: Custom download.dir', () => {
  it('D16: custom download.dir — inactives archived to archive/downloads NOT custom-ads/archive', () => {
    // Set BOT_DIR to a separate dir so workspace ≠ BOT_DIR (avoids readMergedConfig path)
    const botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-dir-'));
    process.env.BOT_DIR = botDir;

    try {
      fs.writeFileSync(
        path.join(workspace, 'config.yaml'),
        yaml.dump({ download: { dir: 'custom-ads' } }),
        'utf-8',
      );

      const customDir = path.join(workspace, 'custom-ads');
      writeAd(path.join(customDir, 'ad_custom_off', 'ad_custom_off.yaml'), { id: 7, active: false });
      writeAd(path.join(customDir, 'ad_custom_on', 'ad_custom_on.yaml'), { id: 8, active: true });

      // Verify resolveDownloadDir picks up the custom dir
      expect(resolveDownloadDir(workspace)).toBe(customDir);

      archiveInactiveAdFolders(workspace);

      expect(fs.existsSync(path.join(customDir, 'ad_custom_off'))).toBe(false);
      expect(fs.existsSync(path.join(customDir, 'ad_custom_on'))).toBe(true);
      // Goes to root-level archive/downloads — NOT custom-ads/archive
      expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_custom_off'))).toBe(true);
      expect(fs.existsSync(path.join(customDir, 'archive'))).toBe(false);
    } finally {
      fs.rmSync(botDir, { recursive: true, force: true });
    }
  });

  it('D17: migration — pre-existing custom-ads/archive migrates to archive/downloads', () => {
    const botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-dir-'));
    process.env.BOT_DIR = botDir;

    try {
      fs.writeFileSync(
        path.join(workspace, 'config.yaml'),
        yaml.dump({ download: { dir: 'custom-ads' } }),
        'utf-8',
      );

      const customDir = path.join(workspace, 'custom-ads');
      writeAd(path.join(customDir, 'archive', 'ad_legacy', 'ad_legacy.yaml'), { id: 100, active: false });

      archiveInactiveAdFolders(workspace);

      expect(fs.existsSync(path.join(customDir, 'archive'))).toBe(false);
      expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_legacy', 'ad_legacy.yaml'))).toBe(true);
    } finally {
      fs.rmSync(botDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Group E: Multi-user isolation
// ---------------------------------------------------------------------------

describe('Group E: Multi-user isolation', () => {
  it('E18: operations on user A do not affect user B archive', () => {
    const botDir = workspace; // workspace acts as BOT_DIR root
    const userA = path.join(botDir, 'users', 'A');
    const userB = path.join(botDir, 'users', 'B');

    // User A: inactive ad that will be archived
    writeAd(path.join(userA, 'downloaded-ads', 'ad_A1', 'ad_A1.yaml'), { id: 1, active: false });
    // User B: inactive ad with the SAME folder name — must remain in its own workspace
    writeAd(path.join(userB, 'downloaded-ads', 'ad_A1', 'ad_A1.yaml'), { id: 2, active: false });
    // User B: pre-existing archive entry
    writeAd(path.join(userB, 'archive', 'downloads', 'ad_existing', 'ad_existing.yaml'), { id: 99 });

    archiveInactiveAdFolders(userA);

    // User A archived
    expect(fs.existsSync(path.join(userA, 'downloaded-ads', 'ad_A1'))).toBe(false);
    expect(fs.existsSync(path.join(userA, 'archive', 'downloads', 'ad_A1', 'ad_A1.yaml'))).toBe(true);

    // User B untouched
    expect(fs.existsSync(path.join(userB, 'downloaded-ads', 'ad_A1'))).toBe(true);
    expect(fs.existsSync(path.join(userB, 'archive', 'downloads', 'ad_existing', 'ad_existing.yaml'))).toBe(true);
    expect(readAdYaml(path.join(userB, 'downloaded-ads', 'ad_A1', 'ad_A1.yaml')).id).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Group F: syncOnlineIdsFromApi integration
// ---------------------------------------------------------------------------

describe('Group F: syncOnlineIdsFromApi', () => {
  it('F19: ad in archive/downloads/ad_Z now online is unarchived back to downloaded-ads', () => {
    const archivedFolder = path.join(workspace, 'archive', 'downloads', 'ad_Z');
    writeAd(path.join(archivedFolder, 'ad_Z.yaml'), { id: 555, title: 'Z', active: false });

    syncOnlineIdsFromApi(workspace, [fakeKaAd(555, 'Z', 'active')]);

    expect(fs.existsSync(archivedFolder)).toBe(false);
    const restoredYaml = path.join(workspace, 'downloaded-ads', 'ad_Z', 'ad_Z.yaml');
    expect(fs.existsSync(restoredYaml)).toBe(true);
    expect(readAdYaml(restoredYaml).active).toBe(true);
  });

  it('F20: ad in archive/ads/ad_W now online is unarchived back to ads', () => {
    const archivedFolder = path.join(workspace, 'archive', 'ads', 'ad_W');
    writeAd(path.join(archivedFolder, 'ad_W.yaml'), { id: 777, title: 'W', active: false });

    syncOnlineIdsFromApi(workspace, [fakeKaAd(777, 'W', 'active')]);

    expect(fs.existsSync(archivedFolder)).toBe(false);
    const restoredYaml = path.join(workspace, 'ads', 'ad_W', 'ad_W.yaml');
    expect(fs.existsSync(restoredYaml)).toBe(true);
    expect(readAdYaml(restoredYaml).active).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group G: Bot download flow simulation (onJobStarting + onJobCompleted)
// ---------------------------------------------------------------------------

describe('Group G: Bot download flow', () => {
  it('G21: ad was in snapshot from ads/, no longer online → archived to archive/ads', () => {
    const adsDir = path.join(workspace, 'ads');
    // Ad living in ads/ pre-download
    writeAd(path.join(adsDir, 'ad_offline', 'ad_offline.yaml'), {
      id: 1001,
      title: 'Gone',
      category: 'misc',
      active: true,
    });

    const jobId = 'job_g21';
    const command = 'kleinanzeigen-bot download --ads=all';
    createJob(jobId, command, workspace);

    // Snapshot before download (captures the ad)
    onJobStarting(jobId, command, workspace);

    // Download finished — ad NOT present in downloaded-ads (no longer online)
    // (downloaded-ads dir must exist for onJobCompleted to proceed past the early return)
    fs.mkdirSync(path.join(workspace, 'downloaded-ads'), { recursive: true });

    onJobCompleted(jobId, command, workspace);

    // Source folder gone, archived in archive/ads
    expect(fs.existsSync(path.join(adsDir, 'ad_offline'))).toBe(false);
    expect(fs.existsSync(path.join(workspace, 'archive', 'ads', 'ad_offline', 'ad_offline.yaml'))).toBe(true);

    const archivedAd = readAdYaml(path.join(workspace, 'archive', 'ads', 'ad_offline', 'ad_offline.yaml'));
    expect(archivedAd.active).toBe(false);
  });

  it('G21b: download --ads=all with failed ads (exit 0, #1262) → missing ad kept active, ID kept online', () => {
    const adsDir = path.join(workspace, 'ads');
    writeAd(path.join(adsDir, 'ad_failed', 'ad_failed.yaml'), { id: 1002, title: 'Failed download', category: 'misc', active: true });
    fs.writeFileSync(path.join(workspace, '.last_download_all.json'), JSON.stringify({ timestamp: '', ids: [1002] }));

    const jobId = 'job_g21b';
    const command = 'kleinanzeigen-bot download --ads=all';
    const job = createJob(jobId, command, workspace);
    onJobStarting(jobId, command, workspace);
    fs.mkdirSync(path.join(workspace, 'downloaded-ads'), { recursive: true });
    job.output = '[INFO] FERTIG: 0 Anzeigen von 1 Anzeige heruntergeladen (1 fehlgeschlagen)\n';

    onJobCompleted(jobId, command, workspace);

    expect(readAdYaml(path.join(adsDir, 'ad_failed', 'ad_failed.yaml')).active).toBe(true);
    const online = JSON.parse(fs.readFileSync(path.join(workspace, '.last_download_all.json'), 'utf-8'));
    expect(online.ids).toContain(1002);
  });

  it('G21d: ad listed online by KA during the run but not downloaded (old bot, 10-page limit #1393) → kept active, counted online', () => {
    const adsDir = path.join(workspace, 'ads');
    writeAd(path.join(adsDir, 'ad_page11', 'ad_page11.yaml'), { id: 1003, title: 'Seite 11', category: 'misc', active: true });
    const command = 'kleinanzeigen-bot download --ads=all';
    const job = createJob('job_g21d', command, workspace);
    job.started_at = new Date(Date.now() - 60_000).toISOString();
    onJobStarting(job.job_id, command, workspace);
    fs.mkdirSync(path.join(workspace, 'downloaded-ads'), { recursive: true });
    // The runner refreshed the KA stats right after login, i.e. during this job.
    fs.writeFileSync(path.join(workspace, '.ad-stats.json'), JSON.stringify({ last_updated: new Date().toISOString(), ads: { 1003: { current: { state: 'active' }, history: {} } } }));

    onJobCompleted(job.job_id, command, workspace);

    expect(readAdYaml(path.join(adsDir, 'ad_page11', 'ad_page11.yaml')).active).toBe(true);
    expect(job.output).toContain('laut Kleinanzeigen online, aber nicht heruntergeladen (1003)');
    const online = JSON.parse(fs.readFileSync(path.join(workspace, '.last_download_all.json'), 'utf-8'));
    expect(online.ids).toContain(1003);
  });

  it('G21e: KA stats older than the job do not protect anything → ad missing online is orphaned as before', () => {
    const adsDir = path.join(workspace, 'ads');
    writeAd(path.join(adsDir, 'ad_gone', 'ad_gone.yaml'), { id: 1004, title: 'Weg', category: 'misc', active: true });
    fs.writeFileSync(path.join(workspace, '.ad-stats.json'), JSON.stringify({ last_updated: new Date(Date.now() - 3_600_000).toISOString(), ads: { 1004: { current: { state: 'active' }, history: {} } } }));
    const command = 'kleinanzeigen-bot download --ads=all';
    const job = createJob('job_g21e', command, workspace);
    onJobStarting(job.job_id, command, workspace);
    fs.mkdirSync(path.join(workspace, 'downloaded-ads'), { recursive: true });

    onJobCompleted(job.job_id, command, workspace);

    expect(fs.existsSync(path.join(workspace, 'archive', 'ads', 'ad_gone', 'ad_gone.yaml'))).toBe(true);
  });

  it('G21c: partially failed publish (exit 1, #1285) → new IDs of successful ads still registered online', () => {
    writeAd(path.join(workspace, 'ads', 'ad_new', 'ad_new.yaml'), { id: 4242, title: 'Published', category: 'misc', active: true });
    const jobId = 'job_g21c';
    const command = 'kleinanzeigen-bot publish --ads=new';
    const job = createJob(jobId, command, workspace);
    job.exit_code = 1;
    job.output = '[INFO] FERTIG: 1 Anzeige (erneut) veröffentlicht (1 fehlgeschlagen)\n';

    onJobCompleted(jobId, command, workspace);

    const online = JSON.parse(fs.readFileSync(path.join(workspace, '.last_download_all.json'), 'utf-8'));
    expect(online.ids).toContain(4242);
  });

  it('G22: snapshot entry for downloaded-ads/ ad no longer online → archived to archive/downloads', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    // The "soon to be offline" ad lives in downloaded-ads/ before the bot runs
    writeAd(path.join(downloadDir, 'ad_orphan', 'ad_orphan.yaml'), {
      id: 2002,
      title: 'Removed soon',
      category: 'misc',
      active: true,
    });
    // Another ad that the bot WILL re-download (still online)
    writeAd(path.join(downloadDir, 'ad_live', 'ad_live.yaml'), {
      id: 3003,
      title: 'Still online',
      category: 'misc',
      active: true,
    });

    const jobId = 'job_g22';
    const command = 'kleinanzeigen-bot download --ads=all';
    createJob(jobId, command, workspace);

    // Snapshot captures both
    onJobStarting(jobId, command, workspace);

    // Simulate the bot run: it re-downloads ad_live (unchanged id) and rewrites the orphan's YAML id under a
    // different folder name, an id NOT in the new onlineIds (the orphan-archive branch).
    writeAd(path.join(downloadDir, 'ad_orphan', 'ad_orphan.yaml'), {
      id: 9999, // bot replaced — original id 2002 no longer present
      title: 'Stale',
      category: 'misc',
      active: true,
    });

    onJobCompleted(jobId, command, workspace);

    // Live ad untouched
    expect(fs.existsSync(path.join(downloadDir, 'ad_live'))).toBe(true);
    // Orphan archived: snapshot.id 2002 is not in onlineIds {3003, 9999}, so it is archived to archive/downloads; the post-archive
    // cleanup removes an archived folder whose YAML id is online again, so the expectation is that the original folder is gone
    // from downloaded-ads/.
    expect(fs.existsSync(path.join(downloadDir, 'ad_orphan'))).toBe(false);
  });

  it('G22b: snapshot entry for downloaded-ads/ that the bot deletes locally → snapshot orphan skipped (file no longer exists)', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    writeAd(path.join(downloadDir, 'ad_gone', 'ad_gone.yaml'), {
      id: 7777,
      title: 'Will vanish',
      category: 'misc',
      active: true,
    });

    const jobId = 'job_g22b';
    const command = 'kleinanzeigen-bot download --ads=all';
    createJob(jobId, command, workspace);

    onJobStarting(jobId, command, workspace);

    // Bot deletes the local copy (rare but possible)
    fs.rmSync(path.join(downloadDir, 'ad_gone'), { recursive: true, force: true });

    onJobCompleted(jobId, command, workspace);

    // Documented behavior: snapshot.filePath doesn't exist → entry skipped.
    // No archive entry is created.
    expect(fs.existsSync(path.join(workspace, 'archive', 'downloads', 'ad_gone'))).toBe(false);
    expect(fs.existsSync(path.join(downloadDir, 'ad_gone'))).toBe(false);
  });

  it('G23: after full download, archived ad that is back online has its archived copy removed', () => {
    // Pre-existing archived entry from a prior cycle (paused/inactive)
    const archiveFolder = path.join(workspace, 'archive', 'downloads', 'ad_back');
    writeAd(path.join(archiveFolder, 'ad_back.yaml'), {
      id: 3003,
      title: 'Returned',
      category: 'misc',
      active: false,
    });

    // Fresh copy is now in downloaded-ads (bot just downloaded it)
    const downloadDir = path.join(workspace, 'downloaded-ads');
    writeAd(path.join(downloadDir, 'ad_back', 'ad_back.yaml'), {
      id: 3003,
      title: 'Returned',
      category: 'misc',
      active: true,
    });

    const jobId = 'job_g23';
    const command = 'kleinanzeigen-bot download --ads=all';
    createJob(jobId, command, workspace);

    // No snapshot needed for this branch — the archived-removal block runs unconditionally
    onJobStarting(jobId, command, workspace);
    onJobCompleted(jobId, command, workspace);

    // Archived copy gone, live copy intact
    expect(fs.existsSync(archiveFolder)).toBe(false);
    expect(fs.existsSync(path.join(downloadDir, 'ad_back', 'ad_back.yaml'))).toBe(true);
    expect(readAdYaml(path.join(downloadDir, 'ad_back', 'ad_back.yaml')).active).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group H: Reserved ads (KA state "paused") stay out of the archive
// ---------------------------------------------------------------------------

function writeStats(ws: string, states: Record<number, string>): void {
  const ads = Object.fromEntries(Object.entries(states).map(([id, state]) => [id, { current: { state }, history: {} }]));
  fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: '', ads }));
}

describe.each([
  ['single-user (workspace = BOT_DIR)', (root: string) => root],
  ['multi-user (workspace = BOT_DIR/users/u1)', (root: string) => path.join(root, 'users', 'u1')],
])('Group H: reserved ads — %s', (_mode, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    process.env.BOT_DIR = workspace;
    ws = workspaceOf(workspace);
    fs.mkdirSync(ws, { recursive: true });
  });

  it('H1: reserved inactive ad stays in downloaded-ads/, other inactive ads are still archived', () => {
    writeAd(path.join(ws, 'downloaded-ads', 'ad_res', 'ad_res.yaml'), { id: 11, active: false });
    writeAd(path.join(ws, 'downloaded-ads', 'ad_off', 'ad_off.yaml'), { id: 12, active: false });
    writeStats(ws, { 11: 'paused', 12: 'active' });

    archiveInactiveAdFolders(ws);

    expect(fs.existsSync(path.join(ws, 'downloaded-ads', 'ad_res', 'ad_res.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(ws, 'archive', 'downloads', 'ad_off', 'ad_off.yaml'))).toBe(true);
  });

  it('H2: without stats (never synced) inactive ads are archived as before', () => {
    writeAd(path.join(ws, 'ads', 'ad_x', 'ad_x.yaml'), { id: 13, active: false });

    archiveInactiveAdFolders(ws);

    expect(fs.existsSync(path.join(ws, 'archive', 'ads', 'ad_x', 'ad_x.yaml'))).toBe(true);
  });

  it('H3: reserve → sync flags inactive but keeps the folder; activate → sync restores active', () => {
    const yamlPath = path.join(ws, 'downloaded-ads', 'ad_r', 'ad_r.yaml');
    writeAd(yamlPath, { id: 21, title: 'R', active: true });

    writeStats(ws, { 21: 'paused' }); // fetchAdStats persists stats before the sync runs
    syncOnlineIdsFromApi(ws, [fakeKaAd(21, 'R', 'paused')]);
    archiveInactiveAdFolders(ws); // GET /api/ads backfill / download-all post-processing
    expect(readAdYaml(yamlPath).active).toBe(false);

    writeStats(ws, { 21: 'active' });
    syncOnlineIdsFromApi(ws, [fakeKaAd(21, 'R', 'active')]);
    expect(readAdYaml(yamlPath).active).toBe(true);
  });

  it('H4: a reserved ad archived by the old logic is brought back, still inactive', () => {
    const archived = path.join(ws, 'archive', 'downloads', 'ad_old', 'ad_old.yaml');
    writeAd(archived, { id: 31, title: 'Old', active: false });

    syncOnlineIdsFromApi(ws, [fakeKaAd(31, 'Old', 'paused')]);

    const restored = path.join(ws, 'downloaded-ads', 'ad_old', 'ad_old.yaml');
    expect(fs.existsSync(archived)).toBe(false);
    expect(readAdYaml(restored).active).toBe(false);
  });

  it('H5: download --ads=all of a reserved ad (bot saves it inactive) keeps it out of the archive', () => {
    writeStats(ws, { 41: 'paused' });
    const jobId = `job_h5_${ws.length}`;
    const command = 'kleinanzeigen-bot download --ads=all';
    createJob(jobId, command, ws);
    onJobStarting(jobId, command, ws);
    writeAd(path.join(ws, 'downloaded-ads', 'ad_41', 'ad_41.yaml'), { id: 41, title: 'Res', category: 'misc', active: false });

    onJobCompleted(jobId, command, ws);

    expect(fs.existsSync(path.join(ws, 'downloaded-ads', 'ad_41', 'ad_41.yaml'))).toBe(true);
    expect(fs.existsSync(path.join(ws, 'archive', 'downloads', 'ad_41'))).toBe(false);
  });

  const statsState = (id: number) =>
    JSON.parse(fs.readFileSync(path.join(ws, '.ad-stats.json'), 'utf-8')).ads[String(id)].current.state;

  it('H7: reserve job confirmed by the bot → stats "paused" + YAML inactive right when the job ends', () => {
    const yamlPath = path.join(ws, 'downloaded-ads', 'ad_51', 'ad_51.yaml');
    writeAd(yamlPath, { id: 51, title: 'R', active: true });
    writeStats(ws, { 51: 'active' });
    const job = createJob(`job_h7_${ws.length}`, 'reserve --ads=51', ws);
    job.output = "[INFO]  -> ERFOLG: Anzeige 'R' (ID: 51) ist jetzt reserviert\n[INFO] FERTIG: 1 Anzeige reserviert\n";

    onJobCompleted(job.job_id, job.command, ws);

    expect(statsState(51)).toBe('paused');
    expect(readAdYaml(yamlPath).active).toBe(false);
    expect(fs.existsSync(yamlPath)).toBe(true);
  });

  it('H9: confirmed activate → stats "active" + YAML active; other reserved ads untouched', () => {
    const lifted = path.join(ws, 'downloaded-ads', 'ad_53', 'ad_53.yaml');
    const other = path.join(ws, 'downloaded-ads', 'ad_54', 'ad_54.yaml');
    writeAd(lifted, { id: 53, title: 'A', active: true });
    writeAd(other, { id: 54, title: 'B', active: false });
    writeStats(ws, { 53: 'paused', 54: 'paused' });
    const job = createJob(`job_h9_${ws.length}`, 'activate --ads=53', ws);
    job.output = "[INFO]  -> SUCCESS: ad 'A' (ID: 53) is now active\n";

    onJobCompleted(job.job_id, job.command, ws);

    expect(statsState(53)).toBe('active');
    expect(readAdYaml(lifted).active).toBe(true);
    expect(statsState(54)).toBe('paused');
    expect(readAdYaml(other).active).toBe(false);
  });
});

describe('Group H: multi-user isolation of reserved state', () => {
  it('H6: user A\'s reservation does not protect user B\'s inactive ad with the same id', () => {
    process.env.BOT_DIR = workspace;
    const userA = path.join(workspace, 'users', 'A');
    const userB = path.join(workspace, 'users', 'B');
    writeAd(path.join(userA, 'downloaded-ads', 'ad_1', 'ad_1.yaml'), { id: 1, active: false });
    writeAd(path.join(userB, 'downloaded-ads', 'ad_1', 'ad_1.yaml'), { id: 1, active: false });
    writeStats(userA, { 1: 'paused' });

    archiveInactiveAdFolders(userA);
    archiveInactiveAdFolders(userB);

    expect(fs.existsSync(path.join(userA, 'downloaded-ads', 'ad_1'))).toBe(true);
    expect(fs.existsSync(path.join(userB, 'archive', 'downloads', 'ad_1', 'ad_1.yaml'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Group S: ads downloaded without a predefined shipping option
// ---------------------------------------------------------------------------

const unresolvedShippingLine = (id: number) =>
  `[WARNUNG] Anzeige ${id}: Keine vordefinierte Versandoption konnte ermittelt werden. Mit sell_directly=false gespeichert; shipping_options vor dem Aktivieren von Direkt kaufen prüfen.\n`;

describe.each([
  ['single-user (workspace = BOT_DIR)', (root: string) => root],
  ['multi-user (workspace = BOT_DIR/users/u1)', (root: string) => path.join(root, 'users', 'u1')],
])('Group S: shipping review after download — %s', (_mode, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    process.env.BOT_DIR = workspace;
    ws = workspaceOf(workspace);
    fs.mkdirSync(ws, { recursive: true });
  });

  it('S1: a new ad the bot saved without shipping option is flagged for review', () => {
    writeAd(path.join(ws, 'downloaded-ads', 'ad_61', 'ad_61.yaml'),
      { id: 61, title: 'Lampe', shipping_type: 'SHIPPING', shipping_costs: 4.5, shipping_options: [], sell_directly: false });
    const job = createJob(`job_s1_${ws.length}`, 'download --ads=new', ws);
    job.output = unresolvedShippingLine(61);

    onJobCompleted(job.job_id, job.command, ws);

    expect([...loadShippingReviewIds(ws)]).toEqual([61]);
    expect(job.output).toContain('VERSAND: "Lampe" (ID 61)');
  });

  it('S2: download --ads=all restoring the local shipping option does NOT flag the ad', () => {
    const yamlPath = path.join(ws, 'downloaded-ads', 'ad_62', 'ad_62.yaml');
    writeAd(yamlPath, { id: 62, title: 'Stuhl', category: 'misc', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true });
    const command = 'download --ads=all';
    const job = createJob(`job_s2_${ws.length}`, command, ws);
    onJobStarting(job.job_id, command, ws);
    // The bot overwrites the YAML with its fallback …
    writeAd(yamlPath, { id: 62, title: 'Stuhl', category: 'misc', shipping_type: 'SHIPPING', shipping_options: [], sell_directly: false });
    job.output = unresolvedShippingLine(62);

    onJobCompleted(job.job_id, command, ws);

    // … the sync brings the user's working setup back, so there is nothing to review.
    expect(readAdYaml(yamlPath)).toMatchObject({ shipping_options: ['DHL_2'], sell_directly: true });
    expect(loadShippingReviewIds(ws).size).toBe(0);
  });

  it('S2b: shipping read from the KA edit form (#1399) wins over the local snapshot; local-only fields still come back', () => {
    const yamlPath = path.join(ws, 'downloaded-ads', 'ad_64', 'ad_64.yaml');
    writeAd(yamlPath, { id: 64, title: 'Tisch', category: 'misc', shipping_type: 'SHIPPING', shipping_options: ['DHL_2'], sell_directly: true, republication_interval: 14 });
    const command = 'download --ads=all';
    const job = createJob(`job_s2b_${ws.length}`, command, ws);
    onJobStarting(job.job_id, command, ws);
    // Changed online to Hermes; the bot read it from the edit form.
    writeAd(yamlPath, { id: 64, title: 'Tisch', category: 'misc', shipping_type: 'SHIPPING', shipping_options: ['Hermes_Päckchen'], sell_directly: false });
    job.output = '[INFO] Anzeige 64: Versandoptionen aus dem Bearbeitungsformular gelesen: Hermes_Päckchen\n';

    onJobCompleted(job.job_id, command, ws);

    expect(readAdYaml(yamlPath)).toMatchObject({ shipping_options: ['Hermes_Päckchen'], sell_directly: false, republication_interval: 14 });
    expect(job.output).toContain('Versandoptionen von Kleinanzeigen übernommen');
  });

  it('S3: no warning in the log → nothing flagged, even for ads without options', () => {
    writeAd(path.join(ws, 'downloaded-ads', 'ad_63', 'ad_63.yaml'),
      { id: 63, title: 'Pickup', shipping_type: 'SHIPPING', shipping_costs: 5, shipping_options: [], sell_directly: false });
    const job = createJob(`job_s3_${ws.length}`, 'download --ads=new', ws);

    onJobCompleted(job.job_id, job.command, ws);

    expect(loadShippingReviewIds(ws).size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Group T: app drafts and download.dir resolution like the bot's merged config
// ---------------------------------------------------------------------------

describe('Group T: app drafts + download.dir', () => {
  it('T1: download --ads=all keeps downloaded-ads/drafts/ (yaml.draft one level deeper) but still removes orphan image dirs', () => {
    const downloadDir = path.join(workspace, 'downloaded-ads');
    const draftDir = path.join(downloadDir, 'drafts', '3170000001');
    fs.mkdirSync(draftDir, { recursive: true });
    fs.writeFileSync(path.join(draftDir, 'ad_3170000001.yaml.draft'), yaml.dump({ active: false, title: 'App-Entwurf' }));
    fs.writeFileSync(path.join(draftDir, 'ad_3170000001__img1.jpg'), 'x');
    const retiredDir = path.join(downloadDir, 'drafts', '3170000002');
    fs.mkdirSync(retiredDir, { recursive: true });
    fs.writeFileSync(path.join(retiredDir, '.gui-imported.json'), '{}');
    const orphanDir = path.join(downloadDir, 'ad_999');
    fs.mkdirSync(orphanDir, { recursive: true });
    fs.writeFileSync(path.join(orphanDir, 'ad_999__img1.jpg'), 'x');

    const command = 'download --ads=all';
    createJob('job_t1', command, workspace);
    onJobStarting('job_t1', command, workspace);
    onJobCompleted('job_t1', command, workspace);

    expect(fs.existsSync(path.join(draftDir, 'ad_3170000001.yaml.draft'))).toBe(true);
    expect(fs.existsSync(path.join(draftDir, 'ad_3170000001__img1.jpg'))).toBe(true);
    // A retired draft keeps its folder: the bot skips drafts whose folder exists.
    expect(fs.existsSync(retiredDir)).toBe(true);
    expect(fs.existsSync(orphanDir)).toBe(false);
  });

  it('T2: multi-user — download.dir from the root config resolves inside the user workspace, user config wins', () => {
    const botDir = workspace;
    process.env.BOT_DIR = botDir;
    const userWs = path.join(botDir, 'users', 'A');
    fs.mkdirSync(userWs, { recursive: true });
    fs.writeFileSync(path.join(botDir, 'config.yaml'), yaml.dump({ download: { dir: 'custom-ads' } }));

    // Root config only: the bot gets it merged into users/A/.bot-config.yaml → relative to users/A.
    expect(resolveDownloadDir(userWs)).toBe(path.join(userWs, 'custom-ads'));

    fs.writeFileSync(path.join(userWs, 'config.yaml'), yaml.dump({ download: { dir: 'mine' } }));
    expect(resolveDownloadDir(userWs)).toBe(path.join(userWs, 'mine'));
  });

  it('T3: no download.dir anywhere → <workspace>/downloaded-ads', () => {
    process.env.BOT_DIR = workspace;
    const userWs = path.join(workspace, 'users', 'B');
    fs.mkdirSync(userWs, { recursive: true });
    expect(resolveDownloadDir(userWs)).toBe(path.join(userWs, 'downloaded-ads'));
  });
});

describe('Group S: KA status sync after local-only runs', () => {
  // verify/status never log in, so without this a manual extension on KA never reached the app.
  it('S1: verify syncs status + end dates and logs the outcome, also an expired session', async () => {
    const fetchMock = vi.mocked(StatsFetcherMock.fetchAdStats);
    fetchMock.mockResolvedValueOnce({ status: 'ok', ads: [] });
    const ok = createJob('job_s1_ok', 'verify --verbose', workspace);
    onJobCompleted(ok.job_id, ok.command, workspace);
    await vi.waitFor(() => expect(ok.output).toContain('Status-Abgleich mit Kleinanzeigen: keine Anzeigen gemeldet'));

    fetchMock.mockResolvedValueOnce({ status: 'expired' });
    const expired = createJob('job_s1_exp', 'status', workspace);
    onJobCompleted(expired.job_id, expired.command, workspace);
    await vi.waitFor(() => expect(expired.output).toContain('Sitzung abgelaufen'));
    expect(fetchMock).toHaveBeenCalledWith(workspace, { browserPort: undefined });
  });

  it('S2: other local commands (e.g. diagnose) do not call KA', () => {
    const fetchMock = vi.mocked(StatsFetcherMock.fetchAdStats);
    fetchMock.mockClear();
    const job = createJob('job_s2', 'diagnose', workspace);
    onJobCompleted(job.job_id, job.command, workspace);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // The job's own sync ran at login, before the run created, deleted or extended anything: without a fresh one
  // after the run, the quota count and „Online“ stay at the state from before it.
  it.each(['publish --ads=new', 'delete --ads=123', 'extend --ads=all', 'sync-status --ads=all'])('S3: %s asks KA for the new state once it ended', async (command) => {
    const fetchMock = vi.mocked(StatsFetcherMock.fetchAdStats);
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce({ status: 'ok', ads: [] });
    const job = createJob(`job_s3_${command.split(' ')[0]}`, command, workspace);
    onJobCompleted(job.job_id, job.command, workspace);
    await vi.waitFor(() => expect(job.output).toContain('Status-Abgleich mit Kleinanzeigen'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('S4: a failed publish that reported no listing failure does not sync', () => {
    const fetchMock = vi.mocked(StatsFetcherMock.fetchAdStats);
    fetchMock.mockClear();
    const job = createJob('job_s4', 'publish --ads=new', workspace);
    job.exit_code = 1;
    onJobCompleted(job.job_id, job.command, workspace);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // Kleinanzeigen's list may lag right after a publish: an ad the run just created must not show „Verwaist“ for the
  // 15 minutes until the next sync. The post-publish sync keeps KA's ids plus those this run added.
  describe('orphan guard after publish', () => {
    const onlineIds = () => (JSON.parse(fs.readFileSync(path.join(workspace, '.last_download_all.json'), 'utf-8')) as { ids: number[] }).ids.sort();
    // 777: written by the run (mtime after the job started). 999: an ad that was orphaned long before — YAML has an id,
    // Kleinanzeigen does not list it: it must stay „Verwaist“ after a publish.
    const seed = () => {
      writeAd(path.join(workspace, 'downloaded-ads', 'ad_1', 'ad_1.yaml'), { id: 1, title: 'Alt' });
      writeAd(path.join(workspace, 'downloaded-ads', 'ad_777', 'ad_777.yaml'), { id: 777, title: 'Neu veröffentlicht' });
      writeAd(path.join(workspace, 'downloaded-ads', 'ad_999', 'ad_999.yaml'), { id: 999, title: 'Verwaist seit Wochen' });
      const later = new Date(Date.now() + 60_000);
      const earlier = new Date(Date.now() - 3_600_000);
      fs.utimesSync(path.join(workspace, 'downloaded-ads', 'ad_777', 'ad_777.yaml'), later, later);
      fs.utimesSync(path.join(workspace, 'downloaded-ads', 'ad_999', 'ad_999.yaml'), earlier, earlier);
      fs.writeFileSync(path.join(workspace, '.last_download_all.json'), JSON.stringify({ timestamp: '', ids: [1] }));
    };

    it('S5: keeps the id the publish created although KA does not list it yet', async () => {
      seed();
      vi.mocked(StatsFetcherMock.fetchAdStats).mockResolvedValueOnce({ status: 'ok', ads: [fakeKaAd(1, 'Alt')] });
      const job = createJob('job_s5', 'publish --ads=new', workspace);
      await onJobCompleted(job.job_id, job.command, workspace);
      expect(onlineIds()).toEqual([1, 777]);
    });

    it('S6: delete and extend take KA\'s list as it is (a deleted ad must disappear)', async () => {
      seed();
      vi.mocked(StatsFetcherMock.fetchAdStats).mockResolvedValueOnce({ status: 'ok', ads: [fakeKaAd(1, 'Alt')] });
      const job = createJob('job_s6', 'delete --ads=777', workspace);
      await onJobCompleted(job.job_id, job.command, workspace);
      expect(onlineIds()).toEqual([1]);
    });

    it('S7: a later normal sync clears an id KA never listed', async () => {
      seed();
      vi.mocked(StatsFetcherMock.fetchAdStats).mockResolvedValueOnce({ status: 'ok', ads: [fakeKaAd(1, 'Alt')] });
      const publish = createJob('job_s7a', 'publish --ads=new', workspace);
      await onJobCompleted(publish.job_id, publish.command, workspace);
      vi.mocked(StatsFetcherMock.fetchAdStats).mockResolvedValueOnce({ status: 'ok', ads: [fakeKaAd(1, 'Alt')] });
      const verify = createJob('job_s7b', 'verify', workspace);
      await onJobCompleted(verify.job_id, verify.command, workspace);
      expect(onlineIds()).toEqual([1]);
    });
  });
});
