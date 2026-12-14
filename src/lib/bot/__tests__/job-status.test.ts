import { describe, it, expect } from 'vitest';
import { jobStatusLabel, jobStatusShortLabel, lastRunTitle, SKIPPED_LABEL_DE, waitingTitle } from '../job-status';
import type { JobStatus } from '@/types/bot';

const ALL: JobStatus[] = ['queued', 'running', 'completed', 'completed_with_errors', 'failed', 'login_required', 'mfa_required', 'waiting_for_user', 'skipped'];

describe('jobStatusLabel', () => {
  it('returns a non-empty English label for every status (no language mix)', () => {
    for (const s of ALL) {
      const label = jobStatusLabel(s);
      expect(label).toBeTruthy();
      // Guards against the regression that prompted this: a German label among English ones.
      expect(label).not.toMatch(/erforderlich|fehlgeschlagen|abgeschlossen|Wartend/);
    }
  });

  it('includes the queue position for a queued job when provided', () => {
    expect(jobStatusLabel('queued', 3)).toBe('queued (#3)');
    expect(jobStatusLabel('queued')).toBe('queued');
  });

  it('shows the retry time (24-hour, whatever the device locale) for a queued job waiting out a delayed retry', () => {
    const at = new Date(); at.setHours(7, 5, 0, 0);
    expect(jobStatusLabel('queued', undefined, at.toISOString())).toBe('retry at 07:05');
    // A live queue position takes precedence over the retry hint.
    expect(jobStatusLabel('queued', 1, at.toISOString())).toBe('queued (#1)');
    // Invalid/absent retryAt falls back to plain "queued".
    expect(jobStatusLabel('queued', undefined, 'not-a-date')).toBe('queued');
  });

  it('maps the previously inconsistent statuses to consistent English', () => {
    expect(jobStatusLabel('login_required')).toBe('login required');
    expect(jobStatusLabel('completed_with_errors')).toBe('completed with errors');
    expect(jobStatusLabel('failed')).toBe('failed');
  });

  it('labels a skipped job in the bot vocabulary (the German label lives in the filter chip)', () => {
    expect(jobStatusLabel('skipped')).toBe('skipped');
    expect(jobStatusShortLabel('skipped')).toBe('skipped');
  });
});

describe('jobStatusShortLabel', () => {
  it('returns a compact label for every status', () => {
    for (const s of ALL) expect(jobStatusShortLabel(s)).toBeTruthy();
  });

  it('shortens the long labels so badges do not overflow', () => {
    expect(jobStatusShortLabel('login_required')).toBe('login');
    // waiting_for_user must NOT collide with login_required's short label.
    expect(jobStatusShortLabel('waiting_for_user')).toBe('waiting');
    expect(jobStatusShortLabel('waiting_for_user')).not.toBe(jobStatusShortLabel('login_required'));
    expect(jobStatusShortLabel('mfa_required')).toBe('MFA');
    expect(jobStatusShortLabel('queued', 2)).toBe('#2');
    expect(jobStatusShortLabel('queued')).toBe('queued');
  });

  it('shows a compact retry time for a queued job in the delayed-retry wait', () => {
    const at = new Date(); at.setHours(7, 5, 0, 0);
    expect(jobStatusShortLabel('queued', undefined, at.toISOString())).toBe('retry 07:05');
    expect(jobStatusShortLabel('queued', 2, at.toISOString())).toBe('#2');
  });
});

describe('waitingTitle', () => {
  it('names a payment only when every paused job waits at the order form', () => {
    expect(waitingTitle([{ status: 'waiting_for_user', pause_reason: 'payment' }, { status: 'completed' }])).toBe('Bezahlung verlangt');
    expect(waitingTitle([{ status: 'waiting_for_user' }])).toBe('Anmeldung erforderlich');
  });

  // A login pause blocks the queue as well: it must not hide behind the payment wording.
  it('keeps the login wording when a login pause and a payment pause wait at once', () => {
    expect(waitingTitle([{ status: 'waiting_for_user', pause_reason: 'payment' }, { status: 'waiting_for_user' }])).toBe('Anmeldung erforderlich');
  });
});

describe('lastRunTitle', () => {
  it('names a skipped last run in German and other states by their short label', () => {
    expect(SKIPPED_LABEL_DE).toBe('Übersprungen');
    expect(lastRunTitle('skipped')).toBe('Letzte Ausführung – Übersprungen');
    expect(lastRunTitle('failed')).toBe('Letzte Ausführung – failed');
    expect(lastRunTitle(undefined)).toBe('Letzte Ausführung');
  });
});
