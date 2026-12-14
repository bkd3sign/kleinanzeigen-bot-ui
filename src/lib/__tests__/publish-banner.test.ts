import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import type { PublishQueueState } from '@/types/publish-queue';
import { buildQuotaView } from '@/lib/ads/quota-view';
import { publishBanner } from '@/lib/publish-banner';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const bucket = (used: number) => buildQuotaView({ fetched_at: '2026-12-14T10:00:00.000Z', buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] }, catalog)!.limited;

const SINCE = '2026-12-14T09:00:00.000Z';
const queue = (over: Partial<PublishQueueState> = {}): PublishQueueState => ({ enabled: true, waiting: 0, entries: [], ...over });
const quotaStop = (over: Partial<PublishQueueState> = {}) => queue({
  waiting: 2,
  stop: { reason: 'quota', since: SINCE, used: 100, limit: 100 },
  quota: { used: 100, limit: 100, free: 0, checked_at: null, resume_at_percent: 80 },
  ...over,
});

describe('publishBanner priority', () => {
  it('says nothing without a queue, a stop, waiting ads or a nearly full quota', () => {
    expect(publishBanner(null, undefined, false)).toBeNull();
    expect(publishBanner(bucket(50), queue(), false)).toBeNull();
  });

  it('admin pause outranks every stop', () => {
    const banner = publishBanner(bucket(100), quotaStop({ admin_paused: { since: SINCE }, stop: { reason: 'captcha', since: SINCE } }), false);
    expect(banner).toMatchObject({ kind: 'admin-pause', dismissKey: null, actions: ['clear'] });
    expect(publishBanner(bucket(100), quotaStop({ admin_paused: { since: SINCE } }), true)).toMatchObject({ kind: 'admin-pause', actions: ['admin-resume', 'clear'] });
  });

  it('a captcha, cancel or failure stop outranks the quota stop and the quota', () => {
    const banner = publishBanner(bucket(100), quotaStop({ stop: { reason: 'failed', detail: 'login', since: SINCE } }), false);
    expect(banner).toMatchObject({ kind: 'stop', dismissKey: null, actions: ['resume', 'clear'] });
    expect(banner?.strong).toContain('Anmeldung');
  });

  it('a captcha hold of the plan over a quota stop shows the captcha', () => {
    expect(publishBanner(bucket(100), quotaStop({ wait_reason: 'captcha' }), false)?.kind).toBe('stop');
  });

  it.each([[100], [95], [85], [null]])('a quota stop with known numbers is red and not hideable whatever the bucket shows (%s)', (used) => {
    const banner = publishBanner(used === null ? null : bucket(used), quotaStop(), false);
    expect(banner).toMatchObject({ kind: 'quota-stop', tone: 'danger', dismissKey: null, actions: ['check', 'clear'] });
    expect(banner?.rest).toContain('Geht weiter ab 80 von 100');
  });

  it('a quota stop without waiting ads has no „Warteschlange leeren“', () => {
    expect(publishBanner(null, quotaStop({ waiting: 0 }), false)?.actions).toEqual(['check']);
  });

  it('a quota stop on unknown numbers says the ads run on', () => {
    const banner = publishBanner(bucket(100), quotaStop({ quota: { used: null, limit: null, free: null, checked_at: null, resume_at_percent: 100 } }), false);
    expect(banner).toMatchObject({ kind: 'quota-unknown', tone: 'info', dismissKey: null, actions: ['check', 'clear'] });
  });

  it('the full quota without a queue stop is red and hideable only while the protection is on', () => {
    expect(publishBanner(bucket(100), queue({ enabled: true }), false)).toMatchObject({ kind: 'quota', tone: 'danger', dismissKey: 'stop' });
    expect(publishBanner(bucket(100), queue({ enabled: false }), false)).toMatchObject({ kind: 'quota', dismissKey: null });
    expect(publishBanner(bucket(100), undefined, false)?.dismissKey).toBeNull();
  });

  it('the nearly full quota is a hideable warning when nothing waits', () => {
    expect(publishBanner(bucket(95), queue(), false)).toMatchObject({ kind: 'quota', dismissKey: 'warn', actions: [] });
  });

  it('waiting ads: count, next start and clear; only an admin may ignore the limit', () => {
    const waiting = queue({ waiting: 7, next_start_at: new Date(2026, 11, 14, 10, 47).toISOString() });
    const banner = publishBanner(null, waiting, false);
    expect(banner).toMatchObject({ kind: 'waiting', tone: 'info', dismissKey: null, actions: ['clear'] });
    expect(banner!.strong + banner!.rest).toBe('7 Anzeigen warten · nächster Start 10:47');
    expect(publishBanner(null, waiting, true)?.actions).toEqual(['clear', 'ignore']);
  });
});

describe('publishBanner waiting and hidden quota', () => {
  const waiting = queue({ waiting: 7, next_start_at: new Date(2026, 11, 14, 10, 47).toISOString() });

  it('waiting ads win over the blue warning and carry its numbers', () => {
    const banner = publishBanner(bucket(96), waiting, false);
    expect(banner).toMatchObject({ kind: 'waiting', dismissKey: null, actions: ['clear'] });
    expect(banner!.strong + banner!.rest).toBe('7 Anzeigen warten · nächster Start 10:47 · Kontingent 96 von 100');
  });

  it('the red full quota still outranks waiting ads', () => {
    expect(publishBanner(bucket(100), waiting, false)?.kind).toBe('quota');
  });

  it('a hidden warning falls through to the waiting ads, without the quota numbers', () => {
    const banner = publishBanner(bucket(96), waiting, false, { warn: true });
    expect(banner?.kind).toBe('waiting');
    expect(banner!.strong + banner!.rest).toBe('7 Anzeigen warten · nächster Start 10:47');
  });

  it('a hidden warning or stop with nothing else to say gives null', () => {
    expect(publishBanner(bucket(96), queue(), false, { warn: true })).toBeNull();
    expect(publishBanner(bucket(100), queue(), false, { stop: true })).toBeNull();
  });

  it('a hidden red stop falls through to waiting ads; a hidden warning does not hide the stop', () => {
    expect(publishBanner(bucket(100), waiting, false, { stop: true })?.kind).toBe('waiting');
    expect(publishBanner(bucket(100), waiting, false, { warn: true })?.kind).toBe('quota');
  });
});

describe('publishBanner stop wording and tones', () => {
  const clockAt = (h: number, m: number) => new Date(2026, 11, 14, h, m).toISOString();

  it('the 90 % warning is blue (info), the full quota red', () => {
    expect(publishBanner(bucket(95), queue(), false)?.tone).toBe('info');
    expect(publishBanner(bucket(100), queue(), false)?.tone).toBe('danger');
  });

  it('the automatic pause after a failed run names its end, not „Bot braucht dich“', () => {
    const banner = publishBanner(null, queue({ waiting: 2, wait_reason: 'failed', next_start_at: clockAt(10, 47) }), false);
    expect(banner).toMatchObject({ kind: 'stop', actions: ['resume', 'clear'] });
    expect(banner!.strong + banner!.rest).toBe('Veröffentlichen angehalten · nächster Start 10:47 · 2 Anzeigen warten');
  });

  it('a failure stop of its own keeps its label', () => {
    const banner = publishBanner(null, queue({ waiting: 2, wait_reason: 'failed', stop: { reason: 'failed', detail: 'login', since: SINCE } }), false);
    expect(banner!.strong + banner!.rest).toBe('Veröffentlichen angehalten – der Bot braucht dich (Anmeldung) · 2 Anzeigen warten');
  });

  it('a captcha cooldown names the time it goes on, a captcha without one says Captcha', () => {
    const stop = { reason: 'captcha' as const, since: SINCE };
    expect(publishBanner(null, queue({ waiting: 1, wait_reason: 'captcha', stop, auto_resume_at: clockAt(16, 5) }), false)!.strong).toBe('Captcha erkannt – geht um 16:05 automatisch weiter');
    expect(publishBanner(null, queue({ waiting: 1, wait_reason: 'captcha', stop }), false)!.strong).toBe('Captcha erkannt – Warteschlange angehalten');
  });

  it('a cancelled queue reads „Warteschlange gestoppt“', () => {
    const banner = publishBanner(null, queue({ waiting: 3, wait_reason: 'cancelled', stop: { reason: 'cancelled', since: SINCE } }), false);
    expect(banner!.strong).toBe('Warteschlange angehalten');
  });
});
