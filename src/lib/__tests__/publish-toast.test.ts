import { describe, it, expect } from 'vitest';
import type { Job } from '@/types/bot';
import type { PublishOutcome, PublishResponse, QueueInfo } from '@/lib/ads/quota-publish';
import { mergeOutcomes, publishToasts, repeatToasts } from '../publish-toast';

// Local time on purpose: the toasts print the viewer's clock.
const at = (h: number, m: number) => new Date(2026, 11, 13, h, m).toISOString();
const job = { job_id: 'j1', status: 'queued' } as Job;
const info = (over: Partial<QueueInfo> = {}): QueueInfo => ({ queued: 0, rejected: [], already_queued: 0, ...over });
const queuedOutcome = (over: Partial<QueueInfo>): PublishOutcome => ({ status: 'queued', queue: info(over) });
const texts = { started: 'Veröffentlichung gestartet' };

describe('publishToasts', () => {
  it('ads that only queued behind the time limit say when they go out', () => {
    expect(publishToasts(queuedOutcome({ queued: 3, next_start_at: at(14, 5), wait_reason: 'limit' }), texts))
      .toEqual([{ type: 'info', message: 'Limit erreicht – geht um 14:05 raus' }]);
  });

  it('a full quota says how many wait for free places, in singular and plural', () => {
    expect(publishToasts(queuedOutcome({ queued: 4, wait_reason: 'quota' }), texts)).toEqual([{ type: 'info', message: 'Kontingent voll – 4 Anzeigen warten auf freie Plätze' }]);
    expect(publishToasts(queuedOutcome({ queued: 1, wait_reason: 'quota' }), texts)).toEqual([{ type: 'info', message: 'Kontingent voll – 1 Anzeige wartet auf freie Plätze' }]);
  });

  it.each(['captcha', 'cancelled', 'failed'] as const)('a %s stop says the queue is held', (reason) => {
    expect(publishToasts(queuedOutcome({ queued: 2, wait_reason: reason }), texts)).toEqual([{ type: 'info', message: 'Warteschlange angehalten – 2 Anzeigen eingereiht' }]);
  });

  it('queued without a start time or reason says it follows the running batch, not a limit', () => {
    expect(publishToasts(queuedOutcome({ queued: 2 }), texts)[0].message).toBe('2 Anzeigen eingereiht – startet nach dem laufenden Durchgang');
  });

  it('a started job is a success; ads waiting behind it are named with the next start', () => {
    expect(publishToasts({ status: 'started', job }, texts)).toEqual([{ type: 'success', message: 'Veröffentlichung gestartet' }]);
    expect(publishToasts({ status: 'started', job, queue: info({ queued: 3, next_start_at: at(9, 30) }) }, texts))
      .toEqual([{ type: 'success', message: 'Veröffentlichung gestartet, 3 Anzeigen warten (nächster Start 09:30)' }]);
    expect(publishToasts({ status: 'started', job, queue: info({ queued: 1 }) }, texts)[0].message).toBe('Veröffentlichung gestartet, 1 Anzeige wartet');
  });

  it('rejected ads get their own toast, next to the start or alone', () => {
    const rejected = [{ file: 'a', reason: 'incomplete' as const }, { file: 'b', reason: 'outdated' as const }];
    expect(publishToasts(queuedOutcome({ rejected }), texts)).toEqual([{ type: 'info', message: '2 Anzeigen unvollständig – nicht eingereiht' }]);
    expect(publishToasts({ status: 'started', job, queue: info({ rejected: [rejected[0]] }) }, texts)).toEqual([
      { type: 'success', message: 'Veröffentlichung gestartet' },
      { type: 'info', message: '1 Anzeige unvollständig – nicht eingereiht' },
    ]);
  });

  it('ads that were already queued say so and never claim a start', () => {
    expect(publishToasts(queuedOutcome({ already_queued: 2 }), texts)).toEqual([{ type: 'info', message: 'Wartet bereits in der Warteschlange' }]);
  });

  it('nothing queued and nothing started never reports an abort or a start', () => {
    const [toast] = publishToasts(queuedOutcome({}), texts);
    expect(toast.message).toBe('Keine Anzeige eingereiht');
    expect(toast.message).not.toMatch(/abgebrochen|gestartet|Eingereiht/);
  });

  it('a declined dialog and a draft keep their own texts', () => {
    expect(publishToasts({ status: 'cancelled' }, texts)).toEqual([{ type: 'info', message: 'Veröffentlichung abgebrochen' }]);
    expect(publishToasts({ status: 'cancelled' }, { ...texts, cancelled: 'Gespeichert – Veröffentlichung abgebrochen' })[0].message).toBe('Gespeichert – Veröffentlichung abgebrochen');
    expect(publishToasts({ status: 'draft' }, texts)).toEqual([{ type: 'info', message: 'Als Entwurf gespeichert – nicht veröffentlicht' }]);
  });
});

describe('repeatToasts', () => {
  it('a repeat that started a job says „erneut gestartet“, one that only queued never does', () => {
    expect(repeatToasts({ ...job, queued: 0, rejected: [], already_queued: 0 } as PublishResponse, '„publish“ erneut gestartet')).toEqual([{ type: 'success', message: '„publish“ erneut gestartet' }]);
    const queued = repeatToasts({ queued: 3, next_start_at: at(18, 0), rejected: [], already_queued: 0 } as PublishResponse, '„publish“ erneut gestartet');
    expect(queued).toEqual([{ type: 'info', message: 'Limit erreicht – geht um 18:00 raus' }]);
  });
});

describe('mergeOutcomes', () => {
  it('two runs of one click become one outcome with the sums, the earliest start and the job', () => {
    const merged = mergeOutcomes([
      { status: 'started', job, queue: info({ queued: 1, next_start_at: at(12, 0) }) },
      queuedOutcome({ queued: 2, next_start_at: at(10, 0), rejected: [{ file: 'a', reason: 'incomplete' }] }),
    ]);
    expect(merged).toMatchObject({ status: 'started', queue: { queued: 3, next_start_at: at(10, 0), rejected: [{ file: 'a' }] } });
  });

  it('a declined run is left out; one real outcome stays as it is', () => {
    const started: PublishOutcome = { status: 'started', job };
    expect(mergeOutcomes([{ status: 'cancelled' }, started])).toBe(started);
    expect(mergeOutcomes([{ status: 'cancelled' }])).toEqual({ status: 'cancelled' });
  });
});
