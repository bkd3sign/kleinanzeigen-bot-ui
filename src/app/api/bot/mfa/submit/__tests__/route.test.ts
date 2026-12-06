import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  job: { id: 'j1', workspace: '/ws', command: 'publish --ads=all', user_id: 'u1', cdp_port: 9222, status: 'running' } as Record<string, unknown>,
  startJob: vi.fn(),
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

  it('forwards the code for a valid command', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(m.submitMfaToRunningBot).toHaveBeenCalledWith('j1', '123456');
  });

  // A repeated partial publish must not widen to all new ads; it keeps the quota override, never the fee override.
  it('repeats a partial publish with the same files and without the fee override', async () => {
    m.job.command = 'publish --ads=new';
    m.job.files = ['ads/ad_a.yaml'];
    m.job.ignore_quota = true;
    m.job.ignore_fees = true;
    m.job.cdp_port = undefined;
    await call();
    expect(m.startJob).toHaveBeenCalledWith('publish --ads=new', '/ws', 'u1', undefined, false, { files: ['ads/ad_a.yaml'], ignoreQuota: true });
    delete m.job.files;
    delete m.job.ignore_quota;
    delete m.job.ignore_fees;
    m.job.cdp_port = 9222;
  });
});
