import { describe, it, expect } from 'vitest';
import { quotaStopBody, settingsSavedText, stopLabel, stopTitle } from '@/lib/publish-queue-text';
import type { PublishQueueState } from '@/types/publish-queue';

const queue = (quota: Partial<NonNullable<PublishQueueState['quota']>>, limit = 100): PublishQueueState => ({
  enabled: true, waiting: 1, entries: [],
  stop: { reason: 'quota', since: '2026-12-14T09:00:00.000Z', used: limit, limit },
  quota: { used: limit, limit, free: 0, checked_at: null, resume_at_percent: 100, ...quota },
});

describe('quotaStopBody', () => {
  it('names the resume share and the check time', () => {
    const text = quotaStopBody(queue({ resume_at_percent: 90, checked_at: new Date(2026, 11, 14, 10, 19).toISOString() }));
    expect(text).toBe('Geht weiter ab 90 von 100 · geprüft am 14. Dezember um 10:19');
  });

  it('resumes with the first free place at 100 %, without a check time', () => {
    expect(quotaStopBody(queue({}))).toBe('Geht weiter, sobald ein Platz frei ist');
  });
});

describe('settingsSavedText', () => {
  it('says only „gespeichert“ when no ad started, singular for one and plural for more', () => {
    expect(settingsSavedText(undefined)).toBe('Einstellungen gespeichert');
    expect(settingsSavedText(0)).toBe('Einstellungen gespeichert');
    expect(settingsSavedText(1)).toBe('Einstellungen gespeichert – 1 wartende Anzeige startet jetzt');
    expect(settingsSavedText(3)).toBe('Einstellungen gespeichert – 3 wartende Anzeigen starten jetzt');
  });
});

describe('stopTitle', () => {
  const since = '2026-12-14T09:00:00.000Z';
  it('names what a failed stop waits for', () => {
    expect(stopTitle({ reason: 'failed', detail: 'login', since })).toBe('Veröffentlichen angehalten – der Bot braucht dich (Anmeldung)');
    expect(stopTitle({ reason: 'failed', detail: 'payment', since })).toBe('Veröffentlichen angehalten – Kleinanzeigen verlangt eine Zahlung');
    expect(stopTitle({ reason: 'failed', detail: 'failures', since })).toBe('Veröffentlichen angehalten – 3 Läufe in Folge ohne Erfolg');
  });

  it('says only „Veröffentlichen angehalten“ for a failed stop without detail', () => {
    expect(stopTitle({ reason: 'failed', since })).toBe('Veröffentlichen angehalten');
  });

  it('names the end of a running captcha pause, else only the stop, and a cancelled job', () => {
    expect(stopTitle({ reason: 'captcha', since }, new Date(2026, 11, 14, 15, 5).toISOString())).toBe('Captcha erkannt – geht um 15:05 automatisch weiter');
    expect(stopTitle({ reason: 'captcha', since })).toBe('Captcha erkannt – Warteschlange angehalten');
    expect(stopTitle({ reason: 'cancelled', since })).toBe('Warteschlange angehalten');
  });
});

describe('stopLabel', () => {
  it('labels every stop for the admin overview', () => {
    expect(stopLabel('cancelled')).toBe('Angehalten');
    expect(stopLabel('quota')).toBe('Kontingent voll');
    expect(stopLabel('captcha')).toBe('Captcha');
    expect(stopLabel('failed')).toBe('Bot braucht dich');
    expect(stopLabel('failed', 'login')).toBe('Anmeldung nötig');
  });
});
