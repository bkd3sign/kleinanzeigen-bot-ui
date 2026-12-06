import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { startJob, xvnc, startBotUpdateJob, currentUser, gate, validateFiles, listedAds } = vi.hoisted(() => ({
  startJob: vi.fn((command: string, _workspace: string, _userId: string, _delayMs?: number, _forceVisible?: boolean, _options?: { files?: string[]; log?: string[]; ignoreQuota?: boolean }) => ({ job_id: 'new', command, status: 'queued' })),
  xvnc: { installed: true },
  startBotUpdateJob: vi.fn(() => ({ job: { job_id: 'upd2' }, done: Promise.resolve({}) })),
  currentUser: { id: 'u1', role: 'admin', workspace: '/ws' },
  gate: vi.fn((_ws: string, _run: { ads: string; files?: string[] }, _consent: { fees: boolean; quota: boolean }, _listed?: unknown[]): { stop: Response } | { log?: string[]; overrode: { fees: boolean; quota: boolean } } => ({ overrode: { fees: false, quota: false } })),
  validateFiles: vi.fn((_ws: string, files: string[], _selector: string, _listed?: unknown[]) => files),
  listedAds: [{ marker: 'listed' }],
}));

vi.mock('@/lib/bot/publish-files', () => ({ validateRepeatFiles: validateFiles }));
vi.mock('@/lib/ads/ad-list', () => ({ buildAdList: () => ({ ads: listedAds }) }));

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => currentUser,
}));
vi.mock('@/lib/bot/jobs', () => ({
  jobs: new Map([
    ['old', { job_id: 'old', command: 'publish --ads=due', status: 'login_required', workspace: '/ws', user_id: 'u1' }],
    ['partial', { job_id: 'partial', command: 'publish --ads=new', status: 'failed', workspace: '/ws', user_id: 'u1', files: ['ads/ad_a.yaml'] }],
    ['forced', { job_id: 'forced', command: 'publish --force --verbose', status: 'failed', workspace: '/ws', user_id: 'u1' }],
    ['skipped', { job_id: 'skipped', command: 'publish --ads=due', status: 'completed_with_errors', workspace: '/ws', user_id: 'u1' }],
    ['overridden', { job_id: 'overridden', command: 'publish --ads=new', status: 'login_required', workspace: '/ws', user_id: 'u1', ignore_quota: true }],
    ['feeOverridden', { job_id: 'feeOverridden', command: 'publish --ads=new', status: 'failed', workspace: '/ws', user_id: 'u1', ignore_fees: true }],
    ['ver', { job_id: 'ver', command: 'verify --verbose', status: 'failed', workspace: '/ws', user_id: 'u1' }],
    ['upd', { job_id: 'upd', command: 'update-bot (latest) · automatisch nach App-Update', status: 'failed', workspace: '/ws', user_id: 'u1' }],
    ['bad', { job_id: 'bad', command: 'verify --workspace-mode=xdg --config=/tmp/o.yaml', status: 'failed', workspace: '/ws', user_id: 'u1' }],
  ]),
  startJob,
  withUserLabel: (job: unknown) => job,
}));
vi.mock('@/lib/bot/publish-gate', () => ({ publishGate: gate }));
vi.mock('@/lib/bot/bot-update', async (orig) => ({ ...(await orig<typeof import('@/lib/bot/bot-update')>()), startBotUpdateJob }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'auto' } }) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => xvnc.installed }));

import { POST } from '../route';

const NONE = { fees: false, quota: false };

const repeat = (jobId = 'old', body?: unknown) => POST(new NextRequest(`http://localhost/api/jobs/${jobId}/repeat`, {
  method: 'POST',
  ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
}), { params: Promise.resolve({ jobId }) });
const forcedVisible = () => startJob.mock.calls.at(-1)?.[4];

beforeEach(() => {
  startJob.mockClear();
  gate.mockReset().mockReturnValue({ overrode: NONE });
  validateFiles.mockReset().mockImplementation((_ws, files) => files);
  startBotUpdateJob.mockClear();
  currentUser.role = 'admin';
});

describe('POST /api/jobs/[jobId]/repeat after login_required', () => {
  it('retries in the visible VNC browser when the VNC stack is installed', async () => {
    xvnc.installed = true;
    await repeat();
    expect(forcedVisible()).toBe(true);
  });

  // Headless host without Xvnc: forcing visible made the retry crash with "Xvnc ENOENT".
  it('retries in the configured mode when no visible browser can be shown', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const display = process.env.DISPLAY;
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    delete process.env.DISPLAY;
    try {
      xvnc.installed = false;
      await repeat();
      expect(forcedVisible()).toBe(false);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      if (display !== undefined) process.env.DISPLAY = display;
    }
  });

  it('retries visibly on a desktop even without a VNC stack', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true });
    try {
      xvnc.installed = false;
      await repeat();
      expect(forcedVisible()).toBe(true);
    } finally {
      Object.defineProperty(process, 'platform', platform);
    }
  });
});

describe('POST /api/jobs/[jobId]/repeat of a partial publish', () => {
  // „Wiederholen“ must never fall back to publishing every new ad.
  it('starts the repeat with the same files', async () => {
    await repeat('partial');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', '/ws', 'u1', undefined, false, { files: ['ads/ad_a.yaml'] });
  });

  it('has no files for an ordinary publish', async () => {
    await repeat('old');
    expect(startJob.mock.calls.at(-1)?.[5]).toEqual({ files: undefined });
  });
});

describe('POST /api/jobs/[jobId]/repeat for a bot update job', () => {
  // "update-bot (…)" is no bot CLI command: passing it to the bot would only fail.
  it('re-runs the updater with the same channel and keeps the login of an automatic run', async () => {
    await repeat('upd');
    expect(startJob).not.toHaveBeenCalled();
    expect(startBotUpdateJob).toHaveBeenCalledWith('latest', { userId: 'u1', workspace: '/ws' }, { label: 'automatisch nach App-Update', cleanProfile: false });
  });

  it('is admin-only, like the update route', async () => {
    currentUser.role = 'user';
    const res = await repeat('upd');
    expect(res.status).toBe(403);
    expect(startBotUpdateJob).not.toHaveBeenCalled();
  });
});

describe('POST /api/jobs/[jobId]/repeat re-validates the stored command', () => {
  it('rejects a command carrying smuggled flags without starting a job', async () => {
    const res = await repeat('bad');
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Ungültiger Bot-Befehl');
    expect(startJob).not.toHaveBeenCalled();
  });
});

describe('POST /api/jobs/[jobId]/repeat applies the publish quota stop', () => {
  const full = () => ({ stop: Response.json({ error: 'quota_full', bucket: 'CONSUMER_GOODS', used: 100, limit: 100, free: 0, requested: 3 }, { status: 409 }) });

  it('answers the same 409 and starts nothing when the gate stops (a skipped scheduled run included)', async () => {
    gate.mockReturnValue(full());
    const res = await repeat('skipped');
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'quota_full', bucket: 'CONSUMER_GOODS', used: 100, limit: 100, free: 0, requested: 3 });
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'due', files: undefined }, NONE, undefined, expect.any(Function));
    expect(startJob).not.toHaveBeenCalled();
  });

  it('accepts ignore_quota in the body and hands the log line to the job', async () => {
    gate.mockReturnValue({ log: ['[Kontingent] übergangen – 100 von 100 genutzt, 3 neue Anzeigen angefragt'], overrode: { fees: false, quota: true } });
    await repeat('skipped', { ignore_quota: true });
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'due', files: undefined }, { fees: false, quota: true }, undefined, expect.any(Function));
    expect(startJob.mock.calls[0][5]).toEqual({ files: undefined, log: ['[Kontingent] übergangen – 100 von 100 genutzt, 3 neue Anzeigen angefragt'], ignoreQuota: true });
  });

  it('checks `--force` as all ads and a partial publish with its files', async () => {
    await repeat('forced');
    expect(gate).toHaveBeenLastCalledWith('/ws', { ads: 'all', files: undefined }, NONE, undefined, expect.any(Function));
    await repeat('partial');
    expect(gate).toHaveBeenLastCalledWith('/ws', { ads: 'new', files: ['ads/ad_a.yaml'] }, NONE, listedAds, expect.any(Function));
  });

  it('treats a malformed body as no consent', async () => {
    await repeat('skipped', { ignore_quota: 'yes', ignore_fees: 1 });
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'due', files: undefined }, NONE, undefined, expect.any(Function));
  });

  // „Trotzdem versuchen“ is stored on the job: the repeat after a login wall (auto or by hand) must not hit the 409 again.
  it('keeps the override of the original job, logs it again and passes it on', async () => {
    gate.mockReturnValue({ log: ['[Kontingent] übergangen – 100 von 100 genutzt, 1 neue Anzeige angefragt'], overrode: { fees: false, quota: true } });
    await repeat('overridden');
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'new', files: undefined }, { fees: false, quota: true }, undefined, expect.any(Function));
    expect(startJob.mock.calls[0][5]).toMatchObject({ ignoreQuota: true, log: ['[Kontingent] übergangen – 100 von 100 genutzt, 1 neue Anzeige angefragt'] });
  });

  it('stores no override for a repeat that had none', async () => {
    await repeat('skipped');
    expect(startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('does not check other commands', async () => {
    gate.mockReturnValue(full());
    expect((await repeat('ver')).status).toBe(200);
    expect(gate).not.toHaveBeenCalled();
  });

  // The override of an earlier job is moot once the bucket has room again: it must not ride along on every later repeat.
  it('drops a moot override: the gate let the run through without needing it', async () => {
    gate.mockReturnValue({ overrode: NONE });
    await repeat('overridden');
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'new', files: undefined }, { fees: false, quota: true }, undefined, expect.any(Function));
    expect(startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('accepts ignore_fees in the body as consent and never stores it on the new job', async () => {
    gate.mockReturnValue({ log: ['[Gebühren] übergangen – kostet bei Kleinanzeigen Geld: x'], overrode: { fees: true, quota: false } });
    await repeat('skipped', { ignore_fees: true });
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'due', files: undefined }, { fees: true, quota: false }, undefined, expect.any(Function));
    expect(startJob.mock.calls[0][5]).not.toHaveProperty('ignoreFees');
    expect(startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('never inherits ignore_fees from the original job: the user confirms the fees again', async () => {
    await repeat('feeOverridden');
    expect(gate).toHaveBeenCalledWith('/ws', { ads: 'new', files: undefined }, { fees: false, quota: false }, undefined, expect.any(Function));
  });

  it('answers the gate\'s fee 409 for a repeat without consent', async () => {
    gate.mockReturnValue({ stop: Response.json({ error: 'fee_required', fees: [] }, { status: 409 }) });
    const res = await repeat('feeOverridden');
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('fee_required');
    expect(startJob).not.toHaveBeenCalled();
  });
});

describe('POST /api/jobs/[jobId]/repeat checks the stored files again', () => {
  it('passes the checked files (on-disk form) to the gate and the job', async () => {
    validateFiles.mockReturnValueOnce(['ads/ad_a_disk.yaml']);
    await repeat('partial');
    expect(validateFiles).toHaveBeenCalledWith('/ws', ['ads/ad_a.yaml'], 'new', listedAds);
    expect(gate).toHaveBeenLastCalledWith('/ws', { ads: 'new', files: ['ads/ad_a_disk.yaml'] }, NONE, listedAds, expect.any(Function));
    expect(startJob.mock.calls[0][5]).toMatchObject({ files: ['ads/ad_a_disk.yaml'] });
  });

  it('answers 400 and starts nothing when a file was published or moved since', async () => {
    validateFiles.mockImplementationOnce(() => { throw new ApiError(400, 'Alle Anzeigen dieses Laufs sind inzwischen veröffentlicht'); });
    const res = await repeat('partial');
    expect(res.status).toBe(400);
    expect(startJob).not.toHaveBeenCalled();
  });

  it('does not scan the ad list for a publish without files', async () => {
    await repeat('old');
    expect(validateFiles).not.toHaveBeenCalled();
  });
});
