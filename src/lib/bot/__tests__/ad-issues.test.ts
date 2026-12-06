import { describe, it, expect } from 'vitest';
import { adIssuesWanted, extractAdIssues, type AdIssueOptions } from '../ad-issues';
import type { Catalog } from '@/types/catalog';

const catalog = {
  categories: {
    '161/227/nintendo': { category_name: 'Elektronik > Videospiele > Nintendo Spiele', attributes: [], shared: [] },
    '161/173': { category_name: 'Elektronik > Handy & Telefon', attributes: [], shared: [] },
    '161/173/apple': { category_name: 'Elektronik > Handy & Telefon > Apple', attributes: [], shared: [] },
    '195/203': {
      category_name: 'Immobilien > Mietwohnungen',
      attributes: [{ attribute_key: 'wohnung_mieten.qm_d', text: 'Wohnfläche', attribute_type: 'DECIMAL', unit: 'm²', required: true }],
      shared: [],
    },
  },
  shared_attributes: {},
} as unknown as Catalog;

const WS = '/workspace/users/owner';
const categories: Record<string, string> = {
  [`${WS}/ads/ad_watch/ad_watch.yaml`]: '161/173/apple',
  [`${WS}/ads/ad_pad/ad_pad.yaml`]: '161/227/nintendo',
  [`${WS}/ads/ad_flat/ad_flat.yaml`]: '195/203',
};
const opts: AdIssueOptions = { workspace: WS, catalog, readCategory: (f) => categories[f] };
const processing = (n: number, title: string, file: string) =>
  `2026-11-23 08:51:00,000 [INFO] Verarbeite ${n}/13: '${title}' von [${file}]...`;

// Log lines as a recent bot build writes them.
const RUN = [
  processing(1, 'Nintendo Switch Pro Controller', `${WS}/ads/ad_pad/ad_pad.yaml`),
  "2026-11-23 08:51:03,000 [ERROR] Kategorieauflösung fehlgeschlagen für 'Nintendo Switch Pro Controller': Kleinanzeigen verlangt unter '161/227/nintendo' eine weitere Auswahl. Hänge einen dieser Werte an den Kategoriepfad an: nintendo_switch_2, nintendo_switch_1, wii_u. Anzeige wird übersprungen (Konfigurationsfehler, kein erneuter Versuch).",
  processing(2, "Apple Watch Ultra 2, 49mm, 'OVP'", `${WS}/ads/ad_watch/ad_watch.yaml`),
  "2026-11-23 08:50:21,000 [WARNING] Versuch 1/3 fehlgeschlagen für 'Apple Watch Ultra 2, 49mm, 'OVP'': Fehler beim Setzen des Attributs 'device_equipment_s'. Erneuter Versuch...",
  "2026-11-23 08:50:21,000 [ERROR] Alle 3 Versuche fehlgeschlagen für 'Apple Watch Ultra 2, 49mm, 'OVP'': Fehler beim Setzen des Attributs 'device_equipment_s'. Überspringe Anzeige.",
  processing(3, 'Gartenstuhl', `${WS}/ads/ad_chair/ad_chair.yaml`),
  '2026-11-23 08:52:00,000 [INFO] Veröffentliche Anzeige ...',
  '2026-11-23 08:53:00,000 [INFO] FERTIG: 1 Anzeige (erneut) veröffentlicht (2 fehlgeschlagen)',
].join('\n');

describe('extractAdIssues', () => {
  it('returns one issue per skipped ad with its own cause and file', () => {
    const issues = extractAdIssues(RUN, opts);
    expect(issues).toHaveLength(2);
    expect(issues[0]).toEqual({
      title: 'Nintendo Switch Pro Controller',
      file: 'ads/ad_pad/ad_pad.yaml',
      area: 'category',
      cause: 'Kategorie braucht eine weitere Ebene unter „Nintendo Spiele“',
      fix: { kind: 'category-level', category: '161/227/nintendo', offered: ['nintendo_switch_2', 'nintendo_switch_1', 'wii_u'] },
    });
    // Quotes inside the title, retries before the final line: still one issue for the right file.
    expect(issues[1]).toEqual({
      title: "Apple Watch Ultra 2, 49mm, 'OVP'",
      file: 'ads/ad_watch/ad_watch.yaml',
      area: 'attribute',
      cause: 'Merkmal „Ausstattung“ ließ sich unter „Handy & Telefon“ nicht setzen',
      fix: { kind: 'attribute', attribute: 'device_equipment' },
    });
  });

  it('names a category without Versand as the cause and offers to switch the shipping off', () => {
    const out = [
      processing(1, 'Gartenarbeit', `${WS}/ads/ad_garden/ad_garden.yaml`),
      "2026-12-04 08:00:00,000 [FEHLER] Formular für [Gartenarbeit] abgelehnt: Die Kategorie '210/280' bietet keinen Versand an. Wähle eine Kategorie mit Versand oder setze shipping_type: PICKUP.. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
    ].join('\n');
    expect(extractAdIssues(out, opts)).toEqual([
      { title: 'Gartenarbeit', file: 'ads/ad_garden/ad_garden.yaml', area: 'shipping', cause: 'Kategorie hat bei Kleinanzeigen keinen Versand', fix: { kind: 'shipping-off' } },
    ]);
  });

  it('keeps the area and fix of a known rejection when a draft fails, and the draft cause otherwise', () => {
    const out = [
      processing(1, 'Gartenarbeit', `${WS}/ads/ad_garden/ad_garden.yaml`),
      "2026-12-04 08:00:00,000 [FEHLER] Entwurf für 'Gartenarbeit' konnte nicht gespeichert werden: Die Kategorie '210/280' bietet keinen Versand an. Wähle eine Kategorie mit Versand oder setze shipping_type: PICKUP.",
      processing(2, 'Lampe', `${WS}/ads/ad_lamp/ad_lamp.yaml`),
      "2026-12-04 08:00:01,000 [FEHLER] Entwurf für 'Lampe' konnte nicht gespeichert werden: Unerwartete Antwort",
    ].join('\n');
    expect(extractAdIssues(out, opts)).toEqual([
      { title: 'Gartenarbeit', file: 'ads/ad_garden/ad_garden.yaml', area: 'shipping', cause: 'Kategorie hat bei Kleinanzeigen keinen Versand', fix: { kind: 'shipping-off' }, draft: 'failed' },
      { title: 'Lampe', file: 'ads/ad_lamp/ad_lamp.yaml', area: 'action', cause: 'Entwurf konnte nicht gespeichert werden: Unerwartete Antwort', draft: 'failed' },
    ]);
  });

  it('keeps the generic cause for other shipping messages', () => {
    const out = [processing(1, 'X', '/etc/x.yaml'), "[ERROR] Alle 3 Versuche fehlgeschlagen für 'X': Ungültige Paketgröße. Überspringe Anzeige."].join('\n');
    expect(extractAdIssues(out, opts)[0]).toMatchObject({ area: 'shipping', cause: 'Versand-Angaben passen nicht' });
  });

  it('stays empty for a clean run and for retries that later succeeded', () => {
    const ok = [processing(1, 'A', `${WS}/ads/a/a.yaml`), "[WARNING] Versuch 1/3 fehlgeschlagen für 'A': TimeoutError. Erneuter Versuch...", '[INFO] FERTIG: 1 Anzeige (erneut) veröffentlicht'].join('\n');
    expect(extractAdIssues(ok, opts)).toEqual([]);
  });

  it('links no file outside the workspace', () => {
    const out = [processing(1, 'X', '/etc/x.yaml'), "[ERROR] Alle 3 Versuche fehlgeschlagen für 'X': Fehler beim Setzen des Preistyps 'FIXED'. Überspringe Anzeige."].join('\n');
    expect(extractAdIssues(out, opts)).toEqual([{ title: 'X', area: 'price', cause: 'Preisart wird in dieser Kategorie nicht angeboten' }]);
  });

  it('names the bot as the cause when it misses the new category dialog', () => {
    const out = [processing(1, 'Kabel', `${WS}/ads/k/k.yaml`), "[ERROR] Alle 3 Versuche fehlgeschlagen für 'Kabel': No HTML element found with ID 'cat_161' within 11.25 seconds.. Überspringe Anzeige."].join('\n');
    expect(extractAdIssues(out, opts)[0]).toMatchObject({ area: 'bot', file: 'ads/k/k.yaml' });
  });

  it('groups the same cause under the same sentence and keeps the reason of a rejected form', () => {
    const out = [
      processing(1, 'A', `${WS}/ads/a/a.yaml`),
      "[ERROR] Formular für 'A' abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Bitte gib eine Beschreibung ein. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
      processing(2, 'B', `${WS}/ads/b/b.yaml`),
      "[ERROR] Alle 3 Versuche fehlgeschlagen für 'B': Nicht alle Bilder wurden innerhalb der Zeitüberschreitung hochgeladen. Erwartet: 6, gefunden: 4 verarbeitete Bilder. Überspringe Anzeige.",
      processing(3, 'C', `${WS}/ads/c/c.yaml`),
      "[ERROR] Versuch 1/3 für 'C' hat die Submit-Grenze erreicht, ist aber fehlgeschlagen: TimeoutError. Kein erneuter Versuch, um doppelte Anzeigen zu vermeiden.",
    ].join('\n');
    expect(extractAdIssues(out, opts).map((i) => [i.title, i.area, i.cause])).toEqual([
      ['A', 'rejected', 'Kleinanzeigen hat die Anzeige abgelehnt: Bitte gib eine Beschreibung ein'],
      ['B', 'images', 'Nicht alle Bilder wurden rechtzeitig hochgeladen'],
      ['C', 'submitted', expect.stringContaining('Eventuell trotzdem online')],
    ]);
  });

  it('rejection is shown at its field: a rejected form that names a field of the category points at it', () => {
    const out = [
      processing(1, 'Wohnung', `${WS}/ads/ad_flat/ad_flat.yaml`),
      "[ERROR] Formular für 'Wohnung' abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Wohnfläche: Bitte gib eine Zahl ein. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
      processing(2, 'A', `${WS}/ads/ad_watch/ad_watch.yaml`),
      "[ERROR] Formular für 'A' abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Wohnfläche: Bitte gib eine Zahl ein. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
    ].join('\n');
    const [flat, other] = extractAdIssues(out, opts);
    expect(flat).toMatchObject({
      area: 'rejected',
      cause: 'Kleinanzeigen hat die Anzeige abgelehnt: Wohnfläche: Bitte gib eine Zahl ein',
      fix: { kind: 'attribute', attribute: 'qm', fields: [{ attribute: 'qm', message: 'Bitte gib eine Zahl ein' }] },
    });
    // The label is no field of that ad's category: the rejection stays a plain notice.
    expect(other.fix).toBeUndefined();
  });

  it('every rejected field of a "; "-joined list is mapped, each with its own message', () => {
    const out = [
      processing(1, 'Wohnung', `${WS}/ads/ad_flat/ad_flat.yaml`),
      "[ERROR] Formular für 'Wohnung' abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Wohnfläche: Bitte gib einen Wert ein.; Unbekannt: kaputt. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
    ].join('\n');
    expect(extractAdIssues(out, opts)[0].fix).toEqual({
      kind: 'attribute',
      attribute: 'qm',
      fields: [{ attribute: 'qm', message: 'Bitte gib einen Wert ein.' }],
    });
  });

  it('shows the cause without the field key the bot appends to the label', () => {
    const out = [
      processing(1, 'Rad', `${WS}/ads/ad_watch/ad_watch.yaml`),
      "[ERROR] Formular für 'Rad' abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Typ [fahrraeder.type]: Bitte gib einen Wert ein.. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.",
    ].join('\n');
    expect(extractAdIssues(out, opts)[0].cause).toBe('Kleinanzeigen hat die Anzeige abgelehnt: Typ: Bitte gib einen Wert ein.');
  });

  it('classifies the newer submit-limit and image-marker lines', () => {
    const out = [
      processing(1, 'C', `${WS}/ads/c/c.yaml`),
      "[ERROR] Versuch 1/3 für 'C' hat die Submit-Grenze erreicht, ist aber fehlgeschlagen: TimeoutError. Kein erneuter Versuch, um doppelte Anzeigen zu vermeiden. Die ID-Wiederherstellung aus dem Anzeigenbestand ist für den restlichen Stapel deaktiviert.",
      processing(2, 'D', `${WS}/ads/d/d.yaml`),
      "[ERROR] Alle 3 Versuche fehlgeschlagen für 'D': Nicht alle Bilder wurden innerhalb der Zeitüberschreitung hochgeladen. Erwartet: 6, gefunden: 4 verarbeitete Bilder. Das Formular zeigt derzeit 4 belegte Bildmarker. Überspringe Anzeige.",
    ].join('\n');
    expect(extractAdIssues(out, opts).map((i) => [i.title, i.area])).toEqual([['C', 'submitted'], ['D', 'images']]);
  });

  describe('console output (every quoted name appears in brackets)', () => {
    const ts = '2026-12-04 10:00:00,000';
    const proc = (n: number, title: string, file: string, word = 'von') => `${ts} [INFO] Verarbeite ${n}/3: [${title}] ${word} [${file}]...`;

    it('reads a real publish failure with bracketed title and file', () => {
      const out = [
        proc(1, 'Elegant Marble Washbasin for Bathroom', 'ads/ad_x/ad_x.yaml'),
        `${ts} [FEHLER] Alle 3 Versuche fehlgeschlagen für [Elegant Marble Washbasin for Bathroom]: No HTML element found with ID [cat_161] within 11.25 seconds.. Überspringe Anzeige.`,
      ].join('\n');
      expect(extractAdIssues(out, opts)).toEqual([
        { title: 'Elegant Marble Washbasin for Bathroom', file: 'ads/ad_x/ad_x.yaml', area: 'bot', cause: expect.stringContaining('Bot-Update') },
      ]);
    });

    it('matches every final-failure line in the bracket form', () => {
      const out = [
        proc(1, 'A', 'ads/a/a.yaml'),
        `${ts} [FEHLER] Alle 3 Versuche für [A] sind fehlgeschlagen: Fehler beim Setzen des Preistyps [FIXED]. Anzeige wird übersprungen.`,
        proc(2, 'B', 'ads/b/b.yaml'),
        `${ts} [FEHLER] Kategorieauflösung fehlgeschlagen für [B]: Die Kategorie [161/9] wird von Kleinanzeigen nicht mehr angeboten. Anzeige wird übersprungen (Konfigurationsfehler).`,
        proc(3, 'C', 'ads/c/c.yaml'),
        `${ts} [FEHLER] Formular für [C] abgelehnt: Validierung des Anzeigenformulars fehlgeschlagen: Bitte gib eine Beschreibung ein. Vor einem erneuten Versuch die Anzeigenkonfiguration korrigieren.`,
        proc(4, 'D', 'ads/d/d.yaml'),
        `${ts} [FEHLER] Manuelle Paketauswahl für [D] erforderlich: Paket. In einem interaktiven Lauf wählen.`,
        proc(5, 'E', 'ads/e/e.yaml'),
        `${ts} [FEHLER] Versuch 1/3 für [E] hat die Submit-Grenze erreicht, ist aber fehlgeschlagen: TimeoutError. Kein erneuter Versuch, um doppelte Anzeigen zu vermeiden.`,
        proc(6, 'F', 'ads/f/f.yaml'),
        `${ts} [FEHLER] Versuch 1/3 für [F] hat die Sendegrenze erreicht, ist aber fehlgeschlagen: TimeoutError. Kein weiterer Versuch.`,
      ].join('\n');
      expect(extractAdIssues(out, opts).map((i) => [i.title, i.area, i.file])).toEqual([
        ['A', 'price', 'ads/a/a.yaml'],
        ['B', 'category', 'ads/b/b.yaml'],
        ['C', 'rejected', 'ads/c/c.yaml'],
        ['D', 'package', 'ads/d/d.yaml'],
        ['E', 'submitted', 'ads/e/e.yaml'],
        ['F', 'submitted', 'ads/f/f.yaml'],
      ]);
    });

    it('classifies messages whose inner names are bracketed', () => {
      const out = [
        proc(1, 'W', `ads/ad_watch/ad_watch.yaml`),
        `${ts} [FEHLER] Alle 3 Versuche fehlgeschlagen für [W]: Fehler beim Setzen des Attributs [device_equipment_s]. Überspringe Anzeige.`,
        proc(2, 'P', `ads/ad_pad/ad_pad.yaml`),
        `${ts} [FEHLER] Kategorieauflösung fehlgeschlagen für [P]: Kleinanzeigen verlangt unter [161/227/nintendo] eine weitere Auswahl. Hänge einen dieser Werte an den Kategoriepfad an: wii_u. Anzeige wird übersprungen (Konfigurationsfehler).`,
      ].join('\n');
      const [w, p] = extractAdIssues(out, opts);
      expect(w).toMatchObject({ area: 'attribute', fix: { kind: 'attribute', attribute: 'device_equipment' } });
      expect(p).toMatchObject({ area: 'category', fix: { kind: 'category-level', category: '161/227/nintendo', offered: ['wii_u'] } });
    });
  });

  describe('per-ad lines of delete, extend, reserve, activate and sync-status', () => {
    const ts = '2026-12-04 10:00:00,000';
    const byId: Record<number, { file: string; title: string }> = {
      2: { file: 'ads/ad_sofa/ad_sofa.yaml', title: 'Sofa' },
      123: { file: 'ads/ad_bike/ad_bike.yaml', title: 'Fahrrad' },
    };
    const withIds: AdIssueOptions = { ...opts, resolveId: (id) => byId[id] };

    it('lists an ad that is not in the account as skipped with its file', () => {
      const out = [
        `${ts} [INFO] Verarbeite 1/3: [Fahrrad] von [ads/ad_bike/ad_bike.yaml]...`,
        `${ts} [WARNUNG]  -> ÜBERSPRUNGEN: Anzeige [Fahrrad] (ID: 123) ist nicht in Ihrem Konto gelistet`,
      ].join('\n');
      const expected = { title: 'Fahrrad', file: 'ads/ad_bike/ad_bike.yaml', id: 123, area: 'account', cause: 'Steht nicht in deinem Kleinanzeigen-Konto – übersprungen, Datei unverändert' };
      expect(extractAdIssues(out, withIds)).toEqual([expected]);
      expect(extractAdIssues(out.replace(/\[Fahrrad\]/g, "'Fahrrad'"), withIds)).toEqual([expected]);
    });

    it('lists a rejected delete as an action failure', () => {
      const line = `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Lampe] (ID: 456) konnte nicht gelöscht werden: HTTP 500`;
      expect(extractAdIssues(line, withIds)).toEqual([{ title: 'Lampe', id: 456, area: 'action', cause: 'Löschen von Kleinanzeigen abgelehnt' }]);
      expect(extractAdIssues(line.replace('[Lampe]', "'Lampe'"), withIds)).toHaveLength(1);
    });

    it('resolves title and file of an extend failure by id', () => {
      const line = `${ts} [FEHLER]  -> FEHLER: Kostenlose Verlängerungsoption für Anzeigen-ID 2 konnte nicht bestätigt werden`;
      expect(extractAdIssues(line, withIds)).toEqual([{
        title: 'Sofa', file: 'ads/ad_sofa/ad_sofa.yaml', id: 2, area: 'action',
        cause: 'Kostenlose Verlängerung nicht bestätigt – bei Kleinanzeigen prüfen und erneut verlängern',
      }]);
    });

    it('lists an unconfirmed state change of a reservation', () => {
      const line = `${ts} [FEHLER]  -> FEHLER: Die Zustandsänderung für die Anzeige [X] (ID: 21) konnte nicht bestätigt werden.`;
      expect(extractAdIssues(line, withIds)).toEqual([expect.objectContaining({ title: 'X', area: 'action' })]);
      expect(extractAdIssues(line.replace('[X]', "'X'"), withIds)).toHaveLength(1);
    });

    it('names the file of a sync-status save failure from its brackets', () => {
      const line = `${ts} [FEHLER]  -> FEHLER: Anzeige [ads/a/ad_a.yaml] konnte nicht gespeichert werden: Permission denied`;
      expect(extractAdIssues(line, withIds)).toEqual([expect.objectContaining({ file: 'ads/a/ad_a.yaml', area: 'action' })]);
    });

    it('reads the English variants and ignores success lines and markers inside titles', () => {
      const out = [
        `${ts} [INFO]  -> SUCCESS: ad [Chair] (ID: 7) deleted`,
        `${ts} [WARNING]  -> SKIPPED: ad [Bike] (ID: 123) is not listed in your account`,
        `${ts} [FAILED]  -> FAILED: could not delete ad [Lamp] (ID: 456): HTTP 500`,
        `${ts} [FAILED]  -> FAILED: Could not confirm state change for ad [Desk] (ID: 21)`,
        `${ts} [FAILED]  -> FAILED: could not save ad [ads/a/ad_a.yaml]: denied`,
        `${ts} [INFO] Verarbeite 1/1: [Foo -> FEHLER: Anzeige [Y] (ID: 9) konnte nicht gelöscht werden] aus [ads/y/y.yaml]...`,
      ].join('\n');
      expect(extractAdIssues(out, withIds).map((i) => [i.title, i.area])).toEqual([
        ['Bike', 'account'], ['Lamp', 'action'], ['Desk', 'action'], ['ad_a', 'action'],
      ]);
    });

    it('reads the English free-extension failure by id', () => {
      const line = `${ts} [FAILED]  -> FAILED: Could not confirm the free extension option for ad ID 2`;
      expect(extractAdIssues(line, withIds)[0]).toMatchObject({ title: 'Sofa', file: 'ads/ad_sofa/ad_sofa.yaml', area: 'action' });
    });

    it.each([
      ['Der [Verlängern]-Button für Anzeigen-ID 2 nicht gefunden', 'Sofa'],
      ['Meldung der vorherigen Verlängerung ist für Anzeigen-ID 2 nicht verschwunden', 'Sofa'],
      ['Für Anzeigen-ID 2 erschien weder der Auswahldialog noch eine Erfolgsmeldung', 'Sofa'],
      ['Zeitüberschreitung beim Verlängern der Anzeige [Sofa]: no element', 'Sofa'],
      ['Verlängerung der Anzeige [Sofa] konnte nicht gespeichert werden: HTTP 400', 'Sofa'],
      ['Zeitüberschreitung beim Umstellen der Anzeige [Sofa]: no element', 'Sofa'],
      ['[Reservieren]-Button für Anzeigen-ID 2 nicht gefunden', 'Sofa'],
      ['Anzeige [Sofa] konnte nicht erneut gelesen werden: timeout', 'Sofa'],
    ])('lists any other failure line with the generic cause: %s', (message, title) => {
      const issues = extractAdIssues(`${ts} [FEHLER]  -> FEHLER: ${message}`, { ...withIds, resolveId: (id) => (id === 2 ? byId[2] : undefined) });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ title, area: 'action', cause: 'Aktion bei Kleinanzeigen fehlgeschlagen – Details in der Ausgabe' });
    });

    it('keeps two ads with the same title apart and prefers the file of the processing line over the id lookup', () => {
      const out = [
        `${ts} [INFO] Verarbeite 1/2: [Stuhl] von [ads/ad_s1/ad_s1.yaml]...`,
        `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Stuhl] (ID: 11) konnte nicht gelöscht werden: HTTP 500`,
        `${ts} [INFO] Verarbeite 2/2: [Stuhl] von [ads/ad_s2/ad_s2.yaml]...`,
        `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Stuhl] (ID: 12) konnte nicht gelöscht werden: HTTP 500`,
      ].join('\n');
      const issues = extractAdIssues(out, { ...withIds, resolveId: () => ({ file: 'downloaded-ads/x/x.yaml', title: 'wrong' }) });
      expect(issues.map((i) => i.file)).toEqual(['ads/ad_s1/ad_s1.yaml', 'ads/ad_s2/ad_s2.yaml']);
    });

    it('keeps two ads with the same title apart when only their ids are known', () => {
      const out = [
        `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Stuhl] (ID: 11) konnte nicht gelöscht werden: HTTP 500`,
        `${ts} [FEHLER]  -> FEHLGESCHLAGEN: Anzeige [Stuhl] (ID: 12) konnte nicht gelöscht werden: HTTP 500`,
      ].join('\n');
      expect(extractAdIssues(out, withIds)).toHaveLength(2);
    });

    it.each([
      `${ts} [WARNUNG]  -> ÜBERSPRUNGEN: Anzeige [Sofa] (ID: 2) nicht gefunden`,
      `${ts} [WARNING]  -> SKIPPED: ad [Sofa] (ID: 2) not found in published ads`,
      // sync-status names the ad by its file path
      `${ts} [WARNUNG]  -> ONLINE NICHT GEFUNDEN: Anzeige [ads/ad_sofa/ad_sofa.yaml] (ID: 2) ist nicht in Ihrem Konto gelistet; lokale Datei bleibt unverändert`,
      `${ts} [WARNING]  -> NOT FOUND ONLINE: ad [ads/ad_sofa/ad_sofa.yaml] (ID: 2) is not listed in your account; local file left unchanged`,
    ])('lists an ad the account does not have: %s', (line) => {
      expect(extractAdIssues(line, withIds)).toEqual([{
        title: 'Sofa', file: 'ads/ad_sofa/ad_sofa.yaml', id: 2, area: 'account',
        cause: 'Steht nicht in deinem Kleinanzeigen-Konto – übersprungen, Datei unverändert',
      }]);
    });

    it.each([
      `${ts} [WARNUNG]  -> ÜBERSPRUNGEN: Anzeige [ads/ad_a/ad_a.yaml] hat seit dem Laden ihre ID geändert; sync-status erneut ausführen`,
      `${ts} [WARNING]  -> SKIPPED: ad [ads/ad_a/ad_a.yaml] changed its ID since it was loaded; run sync-status again`,
    ])('lists a sync-status skip for a changed id with its file: %s', (line) => {
      expect(extractAdIssues(line, withIds)).toEqual([expect.objectContaining({
        file: 'ads/ad_a/ad_a.yaml', area: 'action', cause: 'ID hat sich während des Abgleichs geändert – Status-Abgleich erneut starten',
      })]);
    });

    it('keeps brackets inside a title when the name is cut out of an unknown failure line', () => {
      const line = `${ts} [FEHLER]  -> FEHLER: Zeitüberschreitung beim Verlängern der Anzeige [Lego [Set 1] neu]: no element`;
      expect(extractAdIssues(line, withIds)[0]).toMatchObject({ title: 'Lego [Set 1] neu', area: 'action' });
    });

    it('ignores a failure line that names no ad', () => {
      expect(extractAdIssues(`${ts} [FEHLER]  -> FEHLER: Unbekannter Zustand`, withIds)).toEqual([]);
    });
  });
});

describe('adIssuesWanted', () => {
  it('searches failed runs, and per-ad commands even when they ended completed', () => {
    expect(adIssuesWanted('completed_with_errors', 'publish')).toBe(true);
    expect(adIssuesWanted('completed', 'publish')).toBe(false);
    for (const cmd of ['delete', 'extend', 'reserve', 'activate', 'sync-status']) expect(adIssuesWanted('completed', cmd)).toBe(true);
    expect(adIssuesWanted('completed', 'download')).toBe(false);
    expect(adIssuesWanted('completed', 'draft')).toBe(true);
  });
});
