import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PassThrough } from 'stream';

const { ensureDesktopGeometry, getVncSession } = vi.hoisted(() => ({
  ensureDesktopGeometry: vi.fn(async () => {}),
  getVncSession: vi.fn(() => ({ display: 91 })),
}));

vi.mock('@/lib/vnc/lifecycle', () => ({
  ensureDesktopGeometry,
  getVncSession,
  startVncDisplay: vi.fn(),
  stopVncKiosk: vi.fn(),
  stopVncLogin: vi.fn(),
}));

import { resumePausedJob, jobStdins } from '../runner';
import { jobs } from '@/lib/bot/jobs';
import { RESUMED_LINE } from '@/lib/bot/last-attempt';
import type { Job } from '@/types/bot';

beforeEach(() => {
  ensureDesktopGeometry.mockClear();
  jobs.clear();
  jobStdins.clear();
});

describe('resumePausedJob', () => {
  // While paused, the login modal (resize=remote) may have shrunk the VNC screen below 768 px;
  // the bot then continues in KA's mobile layout. Restore desktop width first.
  it('restores the desktop geometry before releasing the bot', () => {
    const stdin = new PassThrough();
    const order: string[] = [];
    ensureDesktopGeometry.mockImplementation(async () => { order.push('geometry'); });
    stdin.on('data', () => order.push('stdin'));
    jobStdins.set('j1', stdin);
    jobs.set('j1', { job_id: 'j1', status: 'waiting_for_user', workspace: '/ws', output: '' } as Job);

    expect(resumePausedJob('j1')).toBe(true);
    expect(ensureDesktopGeometry).toHaveBeenCalledWith(91);
    expect(order[0]).toBe('geometry');
    expect(jobs.get('j1')?.status).toBe('running');
  });

  it('writes the resume marker into the job log so a later captcha decision knows the wait was answered', () => {
    jobStdins.set('j2', new PassThrough());
    jobs.set('j2', { job_id: 'j2', status: 'waiting_for_user', workspace: '/ws', output: 'Captcha vorhanden' } as Job);
    expect(resumePausedJob('j2')).toBe(true);
    expect(jobs.get('j2')?.output).toContain(`Captcha vorhanden\n${RESUMED_LINE}`);
  });
});
