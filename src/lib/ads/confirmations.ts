import { showConfirm } from '@/components/ui';
import { api } from '@/lib/api/client';
import { adEditHref } from '@/lib/ads/links';
import { isIncomplete, isOutdated, isOutdatedIssue, issueReason } from '@/lib/ads/catalog-check';
import { runTargets } from '@/lib/ads/run-targets';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { askFeeDialog, type FeeChoice, type FeeDialogPlan } from '@/lib/ads/fee-dialog';
import { extendFeeOf } from '@/lib/ads/fee-rules';
import type { Catalog } from '@/types/catalog';
import type { AdListItem } from '@/types/ad';
import { adUnknownShippingReason, getExpiryDate, isExpired, kaStateFor, statsFor } from '@/lib/ads/status';
import type { StatsResponse } from '@/types/stats';

/** `extend --ads=all` extends only ads that end within this many days (bot behaviour, see ALL_ADS_CONFIRMATIONS). */
const EXTEND_WINDOW_DAYS = 8;

// Destructive ad-action confirmations (bulk bar, danger-zone bulk edit, per-ad actions in list and card view) share one modal and wording.
// Vocabulary: local removal -> "Anzeige" / "aus der Liste" (neutral); live deletion -> "Inserat" / "auf Kleinanzeigen" (red danger button).

const anzeige = (count: number): string => `${count} Anzeige${count !== 1 ? 'n' : ''}`;
const inserat = (count: number): string => `${count} Inserat${count !== 1 ? 'e' : ''}`;
// Single-ad actions name the ad in German quotes (the app's confirmation convention).
const named = (title?: string): string => `„${title?.trim() || '(Ohne Titel)'}"`;

// Local removal — deletes the local files. Published listings stay online on Kleinanzeigen.
// Pass `title` for the single-ad case so the ad is named instead of counted.
export function confirmRemoveAds(count: number, title?: string): Promise<boolean> {
  if (count === 1 && title !== undefined) {
    return showConfirm(
      'Anzeige aus der Liste entfernen',
      `Möchtest du ${named(title)} aus deiner Liste entfernen? Die Datei wird gelöscht. Ein bereits veröffentlichtes Inserat bleibt auf Kleinanzeigen online.`,
      'Entfernen',
      'Abbrechen',
      undefined,
      'dangerSolid',
    );
  }
  return showConfirm(
    `${anzeige(count)} aus der Liste entfernen`,
    `Möchtest du ${anzeige(count)} aus deiner Liste entfernen? Die Dateien werden gelöscht. Bereits veröffentlichte Inserate bleiben auf Kleinanzeigen online.`,
    'Entfernen',
    'Abbrechen',
    undefined,
    'dangerSolid',
  );
}

// Live deletion — removes the published listing on Kleinanzeigen; cannot be undone. Pass `title` for the single-ad case
// (ad named instead of counted); `skipped` (bulk only) is the number of selected listings no longer online.
export function confirmDeleteLiveAds(count: number, skipped = 0, title?: string): Promise<boolean> {
  if (count === 1 && title !== undefined) {
    return showConfirm(
      'Inserat auf Kleinanzeigen löschen',
      `Möchtest du ${named(title)} dauerhaft auf Kleinanzeigen löschen? Diese Aktion kann nicht rückgängig gemacht werden.`,
      'Löschen',
      'Abbrechen',
      undefined,
      'dangerSolid', // solid red button — irreversible online deletion
    );
  }
  const skipNote = skipped > 0
    ? ` ${skipped} weitere ${skipped === 1 ? 'Anzeige wird' : 'Anzeigen werden'} übersprungen (nicht mehr online).`
    : '';
  return showConfirm(
    `${inserat(count)} auf Kleinanzeigen löschen`,
    `Möchtest du ${inserat(count)} dauerhaft auf Kleinanzeigen löschen? Diese Aktion kann nicht rückgängig gemacht werden.${skipNote}`,
    'Löschen',
    'Abbrechen',
    undefined,
    'dangerSolid', // solid red button — irreversible online deletion
  );
}

// Bot-panel commands that act on EVERY online listing when run with `--ads=all`.
const ALL_ADS_CONFIRMATIONS: Record<string, { title: string; text: string; confirm: string; danger?: boolean }> = {
  delete: {
    title: 'Alle Inserate auf Kleinanzeigen löschen',
    text: '„delete --ads=all“ löscht alle aktiven Inserate dauerhaft auf Kleinanzeigen. Diese Aktion kann nicht rückgängig gemacht werden.',
    confirm: 'Alle löschen',
    danger: true,
  },
  reserve: {
    title: 'Alle Inserate reservieren',
    text: '„reserve --ads=all“ reserviert alle aktiven Inserate – sie verschwinden aus der Suche, bis die Reservierung aufgehoben wird.',
    confirm: 'Alle reservieren',
  },
  activate: {
    title: 'Alle Reservierungen aufheben',
    text: '„activate --ads=all“ hebt die Reservierung reservierter Inserate auf. Der Bot überspringt dabei Anzeigen, die lokal inaktiv sind – für einzelne Anzeigen das Anzeigen-Menü nutzen.',
    confirm: 'Alle aufheben',
  },
  extend: {
    title: 'Alle Inserate verlängern',
    text: '„extend --ads=all“ verlängert alle Inserate, die in den nächsten 8 Tagen ablaufen.',
    confirm: 'Alle verlängern',
  },
};

// Confirm a bot-panel run that targets every listing; resolves true without a dialog otherwise.
export function confirmAllAdsBotCommand(commandId: string, ads: unknown): Promise<boolean> {
  const c = ALL_ADS_CONFIRMATIONS[commandId];
  if (!c || ads !== 'all') return Promise.resolve(true);
  return showConfirm(c.title, c.text, c.confirm, 'Abbrechen', undefined, c.danger ? 'dangerSolid' : 'accent');
}

/** Whole calendar days from today to the date (0 = today), as the bot counts them: `(end_date.date() - now().date()).days`. */
function calendarDaysUntil(date: Date): number {
  const now = new Date();
  return (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000;
}

/** Does the bot's `extend` reach this ad: a known end date, not past it, at most 8 calendar days away, and not known as other than „active“ on Kleinanzeigen? */
function inExtendWindow(ad: AdListItem, stats: StatsResponse | undefined): boolean {
  const adStats = statsFor(ad, stats);
  const state = kaStateFor(ad, stats);
  if (state !== undefined && state !== 'active') return false;
  const expiry = getExpiryDate(ad, adStats);
  if (!expiry || isExpired(ad, adStats)) return false;
  return calendarDaysUntil(expiry.date) <= EXTEND_WINDOW_DAYS;
}

export interface ExtendFeeDeps {
  loadAds(): Promise<RunAds>;
  loadCatalog(): Promise<Catalog>;
  /** Synced stats (end dates); a failure just means the estimates count. */
  loadStats(): Promise<StatsResponse | undefined>;
  ask(plan: FeeDialogPlan): Promise<FeeChoice>;
}

// Extending some categories (commercial real estate, garages, plots …) costs as much as posting, which the bot cannot pay. Asks before
// `extend` starts for such ads and resolves the options to post (narrowed to the others on „N andere verlängern“), or null when the
// user declined; every other command and failed lookup resolves the options unchanged.
export async function confirmExtendFees(
  commandId: string,
  options: Record<string, unknown>,
  deps: ExtendFeeDeps = { loadAds: fetchRunAds, loadCatalog, loadStats: () => api.get<StatsResponse>('/api/stats'), ask: askFeeDialog },
): Promise<Record<string, unknown> | null> {
  if (commandId !== 'extend') return options;
  let loaded: RunAds;
  let catalog: Catalog;
  try {
    [loaded, catalog] = await Promise.all([deps.loadAds(), deps.loadCatalog()]);
  } catch {
    return options; // no list, no check: the run is not blocked by it
  }
  const adsOption = typeof options.ads === 'string' && options.ads ? options.ads : 'all';
  const stats = await deps.loadStats().catch(() => undefined);
  const tokens = adsOption.split(',').map((t) => t.trim()).filter(Boolean);
  // The bot checks every ad it is given, explicit IDs too (end date within 8 days, Kleinanzeigen state „active“);
  // only the local `active: false` flag does not stop an explicit ID, which is the one difference to keywords.
  const candidates = tokens.length > 0 && tokens.every((t) => /^\d+$/.test(t))
    ? loaded.ads.filter((ad) => !!ad.id && tokens.includes(String(ad.id)))
    : runTargets('update', adsOption, loaded.ads, { defaultInterval: loaded.defaultInterval });
  const targets = candidates.filter((ad) => inExtendWindow(ad, stats));
  const paid = targets.flatMap((ad) => {
    const price = extendFeeOf(catalog, ad.category);
    return price ? [{ ad, price }] : [];
  });
  if (paid.length === 0) return options;

  const others = targets.filter((ad) => !paid.some((p) => p.ad === ad)).map((ad) => String(ad.id));
  const choice = await deps.ask({
    kind: 'extend',
    rows: paid.map(({ ad, price }) => ({ file: ad.file, title: ad.title?.trim() || '(Ohne Titel)', price, text: 'Verlängern kostet ebenso viel wie das Einstellen.' })),
    partialFiles: others.length > 0 ? others : null,
    offerDraft: false,
  });
  if (choice === 'all') return options;
  return choice === 'partial' ? { ...options, ads: others.join(',') } : null;
}

const MAX_LISTED_ADS = 5;

export interface RunAds {
  ads: AdListItem[];
  /** `ad_defaults.republication_interval` of the config (ads without their own interval use it). */
  defaultInterval?: number | null;
  /** `true` only while the admin's publish protection is known to be on: nothing else may promise that ads are left out. */
  protection?: boolean;
}

// The ads of a publish/update run that Kleinanzeigen will probably reject: category, field or value gone from
// the catalog (outdated), a required field empty (incomplete), or a shipping option the bot cannot map. The same
// dialog serves bot panel, selection and ad menu; the run starts unchanged on the confirm button.
export async function confirmOutdatedRun(commandId: string, adsOption: unknown, loadAds: () => Promise<RunAds> = fetchRunAds): Promise<boolean> {
  if ((commandId !== 'publish' && commandId !== 'update') || typeof adsOption !== 'string' || !adsOption) return true;
  let loaded: RunAds;
  try {
    loaded = await loadAds();
  } catch {
    return true; // no list, no check: the run is not blocked by it
  }
  const affected = runTargets(commandId, adsOption, loaded.ads, { defaultInterval: loaded.defaultInterval })
    .filter((ad) => isOutdated(ad) || isIncomplete(ad) || adUnknownShippingReason(ad) !== null);
  if (affected.length === 0) return true;

  const outdated = affected.some(isOutdated);
  const incomplete = affected.some(isIncomplete);
  const command = `„${commandId} --ads=${adsOption}“`;
  // Catalog problems are refused by Kleinanzeigen; an unknown shipping option already stops the bot
  const fails = outdated || incomplete ? 'Kleinanzeigen voraussichtlich ablehnt' : 'voraussichtlich scheitert';
  // With the protection on a publish never queues outdated or incomplete ads: the run goes on without them. Ads with an unknown shipping option still run, other commands run everything, and so does every run while the protection is off.
  const skipsAll = commandId === 'publish' && loaded.protection === true && affected.every((ad) => isOutdated(ad) || isIncomplete(ad));
  const confirmText = skipsAll ? (affected.length === 1 ? 'Ohne diese Anzeige starten' : 'Ohne diese Anzeigen starten') : 'Trotzdem starten';
  const reasonOf = (ad: AdListItem) => {
    const issue = (ad.catalog_issues ?? []).find(isOutdatedIssue) ?? ad.catalog_issues?.[0];
    return issue ? issueReason(issue) : adUnknownShippingReason(ad)!;
  };
  if (affected.length === 1) {
    const [ad] = affected;
    return showConfirm(
      outdated ? 'Anzeige ist veraltet' : incomplete ? 'Anzeige ist unvollständig' : 'Versand prüfen',
      `${command} enthält eine Anzeige, die ${fails}:`,
      confirmText,
      'Abbrechen',
      [`${ad.title?.trim() || '(Ohne Titel)'} – ${reasonOf(ad)}`],
      'accent',
      { text: 'Bearbeiten', href: adEditHref(ad.file), button: true },
    );
  }
  const listed = affected.slice(0, MAX_LISTED_ADS).map((ad) => `${ad.title?.trim() || '(Ohne Titel)'} – ${reasonOf(ad)}`);
  if (affected.length > MAX_LISTED_ADS) listed.push(`… und ${affected.length - MAX_LISTED_ADS} weitere`);
  return showConfirm(
    outdated ? 'Veraltete Anzeigen im Lauf' : incomplete ? 'Unvollständige Anzeigen im Lauf' : 'Anzeigen mit unbekanntem Versand im Lauf',
    `${command} enthält ${affected.length} Anzeigen, die ${fails}:`,
    confirmText,
    'Abbrechen',
    listed,
    'accent',
    [
      ...(outdated ? [{ text: 'Veraltete Anzeigen anzeigen →', href: '/ads?status=outdated' }] : []),
      ...(incomplete ? [{ text: 'Unvollständige Anzeigen anzeigen →', href: '/ads?status=incomplete' }] : []),
    ],
  );
}

export async function fetchRunAds(): Promise<RunAds> {
  const { ads } = await api.get<{ ads: AdListItem[] }>('/api/ads');
  // Without the config the bot's own fallback applies: a missing default never blocks the check.
  const defaults = await api.get<{ ad_defaults?: { republication_interval?: number } }>('/api/system/config/defaults').catch(() => null);
  const queue = await api.get<{ enabled?: boolean }>('/api/publish-queue').catch(() => null);
  return { ads, defaultInterval: defaults?.ad_defaults?.republication_interval, ...(queue?.enabled === true ? { protection: true } : {}) };
}
