import path from 'path';
import type { AdIssue, AdIssueArea, AdIssueFix } from '@/types/bot';
import { attrBase, getLabel, resolveAttributes } from '@/lib/ads/category-attributes';
import { rejectedFields, stripReportedKeys } from '@/lib/ads/attribute-checks';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import type { Catalog } from '@/types/catalog';
import { toNFC } from '@/lib/images/normalize';
import { findAdFiles, readAd } from '@/lib/yaml/ads';
import { PER_AD_COMMANDS, PER_AD_FAILURE_KINDS, PER_AD_LINE_PREFIX } from './batch-result';
import { parseDraftLine } from '@/lib/ads/ka-drafts';

/**
 * Turns a bot run's output into one issue per skipped or failed ad: which ad (title, file), which part of the form or run (area)
 * and why, in the words of the job dialog. Matches the bot's German log lines (publish, update) and the per-ad outcome lines of
 * delete, extend, reserve, activate and sync-status.
 */

// "Verarbeite 3/13: <title> von [<file>]..." (publish, update, delete) or "... aus [<file>]..." (extend, reserve, activate). The console
// prints a name as [name], the log file as 'name'; both forms are read.
export const PROCESSING = /Verarbeite \d+\/\d+: (?:'(.*)'|\[(.*)\]) (?:von|aus) \[(.+)\]\.\.\.\s*$/;

interface FailureLine {
  re: RegExp;
  /** Text between the title and the bot's error message. */
  seps: string[];
  area?: AdIssueArea;
}

// The title starts after the opening quote or bracket and runs to the separator, which starts with the closing one.
const both = (...seps: string[]) => seps.flatMap((s) => [`'${s}`, `]${s}`]);

// Final per-ad failures.
const FAILURES: FailureLine[] = [
  { re: /Alle \d+ Versuche fehlgeschlagen für ['[](.*)\. Überspringe Anzeige\.\s*$/, seps: both(': ') },
  { re: /Alle \d+ Versuche für ['[](.*)\. Anzeige wird übersprungen\.\s*$/, seps: both(' sind fehlgeschlagen: ') },
  { re: /Kategorieauflösung fehlgeschlagen für ['[](.*)\. Anzeige wird übersprungen \(/, seps: both(': ') },
  { re: /Formular für ['[](.*)\. Vor einem erneuten Versuch/, seps: both(' abgelehnt: ') },
  { re: /Manuelle Paketauswahl für ['[](.*)\. In einem interaktiven/, seps: both(' erforderlich: '), area: 'package' },
  {
    re: /Versuch \d+\/\d+ für ['[](.*)\. Kein (?:erneuter|weiterer) Versuch/,
    seps: both(' hat die Submit-Grenze erreicht, ist aber fehlgeschlagen: ', ' hat die Sendegrenze erreicht, ist aber fehlgeschlagen: '),
    area: 'submitted',
  },
];

interface Classified { area: AdIssueArea; cause: string; fix?: AdIssueFix }

interface Labels {
  category: (p: string) => string;
  group: (p: string | undefined) => string | undefined;
  /** Attribute fields (base name + message) a rejection message names within the category. */
  rejectedFields: (category: string | undefined, message: string) => { attribute: string; message: string }[];
}

const BOT_UPDATE = 'unter Admin → Bot-Update aktualisieren';

/** Area and cause of one bot error message, most specific rule first. */
function classify(message: string, adCategory: string | undefined, l: Labels): Classified {
  let m: RegExpExecArray | null;
  if ((m = /verlangt unter ['[]([^'\]]+)['\]] eine weitere Auswahl\. Hänge einen dieser Werte an den Kategoriepfad an: (.+)$/.exec(message))) {
    const offered = m[2].split(',').map((s) => s.trim()).filter(Boolean);
    return { area: 'category', cause: `Kategorie braucht eine weitere Ebene unter „${l.category(m[1])}“`, fix: { kind: 'category-level', category: m[1], offered } };
  }
  if ((m = /Der Kategoriewert ['[]([^'\]]+)['\]] wird unter (?:der Kategorie )?['[]([^'\]]+)['\]] nicht mehr angeboten\. Angebotene Werte: (.+)$/.exec(message))) {
    const offered = m[3].split(',').map((s) => s.trim()).filter(Boolean);
    return { area: 'category', cause: `Kategorie „${m[1]}“ gibt es unter „${l.category(m[2])}“ nicht mehr`, fix: { kind: 'category-level', category: m[2], offered } };
  }
  if ((m = /Die Kategorie ['[]([^'\]]+)['\]] wird von Kleinanzeigen nicht mehr angeboten/.exec(message))) {
    return { area: 'category', cause: `Kategorie „${l.category(m[1])}“ gibt es bei Kleinanzeigen nicht mehr` };
  }
  if ((m = /Die Kategorie ['[]([^'\]]+)['\]] hat mehr Ebenen, als Kleinanzeigen anbietet/.exec(message))) {
    return { area: 'category', cause: `Kategorie „${l.category(m[1])}“ ist eine Ebene zu tief` };
  }
  if (/ID ['[]cat_\d+['\]]|Kategorie-Element ['[]cat_|XPath .{1,3}\/\/button\[contains\(\., .{1,3}Weiter/.test(message)) {
    return { area: 'bot', cause: `Der Bot kennt den neuen Kategorie-Dialog nicht: ${BOT_UPDATE}` };
  }
  if (/nicht eindeutig oder wird von Kleinanzeigen nicht angeboten|keine eindeutige Auswahl|Kategorievorschlag-Auswahl|Kategorie-Dialog|Unbekannter Kategorie-Alias/.test(message)) {
    return { area: 'category', cause: 'Kategorie passt nicht zu den Kategorien von Kleinanzeigen' };
  }
  if (/Keine Zustand-Auswahl passt|Zustand \[[^\]]+\] konnte nicht ausgewählt|Zustandsdialog|Attributs ['[]condition_s/.test(message)) {
    return { area: 'condition', cause: 'Zustand passt nicht zur Kategorie', fix: { kind: 'attribute', attribute: 'condition' } };
  }
  if ((m = /Option ['[]([^'\]]+)['\]] nicht in Button-Combobox ['[]([^'\]]+)['\]] gefunden: .*\(beobachtet: (.*)\)/.exec(message))) {
    const attribute = m[2].split('.').pop() ?? m[2];
    const observed = m[3].split(',').map((s) => s.trim().replace(/^['[]|['\]]$/g, '')).filter(Boolean);
    return { area: 'attribute', cause: `Wert „${m[1]}“ wird für „${getLabel(attribute)}“ nicht angeboten`, fix: { kind: 'attribute', attribute, observed } };
  }
  if ((m = /Fehler beim Setzen des Attributs ['[]([^'\]]+)['\]]/.exec(message))) {
    const attribute = m[1].replace(/__v\d+$/, '').replace(/_[sbid]$/, '');
    const group = l.group(adCategory);
    return {
      area: 'attribute',
      cause: `Merkmal „${getLabel(attribute)}“ ließ sich${group ? ` unter „${group}“` : ''} nicht setzen`,
      fix: { kind: 'attribute', attribute },
    };
  }
  if (/Preistyps/.test(message)) return { area: 'price', cause: 'Preisart wird in dieser Kategorie nicht angeboten' };
  if (/Die Kategorie ['[][^'\]]+['\]] bietet keinen Versand an/.test(message)) {
    return { area: 'shipping', cause: 'Kategorie hat bei Kleinanzeigen keinen Versand', fix: { kind: 'shipping-off' } };
  }
  if (/Versand|shipping_|Paketgröße|sell_directly|Direktkauf/.test(message)) return { area: 'shipping', cause: 'Versand-Angaben passen nicht' };
  if (/Nicht alle Bilder wurden/.test(message)) return { area: 'images', cause: 'Nicht alle Bilder wurden rechtzeitig hochgeladen' };
  if (/Bild|Dateimuster/.test(message)) return { area: 'images', cause: 'Bilder fehlen oder haben ein nicht unterstütztes Format' };
  if (/Titellänge|Eigenschaft \[description\]/.test(message)) return { area: 'text', cause: 'Titel oder Beschreibung passen nicht' };
  if (/Kontakt-PLZ|Stadt-Combobox|Stadtauswahl|Stadt-Elementtyp|Aus der PLZ abgeleitete Stadt|Kontaktname|Kontaktstraße|Telefonnummer konnte/.test(message)) {
    return { area: 'location', cause: 'PLZ, Ort oder Kontaktdaten passen nicht' };
  }
  if ((m = /Validierung des Anzeigenformulars fehlgeschlagen: (.+)$/.exec(message))) {
    const fields = l.rejectedFields(adCategory, m[1]);
    return {
      area: 'rejected',
      cause: `Kleinanzeigen hat die Anzeige abgelehnt: ${stripReportedKeys(m[1]).trim()}`,
      ...(fields.length > 0 ? { fix: { kind: 'attribute' as const, attribute: fields[0].attribute, fields } } : {}),
    };
  }
  if (/Paketauswahl|Basis-Paket|Bestellformular/.test(message)) return { area: 'package', cause: 'Kleinanzeigen verlangt eine Paketauswahl oder Bezahlung' };
  if (/No HTML element found|TimeoutError|within [\d.]+ seconds/.test(message)) {
    return { area: 'bot', cause: `Ein Schritt im Formular von Kleinanzeigen wurde nicht gefunden; oft hilft es, den Bot ${BOT_UPDATE}` };
  }
  return { area: 'other', cause: 'Unbekannter Fehler, Details stehen in der Ausgabe' };
}

const SUBMITTED_CAUSE = 'Eventuell trotzdem online: erst unter „Meine Anzeigen“ bei Kleinanzeigen nachsehen, dann erneut veröffentlichen';
const DRAFT_UNCERTAIN_CAUSE = 'Eventuell trotzdem als Entwurf gespeichert: erst bei Kleinanzeigen unter „Entwürfe“ nachsehen';
const PACKAGE_CAUSE = 'Kleinanzeigen verlangt eine Paketauswahl: unter Einstellungen → Veröffentlichung „Kostenloses Basis-Paket automatisch“ wählen';

/** Splits "<title><sep><message>" using the titles seen in "Verarbeite" lines first. */
function splitTitle(rest: string, seps: string[], known: string[]): { title: string; message: string } | null {
  for (const title of known) {
    for (const sep of seps) {
      if (rest.startsWith(title + sep)) return { title, message: rest.slice(title.length + sep.length) };
    }
  }
  for (const sep of seps) {
    const at = rest.indexOf(sep);
    if (at > 0) return { title: rest.slice(0, at), message: rest.slice(at + sep.length) };
  }
  return null;
}

function nameParts(catalog: Catalog | null, category: string): string[] | undefined {
  return catalog?.categories[category]?.category_name.split(' > ');
}

export interface AdIssueOptions {
  /** The run's workspace; files outside it are not linked. */
  workspace: string;
  /** Category of the ad file (absolute path); the default reads the YAML. */
  readCategory?: (file: string) => string | undefined;
  catalog?: Catalog | null;
  /** Ad file (workspace-relative) and title of an ad id; the default scans the workspace's ad files once. */
  resolveId?: (id: number) => { file: string; title: string } | undefined;
}

function adsById(workspace: string): Map<number, { file: string; title: string }> {
  const byId = new Map<number, { file: string; title: string }>();
  try {
    // A bot-dir workspace also holds the other users' folders: never map an id to one of their files.
    for (const abs of findAdFiles(workspace, { excludeDirs: [path.join(workspace, 'users')] })) {
      try {
        const ad = readAd(abs);
        if (typeof ad.id !== 'number' || typeof ad.title !== 'string') continue;
        const file = toNFC(path.relative(workspace, abs));
        // The same id can also sit in a downloaded or archived copy: the ad in ads/ is the one to open.
        if (!byId.has(ad.id) || file.startsWith('ads/')) byId.set(ad.id, { file, title: ad.title });
      } catch {
        // An unreadable file cannot name an ad.
      }
    }
  } catch {
    // No ads folder: nothing to resolve.
  }
  return byId;
}

function yamlTitle(file: string): string | undefined {
  try {
    const title = readAd(file).title;
    return typeof title === 'string' ? title : undefined;
  } catch {
    return undefined;
  }
}

// Per-ad outcome lines of delete, extend, reserve, activate and sync-status ("[LEVEL] -> KIND: message"). A name is [name] on the
// console, 'name' in the log file; German and English wording are read.
const NAME = String.raw`['[](?<name>.+)['\]]`;
const AD_ID = String.raw`\(ID: (?<id>\d+)\)`;
const SKIP_KINDS: Record<string, true> = { 'ÜBERSPRUNGEN': true, SKIPPED: true, 'ONLINE NICHT GEFUNDEN': true, 'NOT FOUND ONLINE': true };
const PER_AD_LINE = new RegExp(`${PER_AD_LINE_PREFIX}(?<kind>ÜBERSPRUNGEN|SKIPPED|ONLINE NICHT GEFUNDEN|NOT FOUND ONLINE|${PER_AD_FAILURE_KINDS}): (?<msg>.+)$`);

type PerAdArea = 'account' | 'action';

interface PerAdRule {
  /** Matched against the line's message; one pattern per language, each with the groups it names (name, id, file). */
  res: RegExp[];
  skipped?: boolean;
  area: PerAdArea;
  cause: string;
}

const PER_AD_RULES: PerAdRule[] = [
  {
    res: [
      new RegExp(String.raw`^Anzeige ${NAME} ${AD_ID} (?:ist nicht in Ihrem Konto gelistet|nicht gefunden)`),
      new RegExp(String.raw`^[Aa]d ${NAME} ${AD_ID} (?:is not listed in your account|not found in published ads)`),
    ],
    skipped: true,
    area: 'account',
    cause: 'Steht nicht in deinem Kleinanzeigen-Konto – übersprungen, Datei unverändert',
  },
  {
    res: [
      new RegExp(String.raw`^Anzeige ${NAME} ${AD_ID} konnte nicht gelöscht werden`),
      new RegExp(String.raw`^[Cc]ould not delete ad ${NAME} ${AD_ID}`),
    ],
    area: 'action',
    cause: 'Löschen von Kleinanzeigen abgelehnt',
  },
  {
    res: [
      new RegExp(String.raw`^Kostenlose Verlängerungsoption für Anzeigen-ID (?<id>\d+) konnte nicht bestätigt werden`),
      new RegExp(String.raw`^Could not confirm the free extension option for ad ID (?<id>\d+)`),
    ],
    area: 'action',
    cause: 'Kostenlose Verlängerung nicht bestätigt – bei Kleinanzeigen prüfen und erneut verlängern',
  },
  {
    res: [
      new RegExp(String.raw`^Die Zustandsänderung für die Anzeige ${NAME} ${AD_ID} konnte nicht bestätigt werden`),
      new RegExp(String.raw`^Could not confirm state change for ad ${NAME} ${AD_ID}`),
    ],
    area: 'action',
    cause: 'Statuswechsel nicht bestätigt – bei Kleinanzeigen prüfen und erneut versuchen',
  },
  {
    res: [
      new RegExp(String.raw`^Anzeige ['[](?<file>[^'\]]+)['\]] konnte nicht gespeichert werden`),
      new RegExp(String.raw`^[Cc]ould not save ad ['[](?<file>[^'\]]+)['\]]`),
    ],
    area: 'action',
    cause: 'Status konnte nicht in die Anzeigendatei geschrieben werden',
  },
  {
    res: [
      new RegExp(String.raw`^Anzeige ['[](?<file>[^'\]]+)['\]] hat seit dem Laden ihre ID geändert`),
      new RegExp(String.raw`^[Aa]d ['[](?<file>[^'\]]+)['\]] changed its ID since it was loaded`),
    ],
    skipped: true,
    area: 'action',
    cause: 'ID hat sich während des Abgleichs geändert – Status-Abgleich erneut starten',
  },
];

const GENERIC_CAUSE = 'Aktion bei Kleinanzeigen fehlgeschlagen – Details in der Ausgabe';
// Any other failure line names its ad by id ("Anzeigen-ID 2", "(ID: 2)") or by name after the word "Anzeige"/"ad".
const GENERIC_ID = /\(ID: (\d+)\)|(?:Anzeigen-ID|ad ID) (\d+)/;
// The name runs to the bracket that ends the sentence part (before the id, a colon or the verb), so a title may hold brackets itself.
const GENERIC_NAME = /\b(?:Anzeige|ad) ['[](.+?)['\]](?= \(ID|:| konnte|$)/;

interface PerAdLineInfo {
  id?: number;
  name?: string;
  file?: string;
  area: PerAdArea;
  cause: string;
}

/** What one per-ad outcome line says about a skipped or failed ad, or undefined for any other line. */
function parsePerAdLine(line: string): PerAdLineInfo | undefined {
  const g = PER_AD_LINE.exec(line)?.groups;
  if (!g) return undefined;
  const skipped = SKIP_KINDS[g.kind] === true;
  for (const rule of PER_AD_RULES) {
    if (!!rule.skipped !== skipped) continue;
    for (const re of rule.res) {
      const m = re.exec(g.msg)?.groups;
      if (!m) continue;
      // sync-status names the ad by its file path, not its title.
      const name = m.name?.endsWith('.yaml') ? undefined : m.name;
      const file = m.file ?? (m.name?.endsWith('.yaml') ? m.name : undefined);
      return { ...(m.id ? { id: Number(m.id) } : {}), ...(name ? { name } : {}), ...(file ? { file } : {}), area: rule.area, cause: rule.cause };
    }
  }
  if (skipped) return undefined;
  const id = GENERIC_ID.exec(g.msg);
  const bracketed = GENERIC_NAME.exec(g.msg)?.[1];
  const isFile = bracketed?.endsWith('.yaml');
  const found = id?.[1] ?? id?.[2];
  if (found === undefined && !bracketed) return undefined;
  return {
    ...(found !== undefined ? { id: Number(found) } : {}),
    ...(bracketed && !isFile ? { name: bracketed } : {}),
    ...(bracketed && isFile ? { file: bracketed } : {}),
    area: 'action',
    cause: GENERIC_CAUSE,
  };
}

function readCategoryFromYaml(file: string): string | undefined {
  try {
    const category = readAd(file).category;
    return typeof category === 'string' ? category : undefined;
  } catch {
    return undefined;
  }
}

/** True when a finished run's output is searched for skipped ads: failed runs, and per-ad commands even when they exit 0 with skipped ads. */
export function adIssuesWanted(status: string, command: string): boolean {
  return status !== 'completed' || PER_AD_COMMANDS.has(command) || command === 'draft';
}

/** One issue per ad the run skipped, in log order; the last failure line of an ad wins. */
export function extractAdIssues(output: string, options: AdIssueOptions): AdIssue[] {
  const catalog = options.catalog === undefined ? loadCatAttrsData() : options.catalog;
  const readCategory = options.readCategory ?? readCategoryFromYaml;
  const labels: Labels = {
    category: (p) => nameParts(catalog, p)?.at(-1) ?? p,
    group: (p) => {
      if (!p) return undefined;
      const group = p.split('/').slice(0, 2).join('/');
      return nameParts(catalog, group)?.at(-1) ?? nameParts(catalog, p)?.[1];
    },
    rejectedFields: (p, message) => {
      const entry = p ? catalog?.categories[p] : undefined;
      if (!p || !entry || !catalog) return [];
      return rejectedFields(message, resolveAttributes(entry, catalog.shared_attributes, p))
        .map((f) => ({ attribute: attrBase(f.key), message: f.message }));
    },
  };

  const files = new Map<string, string>();
  const issues = new Map<string, AdIssue>();
  // The log is untrusted text: only a .yaml inside the run's workspace is linked or read.
  const insideWorkspace = (logged: string | undefined): { abs: string; rel: string } | undefined => {
    if (!logged) return undefined;
    const abs = path.resolve(options.workspace, logged);
    const rel = path.relative(options.workspace, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !rel.endsWith('.yaml')) return undefined;
    return { abs, rel: toNFC(rel) };
  };
  let idIndex: Map<number, { file: string; title: string }> | undefined;
  const resolveId = options.resolveId ?? ((id: number) => {
    idIndex ??= adsById(options.workspace);
    return idIndex.get(id);
  });
  for (const line of output.split('\n')) {
    const processing = PROCESSING.exec(line);
    if (processing) {
      files.set(processing[1] ?? processing[2], processing[3]);
      continue;
    }
    const perAd = parsePerAdLine(line);
    const draft = parseDraftLine(line);
    if (draft) {
      // A saved draft is no issue; an unconfirmed or failed one is.
      if (draft.kind === 'saved') continue;
      const located = insideWorkspace(files.get(draft.title));
      const file = located?.rel;
      // The draft run fills the same form as publish: a known rejection keeps its area and fix, anything else stays a failed draft.
      const classified = draft.kind === 'failed' && draft.reason ? classify(draft.reason, located ? readCategory(located.abs) : undefined, labels) : undefined;
      issues.set(draft.title, {
        title: draft.title,
        ...(file ? { file } : {}),
        ...(draft.kind === 'uncertain'
          ? { area: 'submitted' as const, cause: DRAFT_UNCERTAIN_CAUSE, draft: 'uncertain' as const }
          : classified && classified.area !== 'other'
            ? { ...classified, draft: 'failed' as const }
            : { area: 'action' as const, cause: `Entwurf konnte nicht gespeichert werden${draft.reason ? `: ${draft.reason}` : ''}`, draft: 'failed' as const }),
      });
      continue;
    }
    if (perAd) {
      // The ad's own "Verarbeite" line names its file; only an id alone is looked up.
      const located = insideWorkspace(perAd.file ?? (perAd.name ? files.get(perAd.name) : undefined));
      const known = !located && perAd.id !== undefined ? resolveId(perAd.id) : undefined;
      const file = located?.rel ?? known?.file;
      // A line that names the file (sync-status) takes the title from the file, else from the ad with that id.
      const title = perAd.name ?? known?.title ?? (located && yamlTitle(located.abs))
        ?? (perAd.id !== undefined ? resolveId(perAd.id)?.title : undefined)
        ?? (perAd.file ? path.basename(perAd.file, '.yaml') : `Anzeige ${perAd.id}`);
      const key = file ?? (perAd.id !== undefined ? `id:${perAd.id}` : title);
      issues.set(key, { title, ...(file ? { file } : {}), ...(perAd.id !== undefined ? { id: perAd.id } : {}), area: perAd.area, cause: perAd.cause });
      continue;
    }
    for (const failure of FAILURES) {
      const m = failure.re.exec(line);
      if (!m) continue;
      const known = [...files.keys()].sort((a, b) => b.length - a.length);
      const parts = splitTitle(m[1], failure.seps, known);
      if (!parts) break;
      const located = insideWorkspace(files.get(parts.title));
      const file = located?.rel;
      const classified: Classified = failure.area === 'submitted'
        ? { area: 'submitted', cause: SUBMITTED_CAUSE }
        : failure.area === 'package'
          ? { area: 'package', cause: PACKAGE_CAUSE }
          : classify(parts.message, located ? readCategory(located.abs) : undefined, labels);
      issues.set(parts.title, { title: parts.title, ...(file ? { file } : {}), ...classified });
      break;
    }
  }
  return [...issues.values()];
}
