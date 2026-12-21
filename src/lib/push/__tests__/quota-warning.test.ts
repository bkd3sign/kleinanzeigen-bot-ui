import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec } from './helpers';
import type { PushMessage, PushSubscriptionRecord, QuotaWarnPercent } from '../types';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

/** The quota snapshot the publish quota brake reads, controlled here. */
const snapshot = vi.hoisted(() => ({ value: null as null | { free: number; percent: number; used: number; limit: number } }));
vi.mock('@/lib/stats/quota', () => ({ generalQuotaSnapshot: () => snapshot.value }));

const QUIET_ALWAYS = { enabled: true, from: '00:00', to: '23:59', tz: 'UTC' };
const EP = 'https://fcm.googleapis.com/p/1';
let dir: string;

const used = (n: number, limit = 100) => { snapshot.value = { used: n, limit, free: Math.max(0, limit - n), percent: (n * 100) / limit }; };
const bodies = () => sendNotification.mock.calls.map((c) => JSON.parse(c[1] as string).notification.body as string);
const titles = () => sendNotification.mock.calls.map((c) => JSON.parse(c[1] as string).notification.title as string);

const on = (endpoint: string, percent: QuotaWarnPercent, extra: Partial<PushSubscriptionRecord> = {}): PushSubscriptionRecord =>
  rec(endpoint, { quota_warn: { enabled: true, percent }, ...extra });

async function setup(records: PushSubscriptionRecord[]) {
  const store = await import('../store');
  for (const r of records) await store.upsertSubscription(dir, r);
  return { store, warning: await import('../quota-warning'), deferred: await import('../deferred') };
}

beforeEach(async () => {
  dir = makeTmpBotDir();
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201 });
  snapshot.value = null;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('quota warning', () => {
  it('is off by default: nothing is sent however full the quota is', async () => {
    const { warning } = await setup([rec(EP)]);
    used(100);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('warns once when the chosen percent is reached, not again for the same level, and again after the usage fell below it', async () => {
    const { warning } = await setup([on(EP, 90)]);
    used(89);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).not.toHaveBeenCalled();

    used(90);
    await warning.checkQuotaWarning(dir);
    expect(bodies()).toEqual(['90 von 100 kostenlosen Anzeigen genutzt.']);

    used(93);
    await warning.checkQuotaWarning(dir);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);

    used(80);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    used(91);
    await warning.checkQuotaWarning(dir);
    expect(bodies()[1]).toBe('91 von 100 kostenlosen Anzeigen genutzt.');
  });

  it('keeps what it told across a restart', async () => {
    const first = await setup([on(EP, 80)]);
    used(85);
    await first.warning.checkQuotaWarning(dir);
    vi.resetModules();
    await (await import('../quota-warning')).checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('a changed percent is a new level: it warns again when already reached', async () => {
    const { warning, store } = await setup([on(EP, 80)]);
    used(96);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    await store.updateSubscription(dir, EP, { quota_warn: { enabled: true, percent: 95 } });
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(2);
  });

  it('each device follows its own percent and an off device gets nothing', async () => {
    const { warning } = await setup([on(EP, 80), on('https://fcm.googleapis.com/p/2', 95), rec('https://fcm.googleapis.com/p/3')]);
    used(85);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0].endpoint).toBe(EP);
  });

  it('at 100 % with the publish protection off it names the full quota with the price of an extra ad', async () => {
    const { warning } = await setup([on(EP, 100)]);
    used(100);
    await warning.checkQuotaWarning(dir);
    expect(bodies()).toHaveLength(1);
    expect(titles()).toEqual(['Kontingent voll']);
    expect(bodies()[0]).toMatch(/^100 von 100 – neue Anzeigen kosten \d+,\d{2} €\.$/);
  });

  it('at 100 % the warning also goes out while the publish protection is on (its own opt-in next to the quota stop push)', async () => {
    fs.writeFileSync(path.join(dir, 'config.yaml'), 'publish_limit:\n  enabled: true\n  per_window: null\n  window_hours: 3\n  scope: shared\n  resume_at_percent: 100\n');
    const { warning } = await setup([on(EP, 100)]);
    used(100);
    await warning.checkQuotaWarning(dir);
    expect(titles()).toEqual(['Kontingent voll']);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('reaches a device registered before the setting existed (its prefs have no quota_warning key)', async () => {
    const { quota_warning: _gone, ...oldPrefs } = rec(EP).prefs;
    const { warning } = await setup([on(EP, 80, { prefs: oldPrefs as PushSubscriptionRecord['prefs'] })]);
    used(85);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('a warning deferred in quiet hours is not delivered once the toggle was switched off meanwhile', async () => {
    const { warning, deferred, store } = await setup([on(EP, 80, { quiet: QUIET_ALWAYS })]);
    used(85);
    await warning.checkQuotaWarning(dir);
    expect(deferred.readDeferred(dir)).toHaveLength(1);
    await store.updateSubscription(dir, EP, { quota_warn: { enabled: false, percent: 80 } });
    await deferred.flushDeferredPushes(() => true, new Date('2026-12-14T23:59:30Z'));
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deferred.readDeferred(dir)).toEqual([]);
  });

  it('sends nothing for unknown or stale numbers', async () => {
    const { warning } = await setup([on(EP, 80)]);
    snapshot.value = null;
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('inside quiet hours it waits and goes out once they are over', async () => {
    const { warning, deferred } = await setup([on(EP, 90, { quiet: QUIET_ALWAYS })]);
    used(92);
    await warning.checkQuotaWarning(dir);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deferred.readDeferred(dir)).toHaveLength(1);

    await deferred.flushDeferredPushes(() => true, new Date('2026-12-14T12:30:00Z'));
    expect(sendNotification).not.toHaveBeenCalled();
    await deferred.flushDeferredPushes(() => true, new Date('2026-12-14T23:59:30Z'));
    expect(bodies()).toEqual(['92 von 100 kostenlosen Anzeigen genutzt.']);
    expect(deferred.readDeferred(dir)).toEqual([]);
  });

  it('a deferred warning is dropped when the usage fell below the percent meanwhile', async () => {
    const { warning, deferred } = await setup([on(EP, 90, { quiet: QUIET_ALWAYS })]);
    used(92);
    await warning.checkQuotaWarning(dir);
    used(50);
    const holds = (check: NonNullable<PushMessage['deferCheck']>) => check.kind === 'quota-warn' && snapshot.value !== null && snapshot.value.used * 100 >= snapshot.value.limit * check.threshold;
    await deferred.flushDeferredPushes(holds, new Date('2026-12-14T23:59:30Z'));
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deferred.readDeferred(dir)).toEqual([]);
  });
});

describe('deferred pushes', () => {
  const stop: PushMessage = {
    type: 'action_required', title: 'Kontingent voll', body: '100 von 100 genutzt – Anzeigen warten.', url: '/jobs', tag: 'publish-quota-stop',
    bypassQuiet: false, deferKey: 'publish-quota:/ws', deferCheck: { kind: 'quota-stop', workspace: '/ws' },
  };
  const resume: PushMessage = {
    type: 'action_required', title: 'Kontingent frei', body: '50 von 100 – Veröffentlichen läuft weiter.',
    url: '/jobs', tag: 'publish-quota-resume', bypassQuiet: false, deferKey: 'publish-quota:/ws',
  };
  const AFTER = new Date('2026-12-14T23:59:30Z');
  const holdsNothing = () => false;

  it('a stop followed by its resume inside one quiet window leaves only the resume', async () => {
    const { deferred } = await setup([rec(EP, { quiet: QUIET_ALWAYS })]);
    const send = await import('../send');
    await send.sendPush(dir, stop);
    await send.sendPush(dir, resume);
    expect(deferred.readDeferred(dir).map((d) => d.msg.tag)).toEqual(['publish-quota-resume']);
    await deferred.flushDeferredPushes(holdsNothing, AFTER);
    expect(bodies()).toEqual([resume.body]);
  });

  it('a deferred stop is dropped at delivery when it no longer holds, and sent while it does', async () => {
    const { deferred } = await setup([rec(EP, { quiet: QUIET_ALWAYS })]);
    const send = await import('../send');
    await send.sendPush(dir, stop);
    await deferred.flushDeferredPushes(holdsNothing, AFTER);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deferred.readDeferred(dir)).toEqual([]);

    await send.sendPush(dir, stop);
    await deferred.flushDeferredPushes(() => true, AFTER);
    expect(bodies()).toEqual([stop.body]);
  });

  it('survives a restart between deferral and delivery', async () => {
    const { deferred } = await setup([rec(EP, { quiet: QUIET_ALWAYS })]);
    await (await import('../send')).sendPush(dir, resume);
    expect(fs.existsSync(path.join(dir, '.data', 'push-deferred.json'))).toBe(true);
    vi.resetModules();
    const after = await import('../deferred');
    await after.flushDeferredPushes(holdsNothing, AFTER);
    expect(bodies()).toEqual([resume.body]);
    expect(deferred).toBeDefined();
  });

  it('sends nothing to a device that was deleted meanwhile, and forgets its entry', async () => {
    const { store, deferred } = await setup([rec(EP, { quiet: QUIET_ALWAYS })]);
    await (await import('../send')).sendPush(dir, resume);
    await store.removeSubscription(dir, EP);
    await deferred.flushDeferredPushes(holdsNothing, AFTER);
    expect(sendNotification).not.toHaveBeenCalled();
    expect(deferred.readDeferred(dir)).toEqual([]);
  });

  it('only deferrable messages wait: others are dropped inside quiet hours as before', async () => {
    const { deferred } = await setup([rec(EP, { quiet: QUIET_ALWAYS })]);
    await (await import('../send')).sendPush(dir, { ...resume, deferKey: undefined });
    expect(deferred.readDeferred(dir)).toEqual([]);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
