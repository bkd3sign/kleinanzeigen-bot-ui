// Account-level localStorage keys of the browser and the settings key each one moved to. `parse` turns the stored
// text into the setting's value, undefined when the text is malformed (such a key is not handed over).

export interface BrowserKey {
  storageKey: string;
  setting: string;
  parse(raw: string): unknown;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^\d+\.\d+\.\d+$/;

function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const text = (pattern: RegExp) => (raw: string): unknown => (pattern.test(raw) ? raw : undefined);

function timestamp(raw: string): unknown {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

export const BROWSER_KEYS: readonly BrowserKey[] = [
  { storageKey: 'adListSort', setting: 'adList.sort', parse: json },
  { storageKey: 'update-check-date', setting: 'update.checkDate', parse: text(DAY) },
  { storageKey: 'update-check-result', setting: 'update.checkResult', parse: text(VERSION) },
  { storageKey: 'update-check-dismissed', setting: 'update.dismissed', parse: text(VERSION) },
  { storageKey: 'kab-quota-bar-hidden-until', setting: 'quotaBar.hiddenUntil', parse: timestamp },
  { storageKey: 'kab-quota-bar-stop-hidden-until', setting: 'quotaBar.stopHiddenUntil', parse: timestamp },
];
