import { describe, it, expect } from 'vitest';
import { describeLoginView } from '../login-view';

const base = { mode: 'auto' as const, failed: false, pause: null };

describe('describeLoginView', () => {
  it('shows the plain prompt without a reason when nothing went wrong', () => {
    expect(describeLoginView(base)).toEqual({
      title: null,
      text: 'Mit Kleinanzeigen verbinden um Nachrichten zu lesen und zu beantworten.',
      reason: null,
    });
  });

  it('names what went wrong after a failed automatic login (real error from the session)', () => {
    const v = describeLoginView({ ...base, failed: true, error: 'Login fehlgeschlagen — Cookies ungültig nach Anmeldung.' });
    expect(v.title).toBe('Login erforderlich');
    expect(v.reason).toBe('Login fehlgeschlagen — Cookies ungültig nach Anmeldung.');
  });

  it('shows no reason line when there is no error text to show', () => {
    expect(describeLoginView({ ...base, failed: true }).reason).toBeNull();
    expect(describeLoginView({ ...base, failed: true, error: '  ' }).reason).toBeNull();
  });

  it('does not show an old error text once the session is not failed any more', () => {
    expect(describeLoginView({ ...base, failed: false, error: 'alt' }).reason).toBeNull();
  });

  it('explains a redirect loop of the last browser login when there is no session error', () => {
    const v = describeLoginView({ ...base, failed: false, loginLoop: 'stuck' });
    expect(v.reason).toBe('Kleinanzeigen-Login hängt in einer Schleife. Das Zurücksetzen hat nicht geholfen – bitte „Zurücksetzen und neu starten“ wählen.');
  });

  // The loop hint is only about the last VNC attempt; a newer, different failure is the real news.
  it('shows the real session error first when there is one', () => {
    const v = describeLoginView({ ...base, failed: true, error: 'Login fehlgeschlagen — Cookies ungültig nach Anmeldung.', loginLoop: 'stuck' });
    expect(v.reason).toBe('Login fehlgeschlagen — Cookies ungültig nach Anmeldung.');
  });

  it('keeps the pause explanation of the auto-responder as the main text', () => {
    const v = describeLoginView({ ...base, failed: true, pause: { title: 'Auto-Antworten pausiert', description: 'Login nötig.' } });
    expect(v.title).toBe('Auto-Antworten pausiert');
    expect(v.text).toBe('Login nötig.');
  });

  it('mentions the visible browser in visible mode', () => {
    expect(describeLoginView({ ...base, mode: 'visible' }).text).toContain('Die Anmeldung läuft im sichtbaren Browser.');
  });
});
