import { describe, it, expect } from 'vitest';
import { formatStand, refreshFailureMessage } from '../sync-labels';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe('formatStand', () => {
  it('says there was no sync when the timestamp is missing or broken', () => {
    expect(formatStand(null, NOW)).toBe('Noch kein Abgleich mit Kleinanzeigen');
    expect(formatStand('', NOW)).toBe('Noch kein Abgleich mit Kleinanzeigen');
    expect(formatStand('not-a-date', NOW)).toBe('Noch kein Abgleich mit Kleinanzeigen');
  });

  it('counts minutes, hours and days', () => {
    expect(formatStand(ago(20_000), NOW)).toBe('Stand: gerade eben');
    expect(formatStand(ago(12 * MIN), NOW)).toBe('Stand: vor 12 Min');
    expect(formatStand(ago(59 * MIN + 59_000), NOW)).toBe('Stand: vor 59 Min');
    expect(formatStand(ago(3 * HOUR + 10 * MIN), NOW)).toBe('Stand: vor 3 Std');
    expect(formatStand(ago(DAY + HOUR), NOW)).toBe('Stand: vor 1 Tag');
    expect(formatStand(ago(17 * DAY), NOW)).toBe('Stand: vor 17 Tagen');
  });

  it('treats a timestamp slightly in the future (clock skew) as just now', () => {
    expect(formatStand(new Date(NOW + 5000).toISOString(), NOW)).toBe('Stand: gerade eben');
  });
});

describe('refreshFailureMessage', () => {
  it('names the dead session for the bot login', () => {
    expect(refreshFailureMessage('expired')).toBe('Kleinanzeigen-Sitzung abgelaufen – bitte im Bot einloggen');
    expect(refreshFailureMessage('no-session')).toBe('Kleinanzeigen-Sitzung abgelaufen – bitte im Bot einloggen');
  });

  it('names a refusal and an unreachable Kleinanzeigen differently', () => {
    expect(refreshFailureMessage('blocked')).toBe('Kleinanzeigen hat den Abgleich abgelehnt – später erneut versuchen');
    expect(refreshFailureMessage('unreachable')).toContain('nicht erreichbar');
  });

  it('says a busy browser lets the sync follow automatically', () => {
    expect(refreshFailureMessage('deferred')).toBe('Browser gerade belegt (Bot oder Login-Fenster) – Abgleich folgt automatisch');
  });
});
