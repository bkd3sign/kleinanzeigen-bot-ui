import type { BrowserMode } from '@/lib/bot/browser-mode';

/**
 * Turns known bot failure messages (as logged under --lang=de, English where the bot does not
 * translate) into the likely cause and what to do in this app. Shown as "Mögliche Ursache" in the
 * job dialog for runs that did not complete; healthy runs get no hints.
 */
export interface DiagnosticContext {
  browserMode: BrowserMode;
  /** The run used a visible browser (desktop window or VNC display), by mode or forced. */
  visibleRun: boolean;
  /** The queue already re-ran this job after a browser start failure. */
  retried: boolean;
  /** Exit code as a shell reports it (see normalizeExitCode): 132 = killed by SIGILL. */
  exitCode: number;
  /** The run already lists its skipped ads with their causes (ad-issues): skip the ad-level rules. */
  hasAdIssues?: boolean;
}

/** SIGILL: bot builds before 2026-12-01 need AVX, which older Celeron/Pentium/Atom CPUs lack. */
const UNSUPPORTED_CPU_EXIT = 132;
const UNSUPPORTED_CPU_HINT = 'Der Bot ist sofort beim Start abgestürzt (Exit-Code 132: Prozessor-Befehl nicht unterstützt). '
  + 'Diese Bot-Version braucht AVX, das ältere Prozessoren wie Intel Celeron, Pentium oder Atom nicht haben '
  + '(kleinanzeigen-bot #1405). Seit dem Bot vom 01.12.2026 behoben: unter Admin → Bot-Update aktualisieren.';

interface Rule {
  test: RegExp;
  hint: (m: RegExpExecArray, ctx: DiagnosticContext) => string | null;
  /** Explains one ad's failure; shown per ad (ad-issues) when the run names the ad. */
  adLevel?: boolean;
}

const SLOWER_HOST = 'Auf langsamen Rechnern hilft ein größerer Zeitfaktor unter Einstellungen → Browser → Zeitfaktor (z. B. 2× oder 3×).';

/** Kleinanzeigen asked for payment; the job dialog links this hint to the quota card on the dashboard (by identity). */
export const ORDER_FORM_HINT = 'Kleinanzeigen verlangt für diese Anzeige eine Bezahlung, meist weil das Kontingent kostenloser Anzeigen '
  + 'erschöpft ist. Der Bot bezahlt nie: die Anzeige später einstellen, wenn wieder Plätze frei sind, oder selbst bei Kleinanzeigen einstellen und bezahlen.';

/** The bot's banner when Kleinanzeigen shows its order form (German and English log). */
export const PAYMENT_FORM_LINE = /Bestellformular gefunden|Payment form detected/;

/** Job log line of a run the runner ended at the order form (the bot would wait on stdin for a payment it never makes). */
export const PAYMENT_STOP_LINE = '[Kontingent] Kleinanzeigen verlangt eine Bezahlung – Lauf beendet, der Bot bezahlt nie.';

/** Kleinanzeigen turned the invisible browser away (headless detection); a visible run usually passes. */
export const HEADLESS_REJECTION = /IP_RANGE_BLOCKED|Captcha (?:vorhanden|erkannt)/;

const RULES: Rule[] = [
  {
    test: /IP_RANGE_BLOCKED/,
    hint: (_m, ctx) => ctx.browserMode === 'visible' || ctx.visibleRun
      ? 'Kleinanzeigen hat den Login abgelehnt („IP-Bereich vorübergehend gesperrt“), obwohl ein sichtbarer Browser lief. '
        + 'Dann ist die IP wirklich kurz gesperrt (VPN, Rechenzentrum, viele Versuche): einige Stunden warten, ohne weitere Logins.'
      : 'Kleinanzeigen hat den Login abgelehnt („IP-Bereich vorübergehend gesperrt“). Meist wird dabei der unsichtbare Browser '
        + 'erkannt, nicht die IP: unter Einstellungen → Browser den Modus „Immer sichtbar (VNC)“ wählen und den Job wiederholen.',
  },
  {
    test: /Captcha (?:vorhanden|erkannt)/,
    hint: () => 'Kleinanzeigen hat eine Sicherheitsabfrage (Captcha) gezeigt. Über „Chrome öffnen“ lösen und den Job wiederholen.',
  },
  {
    test: /Geräteverifizierung/,
    hint: () => 'Kleinanzeigen verlangt eine Bestätigung dieses Geräts, meist per E-Mail. Die Bestätigung öffnen bzw. über '
      + '„Chrome öffnen“ abschließen, dann den Job wiederholen.',
  },
  {
    test: /Page did not finish loading within ([\d.]+) seconds|Zeitüberschreitung beim Navigieren zur SSO-Anmeldeseite|Seitenaktion hat auf Seite \S+ eine Zeitüberschreitung/,
    hint: (m) => `${m[1] ? `Eine Seite wurde nicht innerhalb von ${Number(m[1])} Sekunden fertig geladen.` : 'Kleinanzeigen hat zu langsam geantwortet.'} ${SLOWER_HOST}`,
  },
  {
    test: /Anzeigebereich des Browsers ist nur (\d+) Pixel breit/,
    hint: (m) => `Das Browserfenster war nur ${m[1]} Pixel breit; unter 768 Pixeln liefert Kleinanzeigen die Mobil-Ansicht, `
      + 'in der der Bot nicht klicken kann. Das Chrome-Fenster während eines Laufs nicht verkleinern.',
  },
  {
    test: /Failed to connect to browser|ConnectionRefusedError|Fehler beim (?:Starten des|Verbinden mit dem) Browser|profile is already in use|Already running/,
    hint: (_m, ctx) => [
      'Der Browser ließ sich nicht starten.',
      ctx.retried ? 'Die App hat den Job bereits automatisch wiederholt.' : '',
      'Meist hält ein anderer Chrome das Browser-Profil, etwa das Fenster „Chrome öffnen“ oder das Nachrichten-Postfach: '
        + 'dieses schließen und den Job wiederholen. Der Hinweis des Bots auf Root-Rechte trifft hier praktisch nie zu.',
    ].filter(Boolean).join(' '),
  },
  {
    test: /Kein kompatibler Browser gefunden|Browser-Binärdatei (?:nicht gefunden|ist nicht ausführbar)/,
    hint: () => 'Chromium wurde nicht gefunden. Linux-Installation: „sudo bash install.sh --update“ ausführen; Docker: das Image neu ziehen.',
  },
  {
    test: /Benutzerdatenverzeichnis-Berechtigungsproblem/,
    hint: () => 'Der Bot darf das Browser-Profil (.temp/browser-profile) nicht beschreiben. Der Ordner muss dem Benutzer der App gehören (Docker: UID 1000).',
  },
  {
    test: /Xvnc[^\n]*(?:ENOENT|konnte nicht gestartet)/i,
    hint: () => 'Das sichtbare Chrome-Fenster (VNC) gibt es nur im Docker-Image und mit dem Linux-Installer. Auf diesem Rechner den Browser-Modus „Auto“ nutzen.',
  },
  {
    test: /verlangt unter ['[]([^'\]]+)['\]] eine weitere Auswahl/,
    adLevel: true,
    hint: (m) => `Kleinanzeigen verlangt unter „${m[1]}“ eine genauere Kategorie. Die Anzeige bearbeiten und die Kategorie bis zur letzten Ebene wählen.`,
  },
  {
    test: /wird von Kleinanzeigen nicht mehr angeboten|wird unter (?:der Kategorie )?['[][^'\]]+['\]] nicht mehr angeboten/,
    adLevel: true,
    hint: () => 'Die gewählte Kategorie oder ein Kategorie-Wert wird bei Kleinanzeigen nicht mehr angeboten. Die Anzeige bearbeiten '
      + 'und eine aktuelle Kategorie wählen; die angebotenen Werte stehen im Log.',
  },
  {
    test: /Stadt-Combobox-Option|Stadtauswahl ist nicht auf den Ort konvergiert|Aus der PLZ abgeleitete Stadt/,
    adLevel: true,
    hint: () => 'PLZ und Ort passen für Kleinanzeigen nicht zusammen. In der Anzeige unter „Ort“ die PLZ prüfen und den Ort so schreiben wie bei Kleinanzeigen.',
  },
  {
    test: /Nicht alle Bilder wurden innerhalb der Zeitüberschreitung hochgeladen\. Erwartet: (\d+), gefunden: (\d+)/,
    adLevel: true,
    hint: (m) => `Nur ${m[2]} von ${m[1]} Bildern wurden rechtzeitig hochgeladen. Weniger oder kleinere Bilder verwenden. ${SLOWER_HOST}`,
  },
  {
    test: /Validierung des Anzeigenformulars fehlgeschlagen|Formular für ['[][^'\]]+['\]] abgelehnt/,
    adLevel: true,
    hint: () => 'Kleinanzeigen hat die Anzeige abgelehnt; der Grund steht im Log direkt hinter der Meldung. Die Anzeige entsprechend bearbeiten, dann erneut veröffentlichen.',
  },
  {
    test: /Paketauswahl benötigt ein interaktives Terminal/,
    hint: () => 'Diese Kategorie verlangt eine Paketauswahl. Unter Einstellungen → Veröffentlichung die Paketauswahl '
      + '„Kostenloses Basis-Paket automatisch“ wählen oder sichtbar veröffentlichen und das Paket selbst wählen.',
  },
  {
    test: PAYMENT_FORM_LINE,
    hint: () => ORDER_FORM_HINT,
  },
  {
    test: /Job automatisch abgebrochen: kein Output seit \d+ Minuten \(zuletzt: „(?:ERFOLG: Anzeige mit ID \d+ veröffentlicht|SUCCESS: ad published with ID \d+)“\)/,
    hint: () => 'Der Bot hat die Veröffentlichung gemeldet und danach keine Ausgabe mehr geliefert. '
      + 'Vor einem erneuten Veröffentlichen in der Anzeigenliste prüfen, ob die Anzeige online ist, sonst entsteht ein Duplikat.',
  },
  {
    test: /möglicherweise bereits vor dem Fehler veröffentlicht|Anzeige ist möglicherweise online|Änderungen könnten online sein/,
    hint: () => 'Die Anzeige ist eventuell trotzdem online. Erst bei Kleinanzeigen unter „Meine Anzeigen“ nachsehen und nicht sofort erneut '
      + 'veröffentlichen, sonst entsteht ein Duplikat. Danach gleicht Live Backup → „Neue Anzeigen“ den Stand ab.',
  },
  {
    test: /sell_directly erfordert|Direktkauf \(sell_directly\) erfordert|Individual shipping \(shipping_costs\) is no longer supported|Versandoptionen für eine Paketgröße/,
    adLevel: true,
    hint: () => 'Die Versand-Angaben der Anzeige passen nicht: Direktkauf braucht feste Versandoptionen statt nur Versandkosten, und alle '
      + 'Optionen müssen zur selben Paketgröße gehören. Die Anzeige unter „Anzeigendetails“ anpassen.',
  },
  {
    test: /Keine Zustand-Auswahl passt/,
    adLevel: true,
    hint: () => 'Der Zustand passt nicht zur Kategorie. Die Anzeige unter „Anzeigendetails“ öffnen und den Zustand neu wählen.',
  },
  {
    test: /Sicherungsverzeichnis \S+ existiert bereits/,
    hint: () => 'Ein abgebrochener Download hat einen Sicherungsordner hinterlassen. Den im Log genannten Ordner prüfen und entfernen, dann erneut herunterladen.',
  },
  {
    test: /Es gibt keine Anzeige unter der angegebenen ID/,
    hint: () => 'Unter dieser ID gibt es bei Kleinanzeigen keine Anzeige mehr, wahrscheinlich wurde sie gelöscht oder ist abgelaufen.',
  },
];

/** Hints that follow from the exit code alone (shared with the bot update, which has no bot output). */
export function exitCodeHints(exitCode: number): string[] {
  return exitCode === UNSUPPORTED_CPU_EXIT ? [UNSUPPORTED_CPU_HINT] : [];
}

/** Hints for the job output, one per matching rule, in rule order. */
export function diagnoseJobOutput(output: string, ctx: DiagnosticContext): string[] {
  const hints = exitCodeHints(ctx.exitCode);
  for (const rule of RULES) {
    if (rule.adLevel && ctx.hasAdIssues) continue;
    const match = rule.test.exec(output);
    const hint = match && rule.hint(match, ctx);
    if (hint) hints.push(hint);
  }
  return hints;
}
