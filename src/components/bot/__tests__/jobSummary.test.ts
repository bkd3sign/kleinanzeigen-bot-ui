import { describe, it, expect } from 'vitest';
import type { Job, JobStatus } from '@/types/bot';
import { GROUP_STATUSES, formatRelativeTime, jobGroup, pillSummary, summarizeJobs } from '../jobSummary';
import { parseLogLine } from '@/components/ui/LogTerminal/logLine';

const job = (status: JobStatus, started_at: string): Job => ({ job_id: status + started_at, command: 'status', status, started_at, output: '', user_id: 'u', workspace: 'w' });

describe('jobGroup', () => {
  it('buckets every status', () => {
    expect(jobGroup('completed')).toBe('success');
    expect(jobGroup('failed')).toBe('error');
    expect(jobGroup('completed_with_errors')).toBe('error');
    expect(jobGroup('running')).toBe('active');
    expect(jobGroup('queued')).toBe('active');
    expect(jobGroup('skipped')).toBe('skipped');
    for (const s of ['mfa_required', 'login_required', 'waiting_for_user'] as const) {
      expect(jobGroup(s)).toBe('action');
    }
  });

  it('lists every status in exactly the group jobGroup returns', () => {
    for (const [group, statuses] of Object.entries(GROUP_STATUSES)) {
      for (const s of statuses) expect(jobGroup(s)).toBe(group);
    }
    const all: JobStatus[] = ['queued', 'running', 'completed', 'completed_with_errors', 'failed', 'mfa_required', 'login_required', 'waiting_for_user', 'skipped'];
    expect(Object.values(GROUP_STATUSES).flat().sort()).toEqual([...all].sort());
  });
});

describe('summarizeJobs', () => {
  it('handles an empty list', () => {
    expect(summarizeJobs([])).toEqual({ total: 0, active: 0, action: 0, errors: 0, successRate: null, lastStartedAt: null });
  });

  it('counts groups, rate over finished jobs and the newest start', () => {
    const s = summarizeJobs([
      job('completed', '2026-11-30T08:00:00Z'),
      job('completed', '2026-11-30T09:00:00Z'),
      job('failed', '2026-11-30T07:00:00Z'),
      job('running', '2026-11-30T10:00:00Z'),
      job('mfa_required', '2026-11-30T06:00:00Z'),
    ]);
    expect(s.total).toBe(5);
    expect(s.active).toBe(1);
    expect(s.action).toBe(1);
    expect(s.errors).toBe(1);
    expect(s.successRate).toBeCloseTo(66.67, 1);
    expect(s.lastStartedAt).toBe('2026-11-30T10:00:00Z');
  });

  it('counts a skipped job in the total only: never active, action, error or success rate', () => {
    const s = summarizeJobs([job('completed', '2026-11-30T08:00:00Z'), job('skipped', '2026-11-30T09:00:00Z')]);
    expect(s).toMatchObject({ total: 2, active: 0, action: 0, errors: 0, successRate: 100 });
  });

  it('has no rate while only active jobs exist', () => {
    expect(summarizeJobs([job('running', '2026-11-30T10:00:00Z')]).successRate).toBeNull();
  });
});

describe('pillSummary', () => {
  it('shows only skipped runs grey and named, not as 0 completed', () => {
    expect(pillSummary([{ status: 'skipped' }, { status: 'skipped' }])).toEqual({ tone: 'muted', text: '2 übersprungen' });
  });

  it('lets completed, error and running states win over skipped', () => {
    expect(pillSummary([{ status: 'skipped' }, { status: 'completed' }])).toEqual({ tone: 'success', text: '1 abgeschlossen' });
    expect(pillSummary([{ status: 'skipped' }, { status: 'failed' }])).toMatchObject({ tone: 'danger' });
    expect(pillSummary([{ status: 'skipped' }, { status: 'running' }])).toMatchObject({ tone: 'accent' });
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-11-30T12:00:00Z').getTime();
  it('formats the ranges', () => {
    expect(formatRelativeTime('2026-11-30T11:59:40Z', now)).toBe('gerade eben');
    expect(formatRelativeTime('2026-11-30T11:55:00Z', now)).toBe('vor 5 Min');
    expect(formatRelativeTime('2026-11-30T09:00:00Z', now)).toBe('vor 3 Std');
    expect(formatRelativeTime('2026-11-29T11:00:00Z', now)).toBe('vor 1 Tag');
    expect(formatRelativeTime('2026-11-27T11:00:00Z', now)).toBe('vor 3 Tagen');
  });
  it('clamps the future and rejects garbage', () => {
    expect(formatRelativeTime('2026-11-30T12:05:00Z', now)).toBe('gerade eben');
    expect(formatRelativeTime('nope', now)).toBe('');
  });
});

describe('parseLogLine', () => {
  it('splits timestamp, level and message', () => {
    expect(parseLogLine('2026-11-23 08:51:00,000 [INFO] Verarbeite 1/13')).toEqual({ source: null, time: '08:51:00', level: 'info', message: 'Verarbeite 1/13' });
    expect(parseLogLine('2026-11-23 08:50:21,000 [WARNING] Versuch 1/3')).toMatchObject({ level: 'warn', message: 'Versuch 1/3' });
    expect(parseLogLine('[FEHLER] Failed to connect')).toEqual({ source: null, time: null, level: 'error', message: 'Failed to connect' });
  });
  it('takes the source the API puts in front (workspace or job)', () => {
    expect(parseLogLine('[job:owner@example.de:publish --ads=due] 2026-11-23 08:51:00,000 [ERROR] Abbruch')).toEqual({
      source: 'job:owner@example.de:publish --ads=due', time: '08:51:00', level: 'error', message: 'Abbruch',
    });
    expect(parseLogLine('[owner@example.de] 2026-11-23 08:51:00,000 [INFO] Start')).toMatchObject({ source: 'owner@example.de', time: '08:51:00' });
  });
  it('shows the arrival time once when the bot printed its own timestamp too', () => {
    expect(parseLogLine('2026-12-05 20:40:04,303 2026-12-05 20:40:04 [INFO] Hebe Reservierung auf')).toEqual({
      source: null, time: '20:40:04', level: 'info', message: 'Hebe Reservierung auf',
    });
    expect(parseLogLine('[SYNC] 2026-12-05 20:40:04,307 Status-Abgleich übersprungen')).toEqual({
      source: 'SYNC', time: '20:40:04', level: null, message: 'Status-Abgleich übersprungen',
    });
  });
  it('keeps unknown lines whole', () => {
    expect(parseLogLine('Traceback (most recent call last):')).toEqual({ source: null, time: null, level: null, message: 'Traceback (most recent call last):' });
    expect(parseLogLine('')).toEqual({ source: null, time: null, level: null, message: '' });
    expect(parseLogLine('[Kompatibilität] Anzeigen kurz aktiviert')).toEqual({ source: null, time: null, level: null, message: '[Kompatibilität] Anzeigen kurz aktiviert' });
  });
});
