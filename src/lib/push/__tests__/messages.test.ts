import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec, writeUsers } from './helpers';
import type { Job, JobStatus } from '@/types/bot';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));
vi.mock('@/lib/bot/runner', () => ({ runBotCommand: vi.fn(), hasBrowserConnectionError: () => false }));

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201 });
  vi.resetModules();
  vi.doUnmock('../send');
  delete (globalThis as { __pushJobNotified?: unknown }).__pushJobNotified;
});

afterEach(async () => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const job = (over: Partial<Job> = {}): Job => ({
  job_id: 'job_1',
  command: 'publish --ads=due',
  status: 'running',
  started_at: '2026-11-28T08:00:00Z',
  output: '',
  user_id: 'u1',
  workspace: dir,
  ...over,
});

/** `notify` replaced by a spy: what would go out, without the store and sender. */
async function load() {
  const notify = vi.fn();
  vi.doMock('../send', () => ({ notify }));
  const messages = await import('../messages');
  return { messages, notify };
}

describe('jobPushMessage', () => {
  it.each<[JobStatus, string, string, string]>([
    ['mfa_required', 'action_required', 'Bot braucht dich', 'MFA-Code nötig – der Lauf „publish --ads=due“ wartet auf dich'],
    ['login_required', 'action_required', 'Bot braucht dich', 'Login im Bot-Browser bestätigen – der Lauf „publish --ads=due“ wartet'],
    ['waiting_for_user', 'action_required', 'Bot braucht dich', 'Login im Bot-Browser bestätigen – der Lauf „publish --ads=due“ wartet'],
    ['failed', 'job_failed', 'Job fehlgeschlagen', '„publish --ads=due“ ist gescheitert – Details im Job-Log unter „Jobs“'],
    ['completed', 'job_completed', 'Job abgeschlossen', '„publish --ads=due“ ist fertig – ohne Fehler'],
    ['completed_with_errors', 'job_completed', 'Job abgeschlossen', '„publish --ads=due“ ist fertig – einzelne Schritte sind fehlgeschlagen'],
  ])('%s → %s', async (status, type, title, body) => {
    const { messages } = await load();
    expect(messages.jobPushMessage(job(), status)).toMatchObject({ type, title, body, tag: 'job-job_1', url: '/jobs' });
  });

  it('returns null for running/queued', async () => {
    const { messages } = await load();
    expect(messages.jobPushMessage(job(), 'running')).toBeNull();
    expect(messages.jobPushMessage(job(), 'queued')).toBeNull();
  });

  it('names a payment pause as a payment, not a login', async () => {
    const { messages } = await load();
    expect(messages.jobPushMessage(job({ pause_reason: 'payment' }), 'waiting_for_user')).toMatchObject({
      type: 'action_required', bypassQuiet: true,
      body: 'Kleinanzeigen verlangt eine Bezahlung – der Lauf „publish --ads=due“ wartet im Bot-Browser',
    });
  });

  it('body contains command but never ad titles', async () => {
    const { messages } = await load();
    const j = job({ output: 'Ad "Mein geheimer Titel" failed', ad_issues: [{ title: 'Mein geheimer Titel' } as never] });
    for (const s of ['failed', 'completed', 'completed_with_errors', 'mfa_required'] as JobStatus[]) {
      expect(JSON.stringify(messages.jobPushMessage(j, s))).not.toContain('Mein geheimer Titel');
    }
  });

  it('action_required messages set bypassQuiet, others do not', async () => {
    const { messages } = await load();
    expect(messages.jobPushMessage(job(), 'mfa_required')?.bypassQuiet).toBe(true);
    expect(messages.jobPushMessage(job(), 'waiting_for_user')?.bypassQuiet).toBe(true);
    expect(messages.jobPushMessage(job(), 'login_required')?.bypassQuiet).toBe(true);
    expect(messages.jobPushMessage(job(), 'failed')?.bypassQuiet).toBeUndefined();
  });

  it('carries the exact actions', async () => {
    const { messages } = await load();
    expect(messages.jobPushMessage(job(), 'mfa_required')?.actions).toEqual([{ action: 'open-job', title: 'Job öffnen', url: '/jobs' }]);
    expect(messages.jobPushMessage(job(), 'failed')?.actions).toEqual([{ action: 'job-log', title: 'Job-Log', url: '/jobs' }]);
    expect(messages.jobPushMessage(job(), 'completed')?.actions).toBeUndefined();
  });
});

describe('notifyJobStatus', () => {
  it('fires once per job_id+status across repeated calls', async () => {
    const { messages, notify } = await load();
    const j = job();
    messages.notifyJobStatus(j, 'mfa_required');
    messages.notifyJobStatus(j, 'mfa_required');
    // The terminal mfa_required at close collapses into the same key.
    messages.notifyJobStatus({ ...j, status: 'mfa_required' }, 'mfa_required');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(dir, expect.objectContaining({ type: 'action_required', body: 'MFA-Code nötig – der Lauf „publish --ads=due“ wartet auf dich' }));
  });

  it('a different status of the same job fires again', async () => {
    const { messages, notify } = await load();
    const j = job();
    messages.notifyJobStatus(j, 'waiting_for_user');
    messages.notifyJobStatus(j, 'failed');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('fires again after retry_count increments', async () => {
    const { messages, notify } = await load();
    messages.notifyJobStatus(job(), 'failed');
    messages.notifyJobStatus(job({ retry_count: 1 }), 'failed');
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('sends nothing for running/queued', async () => {
    const { messages, notify } = await load();
    messages.notifyJobStatus(job(), 'running');
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifies the job workspace even for a scheduler job without user', async () => {
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ user_id: '' }), 'failed');
    expect(notify).toHaveBeenCalledWith(dir, expect.anything());
  });

  it('single-user mode sends no copies', async () => {
    writeUsers(dir, ['a']);
    const { messages, notify } = await load();
    messages.notifyJobStatus(job(), 'failed');
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe('others_alerts copies (multi-user)', () => {
  const ws = (id: string) => path.join(dir, 'users', id);
  /** admin `a`, plain users `b` and `c`; `a` and `d` are admins when `d` is listed. */
  function multi(ids = ['a', 'b', 'c'], roles: Record<string, 'admin' | 'user'> = {}) {
    writeUsers(dir, ids, roles);
  }

  it('admin with others_alerts on gets the failed job of another user', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('b') }), 'failed');
    expect(notify).toHaveBeenCalledWith(ws('b'), expect.objectContaining({ type: 'job_failed' }));
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'others_alerts', title: 'b: Job fehlgeschlagen', url: '/jobs', tag: 'job-job_1', actions: [{ action: 'job-log', title: 'Job-Log', url: '/jobs' }] }));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('non-admin never gets others\' alerts', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('b') }), 'failed');
    expect(notify.mock.calls.map((c) => c[0])).not.toContain(ws('c'));
  });

  it('own job not duplicated for an admin', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('a') }), 'failed');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'job_failed' }));
  });

  it('display_name with @ falls back to Anderer Nutzer', async () => {
    multi();
    const users = await import('@/lib/yaml/users');
    const data = users.loadUsers()!;
    data.users.find((u) => u.id === 'b')!.display_name = 'anna@example.test';
    users.saveUsers(data);
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('b') }), 'failed');
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ title: 'Anderer Nutzer: Job fehlgeschlagen' }));
  });

  it('an empty display_name falls back too', async () => {
    multi();
    const users = await import('@/lib/yaml/users');
    const data = users.loadUsers()!;
    data.users.find((u) => u.id === 'b')!.display_name = '';
    users.saveUsers(data);
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('b') }), 'failed');
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ title: 'Anderer Nutzer: Job fehlgeschlagen' }));
  });

  it('copies an MFA request with bypassQuiet, but not a finished job', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: ws('b') }), 'mfa_required');
    messages.notifyJobStatus(job({ job_id: 'job_2', workspace: ws('b') }), 'completed');
    const copies = notify.mock.calls.filter((c) => c[1].type === 'others_alerts');
    expect(copies).toHaveLength(1);
    expect(copies[0][1]).toMatchObject({ title: 'b: Bot braucht dich', bypassQuiet: true });
  });

  it('a captcha stop goes to the owner as an action and to the other admins as an alert copy, never twice to one workspace', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyCaptchaStop(ws('b'), [ws('b'), ws('c')]);
    expect(notify).toHaveBeenCalledWith(ws('b'), expect.objectContaining({ type: 'action_required', title: 'Captcha erkannt', body: 'Veröffentlichen gestoppt – in Chrome lösen und fortsetzen.', bypassQuiet: true }));
    expect(notify).toHaveBeenCalledWith(ws('c'), expect.objectContaining({ type: 'action_required' }));
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'others_alerts', title: 'b: Captcha erkannt', body: 'Veröffentlichen gestoppt – in Chrome lösen und fortsetzen.' }));
    expect(notify).toHaveBeenCalledTimes(3);
    messages.notifyCaptchaStop(ws('b'), [], () => '2026-12-14T15:05:00Z');
    expect(notify).toHaveBeenCalledWith(ws('b'), expect.objectContaining({ title: 'Captcha erkannt', body: 'Pause bis 16:05 – oder in Chrome lösen und fortsetzen.' }));
  });

  it('a captcha pause names each recipient\'s own Berlin time, and the admin copy the stopped account\'s', async () => {
    multi();
    const { messages, notify } = await load();
    const at: Record<string, string> = { [ws('b')]: '2026-12-14T15:05:00Z', [ws('c')]: '2026-12-14T18:30:00Z' };
    messages.notifyCaptchaStop(ws('b'), [ws('b'), ws('c')], (owner) => at[owner]);
    expect(notify).toHaveBeenCalledWith(ws('b'), expect.objectContaining({ type: 'action_required', body: 'Pause bis 16:05 – oder in Chrome lösen und fortsetzen.' }));
    expect(notify).toHaveBeenCalledWith(ws('c'), expect.objectContaining({ type: 'action_required', body: 'Pause bis 19:30 – oder in Chrome lösen und fortsetzen.' }));
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'others_alerts', title: 'b: Captcha erkannt', body: 'Pause bis 16:05 – oder in Chrome lösen und fortsetzen.' }));
  });

  it('a failed stop pushes its own text to the owner and an alert copy to the other admins', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyPublishFailedStop(ws('b'), 'repeated');
    expect(notify).toHaveBeenCalledWith(ws('b'), expect.objectContaining({ type: 'action_required', title: 'Veröffentlichen gestoppt', body: '3 Läufe ohne Erfolg – Job-Log prüfen.' }));
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'others_alerts', title: 'b: Veröffentlichen gestoppt', body: '3 Läufe ohne Erfolg – Job-Log prüfen.' }));
    messages.notifyPublishFailedStop(ws('b'));
    expect(notify).toHaveBeenLastCalledWith(ws('a'), expect.objectContaining({ title: 'b: Veröffentlichen gestoppt', body: 'Anmeldung nötig – prüfen und fortsetzen.' }));
    messages.notifyPublishFailedStop(ws('b'), 'payment');
    expect(notify).toHaveBeenLastCalledWith(ws('a'), expect.objectContaining({ body: 'Kleinanzeigen verlangt eine Zahlung.' }));
  });

  it('the quota stop and resume respect quiet hours (also in the admin copy), the captcha and failed stops keep bypassing', async () => {
    multi();
    const { messages, notify } = await load();
    messages.notifyQuotaStop(ws('b'), 100, 100);
    messages.notifyQuotaResume(ws('b'), 90, 100);
    const quota = notify.mock.calls.map((c) => c[1]);
    expect(quota).toHaveLength(4);
    expect(quota.every((m) => m.bypassQuiet === false)).toBe(true);
    expect(quota[0]).toMatchObject({ type: 'action_required', title: 'Kontingent voll', body: '100 von 100 genutzt – Anzeigen warten.' });
    expect(quota[2]).toMatchObject({ type: 'action_required', title: 'Kontingent frei', body: '90 von 100 – Veröffentlichen läuft weiter.' });
    notify.mockClear();
    messages.notifyCaptchaStop(ws('b'));
    messages.notifyPublishFailedStop(ws('b'));
    expect(notify.mock.calls.every((c) => c[1].bypassQuiet === true)).toBe(true);
  });
});

/** Real store + sender: the admin's own preferences decide (`admin with it off gets nothing`). */
describe('others_alerts delivery by preference', () => {
  it('admin with it off gets nothing', async () => {
    writeUsers(dir, ['a', 'b']);
    const store = await import('../store');
    await store.upsertSubscription(path.join(dir, 'users', 'a'), rec('https://fcm.googleapis.com/a')); // others_alerts default off
    await store.upsertSubscription(path.join(dir, 'users', 'b'), rec('https://fcm.googleapis.com/b')); // the owner gets their own push
    const messages = await import('../messages');
    messages.notifyJobStatus(job({ workspace: path.join(dir, 'users', 'b') }), 'failed');
    // The owner's push proves the sends ran; a delivered copy would show up beside it.
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0]).toMatchObject({ endpoint: 'https://fcm.googleapis.com/b' });
  });

  it('admin with it on gets the copy', async () => {
    writeUsers(dir, ['a', 'b']);
    const store = await import('../store');
    const r = rec('https://fcm.googleapis.com/a');
    r.prefs.others_alerts = true;
    await store.upsertSubscription(path.join(dir, 'users', 'a'), r);
    const messages = await import('../messages');
    messages.notifyJobStatus(job({ workspace: path.join(dir, 'users', 'b') }), 'failed');
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    expect(JSON.parse(sendNotification.mock.calls[0][1] as string).notification.title).toBe('b: Job fehlgeschlagen');
  });
});

describe('skipped scheduled runs', () => {
  it('quota and limit skips push nothing (the run is only recorded in the job list)', async () => {
    const { messages, notify } = await load();
    messages.notifySkippedRun(job({ status: 'skipped' }), { kind: 'quota', used: 100, limit: 100 });
    messages.notifySkippedRun(job({ status: 'skipped' }), { kind: 'limit' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('notifyJobStatus sends nothing for a skipped job', async () => {
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ status: 'skipped' }), 'skipped');
    expect(messages.jobPushMessage(job(), 'skipped')).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it('no-owner skip pushes once', async () => {
    const { messages, notify } = await load();
    messages.notifySkippedRun(job({ status: 'skipped' }), { kind: 'no-owner' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toMatchObject({ title: 'Geplanter Lauf übersprungen', body: 'Lauf startete nicht – der Systemplan hat bei mehreren Nutzern keinen Besitzer' });
  });

  it('fee stop pushes once', async () => {
    const { messages, notify } = await load();
    messages.notifySkippedRun(job(), { kind: 'fees' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][1]).toMatchObject({ type: 'job_failed', body: 'Lauf startete nicht – die Anzeige kostet Gebühren und braucht deine Bestätigung', actions: [{ action: 'job-log', title: 'Job-Log', url: '/jobs' }] });
  });

  it('a skipped run is no job_completed and not quiet-bypassing (quiet hours apply)', async () => {
    const { messages, notify } = await load();
    messages.notifySkippedRun(job(), { kind: 'fees' });
    expect(notify.mock.calls[0][1].type).not.toBe('job_completed');
    expect(notify.mock.calls[0][1].bypassQuiet).toBeUndefined();
  });

  it('job_completed off does not suppress it', async () => {
    const store = await import('../store');
    const r = rec('https://fcm.googleapis.com/x');
    r.prefs.job_completed = false;
    r.prefs.job_failed = true;
    await store.upsertSubscription(dir, r);
    const jobs = await import('@/lib/bot/jobs');
    jobs.recordSkippedJob('publish --ads=new', dir, 'scheduler', 'publish-new', 'x', { kind: 'fees' });
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    expect(JSON.parse(sendNotification.mock.calls[0][1] as string).notification.body).toBe('Lauf startete nicht – die Anzeige kostet Gebühren und braucht deine Bestätigung');
  });

  it('recordSkippedJob pushes once through the real chain; the skipped job never reaches notifyJobStatus', async () => {
    const { notify } = await load();
    const jobs = await import('@/lib/bot/jobs');
    const skipped = jobs.recordSkippedJob('publish --ads=new', dir, 'scheduler', 'publish-new', 'x', { kind: 'fees' });
    expect(skipped.status).toBe('skipped');
    expect(notify).toHaveBeenCalledTimes(1);
    // notifyJobStatus remembers every job it handled: nothing was recorded for the skipped one.
    expect((globalThis as { __pushJobNotified?: Set<string> }).__pushJobNotified?.size ?? 0).toBe(0);
  });

  it('copies the skipped run to the other admins like a failed job', async () => {
    writeUsers(dir, ['a', 'b']);
    const { messages, notify } = await load();
    messages.notifySkippedRun(job({ workspace: path.join(dir, 'users', 'b') }), { kind: 'fees' });
    expect(notify).toHaveBeenCalledWith(path.join(dir, 'users', 'a'), expect.objectContaining({ type: 'others_alerts', title: 'b: Geplanter Lauf übersprungen' }));
  });
});

describe('fees: no push action publishes or confirms anything', () => {
  it('every action of every job message only navigates to /jobs', async () => {
    const { messages } = await load();
    const all = (['mfa_required', 'login_required', 'waiting_for_user', 'failed', 'completed', 'completed_with_errors'] as JobStatus[])
      .map((s) => messages.jobPushMessage(job(), s))
      .concat(messages.skippedRunMessage(job(), { kind: 'fees' }), messages.skippedRunMessage(job(), { kind: 'no-owner' }));
    for (const m of all) {
      expect(m?.url).toBe('/jobs');
      for (const a of m?.actions ?? []) expect(a.url).toBe('/jobs');
    }
  });
});

describe('system jobs (workspace = bot dir) in multi-user mode', () => {
  const ws = (id: string) => path.resolve(dir, 'users', id);

  it('go to the starting user and to every admin as their own job, never as „Anderer Nutzer“', async () => {
    writeUsers(dir, ['a', 'b', 'c'], { a: 'admin', b: 'user', c: 'admin' });
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ command: 'diagnose', workspace: dir, user_id: 'b' }), 'failed');
    const targets = notify.mock.calls.map((c) => c[0]).sort();
    expect(targets).toEqual([ws('a'), ws('b'), ws('c')].sort());
    for (const call of notify.mock.calls) {
      expect(call[1]).toMatchObject({ type: 'job_failed', title: 'Job fehlgeschlagen' });
      expect(call[1].title).not.toContain('Anderer Nutzer');
    }
  });

  it('an admin who started it gets it once', async () => {
    writeUsers(dir, ['a', 'b'], { a: 'admin', b: 'user' });
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: dir, user_id: 'a' }), 'failed');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(ws('a'), expect.objectContaining({ type: 'job_failed' }));
  });

  it('single-user mode keeps pushing to the bot dir itself', async () => {
    writeUsers(dir, ['a']);
    const { messages, notify } = await load();
    messages.notifyJobStatus(job({ workspace: dir, user_id: 'a' }), 'failed');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(dir, expect.objectContaining({ type: 'job_failed' }));
  });
});

describe('best effort', () => {
  it('an unreadable users.yaml never throws into the job flow and is logged by class only', async () => {
    fs.writeFileSync(path.join(dir, 'users.yaml'), 'users:\n  - email: anna@example.test\n    password_hash: "$2b$10$abcdefghijklmnopqrstuv"\n   broken: [unclosed\n');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { messages, notify } = await load();
    expect(() => messages.notifyJobStatus(job({ workspace: path.join(dir, 'users', 'b') }), 'failed')).not.toThrow();
    expect(() => messages.notifySkippedRun(job(), { kind: 'fees' })).not.toThrow();
    expect(notify).toHaveBeenCalled(); // the owner's own push went out before the admin lookup failed
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('YAMLException');
    expect(logged).not.toContain('anna@example.test');
    expect(logged).not.toContain('$2b$10$');
  });
});
