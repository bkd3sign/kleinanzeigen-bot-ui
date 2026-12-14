import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the runner module before importing jobs
vi.mock('@/lib/bot/runner', () => ({
  runBotCommand: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/push/send', () => ({ notify: vi.fn() }));

import { jobs, startJob, recordSkippedJob, cancelJob, cleanupJobs, isWorkspaceJobRunning, isWorkspaceLoginRequired, runningJobCdpPort, cancelJobsForUser, withUserLabel, MAX_QUEUED_JOBS_PER_USER } from '../jobs';
import type { JobStatus } from '@/types/bot';

describe('withUserLabel', () => {
  it('sends the files of a partial publish NFC-normalized (the stored form stays the on-disk one for the bot)', () => {
    const nfd = 'ads/ad_Mu\u0308nze.yaml';
    const job = { job_id: 'j', command: 'publish --ads=new', status: 'queued' as JobStatus, started_at: '', output: '', user_id: 'u', workspace: '/ws', files: [nfd] };
    expect(withUserLabel(job).files).toEqual(['ads/ad_M\u00fcnze.yaml']);
    expect(job.files).toEqual([nfd]);
  });

  it('leaves a job without files alone', () => {
    const job = { job_id: 'j', command: 'verify', status: 'queued' as JobStatus, started_at: '', output: '', user_id: 'u', workspace: '/ws' };
    expect('files' in withUserLabel(job)).toBe(false);
  });
});

function addJob(id: string, workspace: string, status: JobStatus, startedAt: string): void {
  jobs.set(id, { job_id: id, command: 'publish', status, started_at: startedAt, output: '', user_id: '', workspace });
}

describe('cancelJob', () => {
  beforeEach(() => {
    jobs.clear();
  });

  it('cancels a paused (waiting_for_user) job — without this the queue stays blocked', () => {
    addJob('j1', '/ws', 'waiting_for_user', new Date().toISOString());
    const job = jobs.get('j1')!;
    job.waiting_for_user = true;
    expect(cancelJob('j1')).toBe(true);
    expect(job.status).toBe('failed');
    expect(job.waiting_for_user).toBe(false);
  });

  it('clears a payment pause on cancel, so the job never reads as waiting for a payment again', () => {
    addJob('jp', '/ws', 'waiting_for_user', new Date().toISOString());
    const job = jobs.get('jp')!;
    job.waiting_for_user = true;
    job.pause_reason = 'payment';
    expect(cancelJob('jp')).toBe(true);
    expect(job.status).toBe('failed');
    expect(job.pause_reason).toBeUndefined();
  });

  it('cancels a queued job', () => {
    addJob('j2', '/ws', 'queued', new Date().toISOString());
    expect(cancelJob('j2')).toBe(true);
    expect(jobs.get('j2')!.status).toBe('failed');
  });

  it('returns false for an already-finished job', () => {
    addJob('j3', '/ws', 'completed', new Date().toISOString());
    expect(cancelJob('j3')).toBe(false);
  });
});

describe('startJob', () => {
  beforeEach(() => {
    jobs.clear();
  });

  it('creates a job with correct fields', () => {
    const job = startJob('publish', '/workspace', 'user-1');
    expect(job.job_id).toMatch(/^job_[\d.]+_[a-f0-9]{6}$/);
    expect(job.command).toBe('publish');
    expect(job.status).toBe('running');
    expect(job.started_at).toBeDefined();
    expect(job.output).toBe('');
    expect(job.user_id).toBe('user-1');
    expect(job.workspace).toBe('/workspace');
  });

  it('jobs have unique IDs', () => {
    const job1 = startJob('publish', '/workspace');
    const job2 = startJob('verify', '/workspace');
    expect(job1.job_id).not.toBe(job2.job_id);
  });

  it('stores jobs in the Map', () => {
    const job = startJob('publish', '/workspace');
    expect(jobs.has(job.job_id)).toBe(true);
    expect(jobs.get(job.job_id)).toBe(job);
  });

  it('defaults user_id to empty string', () => {
    const job = startJob('publish', '/workspace');
    expect(job.user_id).toBe('');
  });

  it('stores the files of a partial publish and the lines for the top of the log', () => {
    const job = startJob('publish --ads=new', '/workspace', 'u', undefined, false, { files: ['ads/ad_a.yaml'], log: ['[Kontingent] übergangen – 100 von 100 genutzt'] });
    expect(job.files).toEqual(['ads/ad_a.yaml']);
    expect(job.output).toBe('[Kontingent] übergangen – 100 von 100 genutzt\n');
    expect(job.start_log).toBe('[Kontingent] übergangen – 100 von 100 genutzt\n');
  });

  it('stores the quota override on the job (a repeat keeps it) and nothing without it', () => {
    expect(startJob('publish --ads=new', '/workspace', 'u', undefined, false, { ignoreQuota: true }).ignore_quota).toBe(true);
    expect(startJob('publish --ads=new', '/workspace', 'u').ignore_quota).toBeUndefined();
    expect(startJob('publish --ads=new', '/workspace', 'u', undefined, false, { ignoreQuota: false }).ignore_quota).toBeUndefined();
  });

  it('has neither files nor log lines by default (an empty files list is no partial publish)', () => {
    const job = startJob('publish --ads=new', '/workspace', 'u', undefined, false, { files: [] });
    expect(job.files).toBeUndefined();
    expect(job.output).toBe('');
  });
});

describe('recordSkippedJob', () => {
  beforeEach(() => {
    jobs.clear();
  });

  it('records a finished job that never ran, with the reason as its log', () => {
    const job = recordSkippedJob('publish --ads=new', '/ws', 'scheduler', 'publish-new', '[Kontingent] Veröffentlichen übersprungen – 100 von 100 genutzt', { kind: 'quota', used: 100, limit: 100 });
    expect(jobs.get(job.job_id)).toBe(job);
    expect(job).toMatchObject({ status: 'skipped', exit_code: 0, scheduled_by: 'publish-new', workspace: '/ws', user_id: 'scheduler' });
    expect(job.output).toBe('[Kontingent] Veröffentlichen übersprungen – 100 von 100 genutzt\n');
    expect(job.job_id).toMatch(/^sched_/);
    expect(job.finished_at).toBeDefined();
    expect(isWorkspaceJobRunning('/ws')).toBe(false);
  });
});

describe('cleanupJobs', () => {
  beforeEach(() => {
    jobs.clear();
  });

  it('removes oldest jobs when over limit', () => {
    // Add 1001 completed jobs directly to the map
    for (let i = 0; i < 1001; i++) {
      jobs.set(`job_${i}`, {
        job_id: `job_${i}`,
        command: 'test',
        status: 'completed',
        started_at: new Date().toISOString(),
        output: '',
        user_id: '',
        workspace: '/workspace',
      });
    }

    expect(jobs.size).toBe(1001);
    cleanupJobs();
    expect(jobs.size).toBeLessThanOrEqual(1000);
  });

  it('does not remove running jobs', () => {
    // Fill to over limit with first job being "running"
    jobs.set('running_job', {
      job_id: 'running_job',
      command: 'publish',
      status: 'running',
      started_at: new Date().toISOString(),
      output: '',
      user_id: '',
      workspace: '/workspace',
    });

    for (let i = 0; i < 1001; i++) {
      jobs.set(`done_${i}`, {
        job_id: `done_${i}`,
        command: 'test',
        status: 'completed',
        started_at: new Date().toISOString(),
        output: '',
        user_id: '',
        workspace: '/workspace',
      });
    }

    cleanupJobs();
    // Running job should still be present
    expect(jobs.has('running_job')).toBe(true);
  });

  it('does nothing when under limit', () => {
    jobs.set('job_1', {
      job_id: 'job_1',
      command: 'test',
      status: 'completed',
      started_at: new Date().toISOString(),
      output: '',
      user_id: '',
      workspace: '/workspace',
    });

    cleanupJobs();
    expect(jobs.size).toBe(1);
  });
});

describe('job store', () => {
  it('is a Map', () => {
    expect(jobs).toBeInstanceOf(Map);
  });
});

describe('isWorkspaceJobRunning', () => {
  beforeEach(() => jobs.clear());

  it('true when a running job exists for the workspace', () => {
    addJob('a', '/ws1', 'running', '2026-01-01T00:00:00Z');
    expect(isWorkspaceJobRunning('/ws1')).toBe(true);
  });
  it('false for a different workspace (per-workspace scoping)', () => {
    addJob('a', '/ws1', 'running', '2026-01-01T00:00:00Z');
    expect(isWorkspaceJobRunning('/ws2')).toBe(false);
  });
  it('false when the workspace has only completed/failed jobs', () => {
    addJob('a', '/ws1', 'completed', '2026-01-01T00:00:00Z');
    addJob('b', '/ws1', 'failed', '2026-01-02T00:00:00Z');
    expect(isWorkspaceJobRunning('/ws1')).toBe(false);
  });
  it('false on an empty store', () => {
    expect(isWorkspaceJobRunning('/ws1')).toBe(false);
  });
  // A job paused at the login wall still owns the browser: closing the viewer must not tear it down.
  it('true while a job waits for the user at a login wall', () => {
    addJob('a', '/ws1', 'waiting_for_user', '2026-01-01T00:00:00Z');
    expect(isWorkspaceJobRunning('/ws1')).toBe(true);
  });
});

describe('runningJobCdpPort', () => {
  beforeEach(() => jobs.clear());

  it("returns the CDP port of the workspace's running or paused bot browser", () => {
    addJob('a', '/ws1', 'waiting_for_user', '2026-01-01T00:00:00Z');
    jobs.get('a')!.cdp_port = 41234;
    addJob('b', '/ws2', 'running', '2026-01-01T00:00:00Z');
    jobs.get('b')!.cdp_port = 9999;
    expect(runningJobCdpPort('/ws1')).toBe(41234);
  });
  it('undefined without a running job or before the bot reported its port', () => {
    addJob('a', '/ws1', 'completed', '2026-01-01T00:00:00Z');
    jobs.get('a')!.cdp_port = 41234;
    addJob('b', '/ws1', 'running', '2026-01-02T00:00:00Z');
    expect(runningJobCdpPort('/ws1')).toBeUndefined();
  });
});

describe('isWorkspaceLoginRequired', () => {
  beforeEach(() => jobs.clear());

  it('true when the newest job of the workspace is login_required', () => {
    addJob('old', '/ws1', 'completed', '2026-01-01T00:00:00Z');
    addJob('new', '/ws1', 'login_required', '2026-01-02T00:00:00Z');
    expect(isWorkspaceLoginRequired('/ws1')).toBe(true);
  });
  it('false once a newer job supersedes the login_required one (re-run clears it)', () => {
    addJob('login', '/ws1', 'login_required', '2026-01-01T00:00:00Z');
    addJob('newer', '/ws1', 'running', '2026-01-02T00:00:00Z');
    expect(isWorkspaceLoginRequired('/ws1')).toBe(false);
  });
  it('scopes per workspace', () => {
    addJob('a', '/ws1', 'login_required', '2026-01-02T00:00:00Z');
    expect(isWorkspaceLoginRequired('/ws2')).toBe(false);
  });
  it('false on an empty store', () => {
    expect(isWorkspaceLoginRequired('/ws1')).toBe(false);
  });
});

describe('per-user queue cap', () => {
  beforeEach(() => jobs.clear());

  function queueFor(userId: string, count: number): void {
    for (let i = 0; i < count; i++) {
      addJob(`${userId}-q${i}`, '/ws', 'queued', new Date().toISOString());
      jobs.get(`${userId}-q${i}`)!.user_id = userId;
    }
  }

  it('rejects a new job with 429 once the user has MAX_QUEUED_JOBS_PER_USER waiting', () => {
    queueFor('u1', MAX_QUEUED_JOBS_PER_USER);
    expect(() => startJob('list', '/ws', 'u1')).toThrowError(expect.objectContaining({ statusCode: 429 }));
  });

  it('does not apply to a batch the publish queue released (exemptFromCap)', () => {
    queueFor('u1', MAX_QUEUED_JOBS_PER_USER);
    expect(() => startJob('publish --ads=new', '/ws', 'u1', undefined, false, { files: ['ads/ad_a.yaml'], exemptFromCap: true })).not.toThrow();
  });

  it('does not count other users or finished jobs', () => {
    queueFor('u2', MAX_QUEUED_JOBS_PER_USER);
    addJob('done', '/ws', 'completed', new Date().toISOString());
    jobs.get('done')!.user_id = 'u1';
    expect(() => startJob('list', '/ws', 'u1')).not.toThrow();
  });

  it('cleanupJobs never evicts queued jobs', () => {
    addJob('queued-old', '/ws', 'queued', '2020-01-01T00:00:00Z');
    for (let i = 0; i < 1001; i++) addJob(`done_${i}`, '/ws', 'completed', new Date().toISOString());
    cleanupJobs();
    expect(jobs.has('queued-old')).toBe(true);
  });
});

describe('cancelJobsForUser', () => {
  beforeEach(() => jobs.clear());

  it('cancels queued and running jobs of the user, leaves others and finished ones', () => {
    addJob('mine-q', '/ws-a', 'queued', new Date().toISOString());
    addJob('mine-r', '/ws-a', 'running', new Date().toISOString());
    addJob('mine-done', '/ws-a', 'completed', new Date().toISOString());
    addJob('other', '/ws-b', 'queued', new Date().toISOString());
    for (const id of ['mine-q', 'mine-r', 'mine-done']) jobs.get(id)!.user_id = 'u1';
    jobs.get('other')!.user_id = 'u2';

    expect(cancelJobsForUser('u1', '/ws-a')).toBe(2);
    expect(jobs.get('mine-q')!.status).toBe('failed');
    expect(jobs.get('mine-r')!.status).toBe('failed');
    expect(jobs.get('mine-done')!.status).toBe('completed');
    expect(jobs.get('other')!.status).toBe('queued');
  });
});
