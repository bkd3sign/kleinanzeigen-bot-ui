import fs from 'fs';
import { clearHistory } from './history';
import { valueFile } from './dataset';
import { REGISTRY } from './registry';
import { getSetting, setSetting, setSettingIfAbsent } from './settings';

// A workspace is one Kleinanzeigen account. The first account a collector sees is stored; when another one shows
// up, no collector writes history until the user chooses to continue the history or to start a new one.

export type AccountCheck = 'ok' | 'account_changed';
export type AccountChoice = 'continue' | 'restart';

const warned = new Set<string>();
const warnedNoId = new Set<string>();

/** The id a collector saw as text; null for none (an unknown id never blocks a collector). */
const idText = (seen: string | number | null | undefined): string | null => {
  const text = seen === null || seen === undefined ? '' : String(seen).trim();
  return text === '' || text === 'NaN' ? null : text;
};

/**
 * Compare the account a collector sees with the one stored for the workspace. The first id seen is stored. Another id
 * is remembered as pending and answers `account_changed`: the caller writes nothing until `resolveKaAccount`.
 */
export async function checkKaAccount(ws: string, seen: string | number | null | undefined): Promise<AccountCheck> {
  const id = idText(seen);
  if (!id) {
    if (!warnedNoId.has(ws)) {
      warnedNoId.add(ws);
      console.warn(`[Kleinanzeigen-Konto] ${ws}: keine Konto-ID in der Sitzung, Prüfung ausgesetzt`);
    }
    return 'ok';
  }
  let stored = getSetting<string | null>(ws, 'ka.userId');
  if (stored === null) {
    if (await setSettingIfAbsent(ws, 'ka.userId', id)) return 'ok';
    stored = getSetting<string | null>(ws, 'ka.userId');
  }
  if (stored === id) {
    if (getSetting<string | null>(ws, 'ka.pendingUserId') !== null) await setSetting(ws, 'ka.pendingUserId', null);
    return 'ok';
  }
  if (getSetting<string | null>(ws, 'ka.pendingUserId') !== id) await setSetting(ws, 'ka.pendingUserId', id);
  if (!warned.has(ws)) {
    warned.add(ws);
    console.warn(`[Kleinanzeigen-Konto] ${ws}: anderes Konto erkannt, Verlauf angehalten`);
  }
  return 'account_changed';
}

/** Whether another account was seen and the user has not chosen yet. */
export const kaAccountPending = (ws: string): boolean => getSetting<string | null>(ws, 'ka.pendingUserId') !== null;

/**
 * The user's choice: `continue` keeps the history and stores the new account, `restart` deletes the history first.
 * False when nothing is pending.
 */
export async function resolveKaAccount(ws: string, choice: AccountChoice): Promise<boolean> {
  const pending = getSetting<string | null>(ws, 'ka.pendingUserId');
  if (pending === null) return false;
  if (choice === 'restart') {
    await clearHistory(ws);
    // The cached profile belongs to the other account
    const cache = REGISTRY.find(e => e.name === 'ka-profile');
    if (cache) fs.rmSync(valueFile(cache, ws), { force: true });
  }
  await setSetting(ws, 'ka.userId', pending);
  await setSetting(ws, 'ka.pendingUserId', null);
  warned.delete(ws);
  return true;
}
