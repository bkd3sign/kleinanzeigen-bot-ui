import { describe, it, expect } from 'vitest';
import { phaseOfJob } from '../useCategoryFields';
import type { Job } from '@/types/bot';

const job = (over: Partial<Job>): Job => ({ job_id: '42', command: 'fields --category=210/217', status: 'running', started_at: '', output: '', user_id: 'u', workspace: '/ws', ...over });

describe('phaseOfJob', () => {
  it('shows a queued job as waiting and a running one as reading', () => {
    expect(phaseOfJob(job({ status: 'queued' }), false)).toEqual({ phase: 'queued' });
    expect(phaseOfJob(job({ status: 'running' }), false)).toEqual({ phase: 'running' });
  });

  it('ends the phase once the hook stored the fields, waits for the hook mark, then calls a missing mark incomplete', () => {
    expect(phaseOfJob(job({ status: 'completed', fields_saved: true }), false)).toBeNull();
    expect(phaseOfJob(job({ status: 'completed' }), false)).toEqual({ phase: 'running' });
    expect(phaseOfJob(job({ status: 'completed' }), true)).toEqual({ phase: 'error', error: 'Die Antwort war unvollständig.' });
    expect(phaseOfJob(job({ status: 'completed', fields_saved: false }), false)).toEqual({ phase: 'error', error: 'Die Antwort war unvollständig.' });
  });

  it('names a login wall and a failed run with the job number', () => {
    expect(phaseOfJob(job({ status: 'login_required' }), false)?.error).toContain('Anmeldung');
    expect(phaseOfJob(job({ status: 'failed' }), false)).toEqual({ phase: 'error', error: 'Der Bot-Lauf ist fehlgeschlagen (Job 42).' });
  });

  it('is null without a job', () => {
    expect(phaseOfJob(undefined, false)).toBeNull();
  });
});
