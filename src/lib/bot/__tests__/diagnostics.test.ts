import { describe, it, expect } from 'vitest';
import { diagnoseJobOutput, ORDER_FORM_HINT, type DiagnosticContext } from '../diagnostics';

const headless: DiagnosticContext = { browserMode: 'auto', visibleRun: false, retried: false, exitCode: 1 };
const visible: DiagnosticContext = { browserMode: 'visible', visibleRun: true, retried: false, exitCode: 1 };
const one = (output: string, ctx = headless) => {
  const hints = diagnoseJobOutput(output, ctx);
  expect(hints).toHaveLength(1);
  return hints[0];
};

describe('diagnoseJobOutput', () => {
  it('stays silent on healthy output', () => {
    expect(diagnoseJobOutput('[INFO] FERTIG: 6 Anzeigen von 6 Anzeigen heruntergeladen', headless)).toEqual([]);
  });

  it('explains an auto-cancel right after a successful publish and keeps other silent cancels hint-free', () => {
    const hung = one('--- Job automatisch abgebrochen: kein Output seit 12 Minuten (zuletzt: „ERFOLG: Anzeige mit ID 42 veröffentlicht“) ---\n', { ...headless, exitCode: -1 });
    expect(hung).toContain('danach keine Ausgabe mehr');
    expect(hung).toContain('Anzeigenliste prüfen');
    expect(diagnoseJobOutput('--- Job automatisch abgebrochen: kein Output seit 10 Minuten (zuletzt: „Lade Seite“) ---\n', { ...headless, exitCode: -1 })).toEqual([]);
  });

  // The page says "IP blocked", but from an invisible browser it is usually headless detection.
  it('blames headless detection for IP_RANGE_BLOCKED only without a visible browser', () => {
    const out = 'Auth0-Verifikation nach Absenden blieb unklar: STILL_ON_PASSWORD_PAGE + IP_RANGE_BLOCKED';
    expect(one(out)).toContain('Immer sichtbar (VNC)');
    const real = one(out, visible);
    expect(real).toContain('einige Stunden');
    expect(real).not.toContain('Immer sichtbar');
  });

  it('treats a forced-visible run in auto mode as visible for IP_RANGE_BLOCKED', () => {
    const out = 'IP_RANGE_BLOCKED';
    const hint = one(out, { ...headless, visibleRun: true });
    expect(hint).toContain('einige Stunden');
    expect(hint).not.toContain('Immer sichtbar');
  });

  it('explains a missing Xvnc from the queue error message', () => {
    expect(one('Xvnc konnte nicht gestartet werden')).toContain('Docker-Image');
  });

  it('names the timeout from the log for slow pages', () => {
    expect(one('[FEHLER] TimeoutError: Page did not finish loading within 15.0 seconds.')).toContain('15 Sekunden');
    expect(one('Zeitüberschreitung beim Navigieren zur SSO-Anmeldeseite nach 30.0s')).toContain('Einstellungen → Browser → Zeitfaktor');
  });

  it('says the app already retried a dead browser and debunks the root hint', () => {
    const out = 'Fehler beim Starten des Browsers. Dieser Fehler tritt häufig auf, wenn:\n1. Als Root-Benutzer ausgeführt wird';
    const first = one(out);
    expect(first).toContain('Root');
    expect(first).not.toContain('automatisch wiederholt');
    expect(one('ConnectionRefusedError: Connect call failed', { ...headless, retried: true })).toContain('automatisch wiederholt');
  });

  it('turns publish failures into what to change in the ad', () => {
    expect(one("Kleinanzeigen verlangt unter 'Fahrräder' eine weitere Auswahl. Hänge einen dieser Werte an")).toContain('„Fahrräder“');
    expect(one("Die Kategorie 'Spielzeug' wird von Kleinanzeigen nicht mehr angeboten.")).toContain('Kategorie');
    expect(one('Keine Stadt-Combobox-Option passt zum Ort: Berlin')).toContain('PLZ');
    expect(one('Du kannst nur Versandoptionen für eine Paketgröße angeben!')).toContain('Versand');
    expect(one("Keine Zustand-Auswahl passt zu den Werten ['new']")).toContain('Zustand');
  });

  // The job log is the console output, where every quoted name of the message template is printed in brackets.
  it('reads the console form of the publish failures', () => {
    expect(one('Kleinanzeigen verlangt unter [Fahrräder] eine weitere Auswahl. Hänge einen dieser Werte an')).toContain('„Fahrräder“');
    expect(one('Der Kategoriewert [x] wird unter der Kategorie [Spielzeug] nicht mehr angeboten. Angebotene Werte: a')).toContain('nicht mehr angeboten');
    expect(one('Formular für [Sofa] abgelehnt: Bitte gib eine Beschreibung ein.')).toContain('abgelehnt');
  });

  // A re-publish after an unconfirmed submit creates a duplicate listing.
  it('warns against re-publishing when the ad may already be online', () => {
    const hint = one("Veröffentlichung für 'Rad' konnte nicht bestätigt werden, aber Anzeige ist möglicherweise online");
    expect(hint).toContain('Meine Anzeigen');
    expect(hint).toContain('Neue Anzeigen');
  });

  it('points package and payment walls at the matching setting or decision', () => {
    expect(one('Die manuelle Paketauswahl benötigt ein interaktives Terminal; für die automatische …')).toContain('Kostenloses Basis-Paket automatisch');
    expect(one('# Bestellformular gefunden! Bitte mit der Bezahlung fortfahren.')).toContain('Bezahlung');
  });

  // The job dialog links this hint to the quota card by comparing it with the constant.
  it('gives the payment wall exactly the exported hint text', () => {
    expect(one('# Bestellformular gefunden! Bitte mit der Bezahlung fortfahren.')).toBe(ORDER_FORM_HINT);
  });

  it('reads the viewport width and the image counts from the log', () => {
    expect(one('Der Anzeigebereich des Browsers ist nur 474 Pixel breit; kleinanzeigen.de liefert …')).toContain('474 Pixel');
    expect(one('Nicht alle Bilder wurden innerhalb der Zeitüberschreitung hochgeladen. Erwartet: 8, gefunden: 5 verarbeitete Bilder.')).toContain('5 von 8');
  });

  it('returns each hint once even when its pattern repeats', () => {
    const out = ['Failed to connect to browser', 'Fehler beim Verbinden mit dem Browser.', 'Failed to connect to browser'].join('\n');
    expect(diagnoseJobOutput(out, headless)).toHaveLength(1);
  });

  it('collects several causes in log order of the rules', () => {
    const out = 'Page did not finish loading within 15.0 seconds.\nFailed to connect to browser';
    expect(diagnoseJobOutput(out, headless)).toHaveLength(2);
  });

  // Exit 132 = SIGILL: the bot binary uses CPU instructions (AVX) this processor lacks, so it dies
  // before logging anything. Only the exit code tells, so the hint must not need any output.
  it('explains exit code 132 as an unsupported CPU even without output', () => {
    const hint = one('', { ...headless, exitCode: 132 });
    expect(hint).toContain('AVX');
    expect(hint).toContain('Bot-Update');
    expect(hint).toContain('#1405');
    expect(hint).toContain('Seit dem Bot vom 01.12.2026 behoben');
    expect(hint).not.toContain('Sobald eine korrigierte Version erscheint');
    expect(diagnoseJobOutput('', headless)).toEqual([]);
  });

  // The job dialog lists skipped ads with their own cause; the same sentence once more for the whole
  // run would just repeat it. Run-wide causes (the browser) still show.
  it('leaves ad-level causes to the per-ad list when the run names its ads', () => {
    const out = "Kleinanzeigen verlangt unter '161/227/nintendo' eine weitere Auswahl.\nFailed to connect to browser";
    expect(diagnoseJobOutput(out, headless)).toHaveLength(2);
    const hints = diagnoseJobOutput(out, { ...headless, hasAdIssues: true });
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('Browser ließ sich nicht starten');
  });
});
