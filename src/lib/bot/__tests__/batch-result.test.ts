import { describe, it, expect } from 'vitest';
import { reportedBatchFailures, isBatchIncomplete, confirmedReservationStates, confirmedDeletedIds, unresolvedShippingAdIds, editFormShippingAdIds, perAdOutcomes, PER_AD_COMMANDS } from '../batch-result';
import { isRepeatable } from '../ads-selector';

describe('perAdOutcomes', () => {
  it('counts German per-ad lines on any log level; skips count as neither', () => {
    const out = [
      "[INFO]  -> ERFOLG: Anzeige 'Stuhl' (ID: 789) gelöscht",
      "[FEHLER]  -> FEHLGESCHLAGEN: Anzeige 'Lampe' (ID: 456) konnte nicht gelöscht werden: HTTP 500",
      "[WARNUNG]  -> ÜBERSPRUNGEN: Anzeige 'Fahrrad' (ID: 123) ist nicht in Ihrem Konto gelistet",
      '[FEHLER]  -> FEHLER: Kostenlose Verlängerungsoption für Anzeigen-ID 2 konnte nicht bestätigt werden',
    ].join('\n');
    expect(perAdOutcomes(out)).toEqual({ succeeded: 1, failed: 2 });
  });

  it('counts English lines', () => {
    const out = ['[INFO]  -> SUCCESS: Ad 1 extended', '[ERROR]  -> FAILED: Ad 2 could not be deleted', '[WARNING]  -> SKIPPED: Ad 3'].join('\n');
    expect(perAdOutcomes(out)).toEqual({ succeeded: 1, failed: 1 });
  });

  it('counts sync-status updated/unchanged lines only when asked, ignoring inner arrows', () => {
    const out = [
      '[INFO]  -> AKTUALISIERT: Anzeige [ads/b/ad_b.yaml] (ID: 7): Status active -> paused, Ablaufdatum 2026-12-20 -> 2026-12-25',
      '2026-12-04 10:00:00,123 [INFO]  -> UNVERÄNDERT: Anzeige [ads/c/ad_c.yaml] (ID: 8)',
    ].join('\n');
    expect(perAdOutcomes(out)).toEqual({ succeeded: 0, failed: 0 });
    expect(perAdOutcomes(out, true)).toEqual({ succeeded: 2, failed: 0 });
  });

  it('returns zeros for empty output and the command set is complete', () => {
    expect(perAdOutcomes('')).toEqual({ succeeded: 0, failed: 0 });
    expect([...PER_AD_COMMANDS].sort()).toEqual(['activate', 'delete', 'extend', 'reserve', 'sync-status']);
  });
});

describe('editFormShippingAdIds (#1399)', () => {
  it('reads German and English per-ad lines, ignores other shipping messages', () => {
    const out = [
      '[INFO] Anzeige 11: Versandoptionen aus dem Bearbeitungsformular gelesen: DHL_2, Hermes_Päckchen',
      '[INFO] Ad 12: shipping options read from edit form: DHL_5',
      '[DEBUG] Could not read shipping options from edit form of ad 13: timeout',
      '[WARNUNG] Anzeige 14: Keine vordefinierte Versandoption konnte ermittelt werden.',
    ].join('\n');
    expect([...editFormShippingAdIds(out)].sort()).toEqual([11, 12]);
  });
});

describe('reportedBatchFailures', () => {
  it('reads the German download summary (--lang=de)', () => {
    expect(reportedBatchFailures('10:00 [INFO] FERTIG: 3 Anzeigen von 5 Anzeigen heruntergeladen (2 fehlgeschlagen)')).toBe(2);
  });

  it('reads the English publish summary', () => {
    expect(reportedBatchFailures('[INFO] DONE: (Re-)published 4 ads (1 failed)')).toBe(1);
  });

  it('returns 0 for a clean summary or a "0 failed" download', () => {
    expect(reportedBatchFailures('[INFO] FERTIG: 4 Anzeigen (erneut) veröffentlicht')).toBe(0);
    expect(reportedBatchFailures('[INFO] FERTIG: 5 Anzeigen von 5 Anzeigen heruntergeladen (0 fehlgeschlagen)')).toBe(0);
  });

  it('ignores "fehlgeschlagen" outside a FERTIG/DONE summary line', () => {
    expect(reportedBatchFailures('[ERROR] Upload (3 fehlgeschlagen) retrying')).toBe(0);
  });
});

describe('isBatchIncomplete', () => {
  it('flags truncated output even without a failure count', () => {
    expect(isBatchIncomplete('…\n--- Output truncated (exceeded 5 MB limit) ---\n')).toBe(true);
  });

  it('is false for a complete clean run', () => {
    expect(isBatchIncomplete('[INFO] FERTIG: 2 Anzeigen von 2 Anzeigen heruntergeladen (0 fehlgeschlagen)')).toBe(false);
  });
});

describe('confirmedReservationStates', () => {
  it('reads German and English per-ad confirmations of reserve/activate', () => {
    const states = confirmedReservationStates([
      "[INFO]  -> ERFOLG: Anzeige 'Sofa (reserviert?)' (ID: 11) ist jetzt reserviert",
      "[INFO]  -> ERFOLG: Anzeige 'Tisch' (ID: 12) ist jetzt aktiv",
      "[INFO]  -> SUCCESS: ad 'Lamp' (ID: 13) is now reserved",
    ].join('\n'));
    expect([...states]).toEqual([[11, 'paused'], [12, 'active'], [13, 'paused']]);
  });

  it('ignores failures and skips — only confirmed state changes count', () => {
    const states = confirmedReservationStates([
      "[FEHLER]  -> FEHLER: Die Zustandsänderung für die Anzeige 'X' (ID: 21) konnte nicht bestätigt werden.",
      "[INFO]  -> ÜBERSPRUNGEN: Anzeige 'Y' ist bereits im gewünschten Zustand",
    ].join('\n'));
    expect(states.size).toBe(0);
  });
});

describe('unresolvedShippingAdIds (upstream #1346)', () => {
  it('reads the German and English per-ad fallback warnings', () => {
    const output = [
      '[WARNUNG] Anzeige 3539199959: Keine vordefinierte Versandoption konnte ermittelt werden. Mit sell_directly=false gespeichert; shipping_options vor dem Aktivieren von Direkt kaufen prüfen.',
      '[INFO] Anzeige 42 heruntergeladen',
      '[WARNING] Ad 77: no predefined shipping option could be extracted. Saved with sell_directly=false; review shipping_options before enabling direct purchase.',
    ].join('\n');
    expect(unresolvedShippingAdIds(output)).toEqual([3539199959, 77]);
  });

  it('is empty for a run without the warning', () => {
    expect(unresolvedShippingAdIds('FERTIG: 3 Anzeigen heruntergeladen')).toEqual([]);
  });
});

describe('confirmedDeletedIds', () => {
  it('reads the console form, the log-file form and the English line; failures and skips do not count', () => {
    const output = [
      '2026-12-05 14:00:00,000 [INFO]  -> ERFOLG: Anzeige [Stuhl (alt)] (ID: 1) gelöscht',
      "[INFO]  -> ERFOLG: Anzeige 'Lampe' (ID: 2) gelöscht",
      "[INFO]  -> SUCCESS: deleted ad 'Desk' (ID: 3)",
      '[FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Tisch] (ID: 4) konnte nicht gelöscht werden: HTTP 500',
      '[WARNUNG]  -> ÜBERSPRUNGEN: Anzeige [Bett] (ID: 5) ist nicht in Ihrem Konto gelistet',
    ].join('\n');
    expect(confirmedDeletedIds(output)).toEqual([1, 2, 3]);
  });
});

describe('isRepeatable', () => {
  it('repeats every job except the mass delete, which repeats only after a login-wall stop', () => {
    expect(isRepeatable({ command: 'delete --ads=1,2', status: 'failed' })).toBe(true);
    expect(isRepeatable({ command: 'delete --ads=online-all --verbose', status: 'completed_with_errors' })).toBe(false);
    expect(isRepeatable({ command: 'delete --ads=online-all', status: 'login_required' })).toBe(true);
  });

  it('never repeats a note the publish queue wrote about skipped ads', () => {
    expect(isRepeatable({ command: 'publish --ads=all', status: 'skipped', scheduled_by: 'publish-queue' })).toBe(false);
    expect(isRepeatable({ command: 'publish --ads=all', status: 'failed', scheduled_by: 'publish-new' })).toBe(true);
  });
});
