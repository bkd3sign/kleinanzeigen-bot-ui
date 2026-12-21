import type { StoreHealth, StoreIssue } from '@/types/storage';

const names = (issues: StoreIssue[]) => [...new Set(issues.map((i) => i.name))].join(', ');

/** Datasets a later sync or fetch fills again by itself; every other dataset starts empty. */
const REFILLED: Record<string, true> = { 'ka-profile': true, 'category-fields': true, 'price-suggestions': true, 'messages-counts': true };

/** The warning rows of the about dialog (admins only), one per kind of problem: the problem in one sentence, then one short action; empty when the store is fine. Pure, client-safe. */
export function storeHints(health: StoreHealth): string[] {
  const hints: string[] = [];
  const of = (kind: StoreIssue['kind']) => health.issues.filter((i) => i.kind === kind);

  const migration = of('migration-failed');
  if (migration.length > 0) {
    const items = [...new Set(migration.map((i) => (i.detail ? `${i.name} (${i.detail})` : i.name)))].join(', ');
    hints.push(`Datenübernahme unvollständig: ${items}. Alte Datei prüfen oder entfernen, dann App neu starten.`);
  }
  const reads = of('read-failed');
  if (reads.length > 0) {
    const items = [...new Set(reads.map((i) => (i.detail ? `${i.name} (${i.detail})` : i.name)))].join(', ');
    hints.push(`Nicht lesbar: ${items}. Dateirechte von .data/ prüfen.`);
  }
  const unreadable = of('unreadable');
  if (unreadable.length > 0) {
    const refilled = unreadable.every((i) => REFILLED[i.name]);
    hints.push(`Beschädigte Daten: ${names(unreadable)} (liegt in .data/broken/). Aus Sicherung zurückkopieren${refilled ? ' oder neu füllen lassen.' : ', sonst startet der Datensatz leer.'}`);
  }
  const writes = of('write-failed');
  if (writes.length > 0) hints.push(`Speichern fehlgeschlagen: ${names(writes)}. Speicherplatz und Schreibrechte prüfen.`);
  if (health.lockUnreliable) hints.push('Dateisperren unzuverlässig (Netzlaufwerk?). Datenordner auf eine lokale Platte legen.');
  return hints;
}

/** The low-disk row of the about dialog. */
export function lowDiskHint(freeText: string): string {
  return `Wenig Speicherplatz: ${freeText} frei. Aufbewahrung unter Datenspeicher verkürzen oder Datenträger vergrößern.`;
}
