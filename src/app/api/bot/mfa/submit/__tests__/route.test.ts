import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  job: { id: 'j1', workspace: '/ws', command: 'publish --ads=all', user_id: 'u1', cdp_port: 9222, status: 'running', mfa_required: true } as Record<string, unknown>,
  startJob: vi.fn((command: string) => ({ job_id: 'plain', command })),
  restartPublish: vi.fn((_ws: string, _uid: string, _job: unknown): { started?: object; requeued: number; heldElsewhere?: true; waitReason?: string; nextStartAt?: string } => ({ started: { job_id: 'restarted' }, requeued: 0 })),
  submitMfaToRunningBot: vi.fn(async () => ({ success: true })),
  submitMfaCode: vi.fn(async () => ({ success: true })),
}));

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', role: 'user', workspace: '/ws' }),
}));
vi.mock('@/lib/bot/jobs', () => ({
  jobs: new Map([['j1', m.job]]),
  startJob: m.startJob,
  withUserLabel: (j: unknown) => j,
}));
vi.mock('@/lib/bot/mfa-resolver', () => ({
  submitMfaToRunningBot: m.submitMfaToRunningBot,
  submitMfaCode: m.submitMfaCode,
}));
vi.mock('@/lib/bot/browser-cleanup', () => ({ killOrphanedChromium: async () => {} }));
vi.mock('@/lib/publish-throttle/enqueue', () => ({ restartPublishAfterMfa: m.restartPublish }));

import { POST } from '../route';

const call = () => POST(new NextRequest('http://localhost/api/bot/mfa/submit', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ job_id: 'j1', code: '123456' }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  m.job.command = 'publish --ads=all';
  m.job.status = 'running';
  m.job.mfa_required = true;
});

describe('POST /api/bot/mfa/submit', () => {
  it('rejects a tampered job command with a German 400 and starts nothing', async () => {
    m.job.command = 'publish --config=/etc/passwd';
    const res = await call();
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Ungültiger Bot-Befehl');
    expect(m.startJob).not.toHaveBeenCalled();
    expect(m.submitMfaToRunningBot).not.toHaveBeenCalled();
    expect(m.submitMfaCode).not.toHaveBeenCalled();
  });

  it('answers 409 and does nothing when the job no longer waits for a code', async () => {
    m.job.mfa_required = false;
    const res = await call();
    expect(res.status).toBe(409);
    expect(m.submitMfaToRunningBot).not.toHaveBeenCalled();
    expect(m.submitMfaCode).not.toHaveBeenCalled();
    expect(m.restartPublish).not.toHaveBeenCalled();
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('forwards the code for a valid command', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(m.submitMfaToRunningBot).toHaveBeenCalledWith('j1', '123456');
  });

  // A restarted publish goes back through the publish queue: its files are reserved, never started by hand; the fee override is never kept.
  it('restarts a publish through the queue with its stored job data', async () => {
    m.job.command = 'publish --ads=new';
    m.job.files = ['ads/ad_a.yaml'];
    m.job.ignore_quota = true;
    m.job.cdp_port = undefined;
    const res = await call();
    expect(res.status).toBe(200);
    expect(m.restartPublish).toHaveBeenCalledWith('/ws', 'u1', m.job);
    expect(m.startJob).not.toHaveBeenCalled();
    expect((await res.json()).job).toEqual({ job_id: 'restarted' });
    delete m.job.files;
    delete m.job.ignore_quota;
    m.job.cdp_port = 9222;
  });

  it('answers that the publish is held and starts nothing when the queue is stopped', async () => {
    m.job.command = 'publish --ads=new';
    m.job.cdp_port = undefined;
    m.restartPublish.mockReturnValueOnce({ requeued: 2 });
    const body = await (await call()).json();
    expect(body.job).toBeUndefined();
    expect(body.queued).toBe(2);
    expect(body.message).toContain('angehalten');
    expect(m.startJob).not.toHaveBeenCalled();
    m.job.cdp_port = 9222;
  });

  it('says the ads already run in another job, not that the publish is held, when every file is held elsewhere', async () => {
    m.job.command = 'publish --ads=new';
    m.job.cdp_port = undefined;
    m.restartPublish.mockReturnValueOnce({ requeued: 0, heldElsewhere: true });
    const body = await (await call()).json();
    expect(body.message).toBe('MFA erfolgreich — die Anzeigen laufen bereits in einem anderen Auftrag');
    expect(body.job).toBeUndefined();
    m.job.cdp_port = 9222;
  });

  it('a wait for the window is a plain wait with the next start in Berlin time; a stop stays „angehalten“', async () => {
    m.job.command = 'publish --ads=new';
    m.job.cdp_port = undefined;
    m.restartPublish.mockReturnValueOnce({ requeued: 2, waitReason: 'limit', nextStartAt: '2026-12-14T13:30:00.000Z' });
    const waiting = await (await call()).json();
    expect(waiting.message).toBe('MFA erfolgreich — die Anzeigen warten in der Warteschlange (nächster Start 14:30)');
    expect(waiting.queued).toBe(2);
    m.job.mfa_required = true;
    m.restartPublish.mockReturnValueOnce({ requeued: 2, waitReason: 'captcha' });
    expect((await (await call()).json()).message).toContain('angehalten');
    m.job.cdp_port = 9222;
  });

  it('restarts other commands directly', async () => {
    m.job.command = 'update --ads=all';
    m.job.cdp_port = undefined;
    await call();
    expect(m.startJob).toHaveBeenCalledWith('update --ads=all', '/ws', 'u1', undefined, false, { files: undefined, ignoreQuota: undefined });
    expect(m.restartPublish).not.toHaveBeenCalled();
    m.job.cdp_port = 9222;
  });
});
