import { isIncomplete, isOutdated, isOutdatedIssue, issueReason } from '@/lib/ads/catalog-check';
import { unknownShippingReason } from '@/lib/shipping';
import type { AdListItem, KaDraftMark } from '@/types/ad';
import type { AdStatsEntry } from '@/types/stats';
import type { BadgeVariant } from '@/components/ui';
import { formatDay, formatDayMonth, localClock } from '@/lib/format-date';

const DAY_MS = 86400000;

// Kleinanzeigen.de removes ads after 60 days
const AD_LIFETIME_DAYS = 60;

// Show "expiring soon" warning 7 days before the 60-day limit
const EXPIRY_WARNING_DAYS = 7;

/**
 * Calculate the next republication date for an ad: base is updated_on (last publish/update), else created_on.
 * The bot skips an ad while `ad_age.days < interval`, so it becomes due at `ad_age.days >= interval`
 * and the earliest next publish is `base + interval days`.
 */
export function getNextRepubDate(ad: AdListItem): Date | null {
  const baseDate = ad.updated_on || ad.created_on;
  if (!baseDate || !ad.republication_interval) return null;
  const base = new Date(baseDate);
  if (isNaN(base.getTime())) return null;
  return new Date(base.getTime() + ad.republication_interval * DAY_MS);
}

/** Parse KA's "D.M.YYYY" date (stats.expires_at / activated_at) as local midnight; null when malformed. */
export function parseKaDate(dmy: string | null | undefined): Date | null {
  const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(dmy?.trim() ?? '');
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

/** "D.M.YYYY", the format KA itself shows for end dates. */
export function formatKaDate(date: Date): string {
  return `${date.getDate()}.${date.getMonth() + 1}.${date.getFullYear()}`;
}

// One enriched copy per entry and snapshot: the same object every render keeps memoised lists stable.
const withSnapshot = new WeakMap<AdStatsEntry, { at: string; entry: AdStatsEntry }>();

/**
 * Live KA stats entry of an ad, carrying the time of the snapshot it comes from (`snapshot_at`);
 * undefined for drafts (no id) or unknown ids.
 */
export function statsFor(ad: Pick<AdListItem, 'id'>, statsData?: { last_updated?: string | null; ads: Record<string, AdStatsEntry> }): AdStatsEntry | undefined {
  const entry = ad.id ? statsData?.ads[String(ad.id)] : undefined;
  const at = statsData?.last_updated;
  if (!entry || !at) return entry;
  const cached = withSnapshot.get(entry);
  if (cached?.at === at) return cached.entry;
  const enriched = { ...entry, snapshot_at: at };
  withSnapshot.set(entry, { at, entry: enriched });
  return enriched;
}

/** Tooltip line of a status that comes from the bot's `sync-status` values instead of the own sync. */
export const SYNC_STATUS_HINT = 'Laut letztem sync-status-Lauf (kein eigener Abgleich vorhanden)';

/**
 * Stats entry built from the `online_state`/`expires_on` the bot's `sync-status` wrote into the ad file. Only a fallback for
 * the status rules: used when the own sync has no entry for the ad, never over one; no metrics. Without `online_state` the
 * entry still carries the end date (empty state counts as unknown), so the expiry column falls back per ad.
 */
export function syncStatusStats(ad: Pick<AdListItem, 'id' | 'online_state' | 'expires_on'>): AdStatsEntry | undefined {
  if (!ad.id) return undefined;
  if (!ad.online_state && !ad.expires_on) return undefined;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ad.expires_on ?? '');
  const expiresAt = iso ? `${Number(iso[3])}.${Number(iso[2])}.${iso[1]}` : null;
  if (!ad.online_state && !expiresAt) return undefined;
  return { views: 0, watchlist: 0, replies: 0, state: ad.online_state ?? '', expires_at: expiresAt, activated_at: null, from_sync_status: true };
}

/** The own sync's entry, else the sync-status fallback. */
function stateOf(ad: AdListItem, adStats?: AdStatsEntry): AdStatsEntry | undefined {
  return adStats ?? syncStatusStats(ad);
}

export type ExpirySource = 'live' | 'estimate';
export interface ExpiryInfo { date: Date; source: ExpirySource }

/** Suffix of an estimated end date. */
export const ESTIMATE_MARK = '(geschätzt)';
/** Tooltip of an estimated end date; an orphaned ad has nothing a sync could replace it with. */
const ESTIMATE_HINT = 'Kein Live-Datum von Kleinanzeigen';
const ESTIMATE_HINT_REPLACEABLE = `${ESTIMATE_HINT} – wird beim nächsten Abgleich ersetzt`;

/**
 * Platform expiry date: KA's live end date when the stats know it, else (estimate) 60 days after the
 * last publish/update. Renewed or re-downloaded ads keep old dates, so the math alone misreads them.
 */
export function getExpiryDate(ad: AdListItem, adStats?: AdStatsEntry): ExpiryInfo | null {
  // A draft is not on Kleinanzeigen: no end date, neither live nor estimated.
  if (!ad.id) return null;
  const live = parseKaDate(stateOf(ad, adStats)?.expires_at);
  if (live) return { date: live, source: 'live' };
  // An ad the last download confirmed online has no known end date: its YAML keeps the original
  // created_on/updated_on, so the 60-day math would flag a live ad.
  if (ad.is_online) return null;
  const baseDate = ad.updated_on || ad.created_on;
  if (!baseDate) return null;
  const base = new Date(baseDate);
  if (isNaN(base.getTime())) return null;
  return { date: new Date(base.getTime() + AD_LIFETIME_DAYS * DAY_MS), source: 'estimate' };
}

/** End date as shown in lists: KA's format, an estimate marked as such. */
export function formatExpiry(expiry: ExpiryInfo): string {
  return expiry.source === 'estimate' ? `${formatKaDate(expiry.date)} ${ESTIMATE_MARK}` : formatKaDate(expiry.date);
}

/** Tooltip that explains the „(geschätzt)“ marker; undefined for a live date. */
export function expiryTitle(expiry: ExpiryInfo, ad: Pick<AdListItem, 'is_orphaned'>): string | undefined {
  if (expiry.source !== 'estimate') return undefined;
  return ad.is_orphaned ? ESTIMATE_HINT : ESTIMATE_HINT_REPLACEABLE;
}

/** First moment after KA's live end date (a full day online): next local midnight via the calendar, not +24 h (DST days have 23 or 25 hours). */
function liveEndCutoff(endDate: Date): number {
  return new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1).getTime();
}

/** Moment the ad is gone: the live end date counts as a full day online, the computed one is exact. */
function expiryCutoff(ad: AdListItem, adStats?: AdStatsEntry): number | null {
  const expiry = getExpiryDate(ad, adStats);
  if (!expiry) return null;
  return expiry.source === 'live' ? liveEndCutoff(expiry.date) : expiry.date.getTime();
}

/**
 * True when Kleinanzeigen's live state lists the ad (active or reserved) in a snapshot taken at or after the
 * ad's end-date cutoff: then KA's state wins over the date. An older snapshot cannot know the ad outlived its
 * end date, so the date applies. Without a snapshot time (unknown) the state is trusted.
 */
function isListedOnKA(adStats: AdStatsEntry | undefined, cutoff: number | null): boolean {
  if (adStats?.state !== 'active' && adStats?.state !== 'paused') return false;
  // The bot's sync-status values carry no snapshot time: its end date applies when it wrote one, else its state.
  if (adStats.from_sync_status) return !adStats.expires_at;
  const at = adStats.snapshot_at ? Date.parse(adStats.snapshot_at) : NaN;
  return cutoff === null || Number.isNaN(at) || at >= cutoff;
}

/**
 * True when the ad is past its platform end date — unless Kleinanzeigen still lists it in a snapshot taken
 * after that date (see isListedOnKA): its state wins over the computed or reported date, like on
 * kleinanzeigen.de itself.
 */
export function isExpired(ad: AdListItem, adStats?: AdStatsEntry): boolean {
  if (!ad.id) return false;
  const stats = stateOf(ad, adStats);
  const cutoff = expiryCutoff(ad, stats);
  return cutoff !== null && cutoff <= Date.now() && !isListedOnKA(stats, cutoff);
}

/** True when the ad is within EXPIRY_WARNING_DAYS of its platform end date. */
export function isExpiringSoon(ad: AdListItem, adStats?: AdStatsEntry): boolean {
  if (!ad.id) return false;
  const cutoff = expiryCutoff(ad, stateOf(ad, adStats));
  if (cutoff === null) return false;
  const remaining = cutoff - Date.now();
  return remaining > 0 && remaining <= EXPIRY_WARNING_DAYS * DAY_MS;
}

/** True when the ad is reserved on Kleinanzeigen (KA state "paused", set by the bot's `reserve`); the sync-status values count without an own entry. */
export function isReserved(ad: AdListItem, adStats?: AdStatsEntry): boolean {
  return stateOf(ad, adStats)?.state === 'paused';
}

/**
 * KA state of the ad for menu decisions (reserve/release): the own sync's entry, else the sync-status values.
 * A fallback entry without `online_state` (end date only) knows no state: returns undefined like no entry at all.
 */
export function kaStateFor(ad: AdListItem, statsData?: { last_updated?: string | null; ads: Record<string, AdStatsEntry> }): string | undefined {
  const state = stateOf(ad, statsFor(ad, statsData))?.state;
  return state || undefined;
}

/**
 * True when Kleinanzeigen lists the ad as online: stats state „active“ or „paused“ (reserved stays online)
 * and the ad is not expired by the same rule as the „Abgelaufen“ badge (isExpired) — one predicate for the
 * dashboard tile „Online“, the `/ads?status=online` list and the badge.
 */
export function isOnlineOnKA(ad: AdListItem, statsData?: { last_updated?: string | null; ads: Record<string, AdStatsEntry> }): boolean {
  const stats = stateOf(ad, statsFor(ad, statsData));
  return (stats?.state === 'active' || stats?.state === 'paused') && !isExpired(ad, stats);
}

/**
 * Tooltip for ads whose title says "reserviert" while KA still lists them as active —
 * the title alone neither hides the ad nor stops `publish`. Undefined otherwise.
 */
export function reservedTitleHint(ad: AdListItem, adStats?: AdStatsEntry): string | undefined {
  if (stateOf(ad, adStats)?.state !== 'active' || !(ad.title ?? '').toLowerCase().includes('reserviert')) return undefined;
  return 'Titel enthält „reserviert“, auf Kleinanzeigen ist die Anzeige aber nicht reserviert – über ⋮ → Reservieren setzen.';
}

/** Badge of an ad that lies as a draft on Kleinanzeigen: short label with the day, and the full sentence for the tooltip. */
export function kaDraftBadge(mark: KaDraftMark): { label: string; title: string } {
  const title = mark.uncertain
    ? `Vielleicht seit ${formatDay(mark.saved_at)} als Entwurf bei Kleinanzeigen gespeichert (der Bot konnte es nicht bestätigen). Unter „Entwürfe“ bei Kleinanzeigen nachsehen.`
    : `Liegt seit ${formatDay(mark.saved_at)} als Entwurf bei Kleinanzeigen. Ein erneuter Lauf legt einen zweiten Entwurf an.`;
  return { label: `KA-Entwurf ${formatDayMonth(mark.saved_at)}`, title };
}

// Badge for ads whose shipping needs a look: downloaded without a predefined option, or with an option the bot does not know.
export const SHIPPING_REVIEW_LABEL = 'Versand prüfen';
const SHIPPING_REVIEW_HINT =
  'Beim Download wurde keine Paketgröße erkannt, daher ist „Direkt kaufen“ aus. Versand in der Anzeige prüfen und speichern.';

/** Tooltip of the shipping-review badge, or null when the ad's shipping needs nothing; an unknown option wins. */
export function shippingReviewHint(ad: Pick<AdListItem, 'needs_shipping_review' | 'type' | 'shipping_type' | 'shipping_options'>): string | null {
  const unknown = adUnknownShippingReason(ad);
  if (unknown) return `${unknown}. Versand in der Anzeige neu wählen und speichern.`;
  return ad.needs_shipping_review ? SHIPPING_REVIEW_HINT : null;
}

/** The unknown-option reason of an offer that ships; pickup ads and wanted ads never use package options. */
export function adUnknownShippingReason(ad: Pick<AdListItem, 'type' | 'shipping_type' | 'shipping_options'>): string | null {
  return ad.shipping_type === 'SHIPPING' && ad.type !== 'WANTED' ? unknownShippingReason(ad.shipping_options) : null;
}

/** Days remaining until the platform end date (negative = overdue). */
export function getExpiryDaysLeft(ad: AdListItem, adStats?: AdStatsEntry): number {
  const cutoff = expiryCutoff(ad, stateOf(ad, adStats));
  if (cutoff === null) return 0;
  return Math.ceil((cutoff - Date.now()) / DAY_MS);
}

export type AdStatusLabel =
  | 'Wartet' | 'Entwurf' | 'Reserviert' | 'Inaktiv' | 'Abgelaufen'
  | 'Läuft bald ab' | 'Verwaist' | 'Veraltet' | 'Unvollständig' | 'Geändert' | 'Aktiv';

// The one status order: the first matching rule names the ad, in the badge and in the sort; the filters use the same predicates.
// "Wartet" (in the publish queue) comes first, but yields to a problem of the ad itself. "Verwaist" (gone from KA) precedes
// "Inaktiv" and mirrors isLiveDeletable(); "Veraltet" (category, field or value gone from the catalog) beats "Unvollständig"
// (required field empty).
const STATUS_RULES: ReadonlyArray<readonly [AdStatusLabel, (ad: AdListItem, adStats?: AdStatsEntry) => boolean]> = [
  ['Wartet', (ad) => !!ad.queued && !ad.is_orphaned && !isOutdated(ad) && !isIncomplete(ad)],
  ['Entwurf', (ad) => !ad.id && !ad.is_archived],
  ['Reserviert', (ad, adStats) => isReserved(ad, adStats)],
  ['Verwaist', (ad) => ad.is_orphaned],
  ['Veraltet', (ad) => isOutdated(ad)],
  ['Unvollständig', (ad) => isIncomplete(ad)],
  ['Inaktiv', (ad) => ad.active === false || ad.is_archived],
  ['Abgelaufen', (ad, adStats) => isExpired(ad, adStats)],
  ['Läuft bald ab', (ad, adStats) => isExpiringSoon(ad, adStats)],
  ['Geändert', (ad) => ad.is_changed],
];

export const STATUS_ORDER: readonly AdStatusLabel[] = [...STATUS_RULES.map(([label]) => label), 'Aktiv'];

/** Resolve the visible status label for an ad — sorting and rendering use this single source. */
export function getStatusLabel(ad: AdListItem, adStats?: AdStatsEntry): AdStatusLabel {
  return STATUS_RULES.find(([, matches]) => matches(ad, adStats))?.[0] ?? 'Aktiv';
}

// Single source for the badge colour of each status label — both AdTable and
// AdCard derive the variant from here instead of re-deriving it inline (keeps
// label and colour in sync, per the status-consistency invariant).
const STATUS_VARIANTS: Record<AdStatusLabel, BadgeVariant> = {
  Wartet: 'info',
  Entwurf: 'muted',
  Reserviert: 'reserved',
  Verwaist: 'warning',
  Veraltet: 'warning',
  Unvollständig: 'warning',
  Inaktiv: 'danger',
  Abgelaufen: 'danger',
  'Läuft bald ab': 'warning',
  Geändert: 'info',
  Aktiv: 'success',
};

export function getStatusVariant(label: AdStatusLabel): BadgeVariant {
  return STATUS_VARIANTS[label];
}

/** Visible text of the status badge: the waiting label with the planned start time when one is known, otherwise the label itself. */
export function statusBadgeText(ad: Pick<AdListItem, 'queued_start_at'>, label: AdStatusLabel): string {
  const clock = label === 'Wartet' ? localClock(ad.queued_start_at) : null;
  return clock ? `${label} · ${clock}` : label;
}

/**
 * The catalog problem that a higher-ranked status hides („Entwurf“ that is also outdated): shown as a
 * second small badge so the Veraltet/Unvollständig filter result explains itself. Null when the primary
 * label already is the catalog status, or the ad has no catalog problem.
 */
export function catalogSecondaryLabel(ad: AdListItem, primary: AdStatusLabel): 'Veraltet' | 'Unvollständig' | null {
  if (primary === 'Veraltet' || primary === 'Unvollständig') return null;
  if (isOutdated(ad)) return 'Veraltet';
  return isIncomplete(ad) ? 'Unvollständig' : null;
}

/** Whether the bot's sync-status values decided this label (no own entry): the state for Reserviert/Aktiv, the end date for the expiry labels. */
function labelFromSyncStatus(ad: AdListItem, label: AdStatusLabel, adStats?: AdStatsEntry): boolean {
  const fallback = adStats ? undefined : syncStatusStats(ad);
  if (!fallback) return false;
  if (label === 'Reserviert') return fallback.state === 'paused';
  if (label === 'Aktiv') return fallback.state === 'active';
  if (label === 'Abgelaufen' || label === 'Läuft bald ab') return fallback.expires_at !== null;
  return false;
}

/** Tooltip of a waiting ad (list badge and editor header): a start time is only known for the next batch. */
export function waitingHint(ad: Pick<AdListItem, 'queued_start_at'>): string {
  const clock = localClock(ad.queued_start_at);
  return clock ? `In der Warteschlange. Startet um ${clock}, sobald im Zeitfenster Platz ist.` : 'In der Warteschlange. Startet nach den Anzeigen davor, sobald die Warteschlange weiterläuft.';
}

/**
 * Tooltip of the status badge: the catalog reasons (all of them when another status wins, so an outdated
 * „Entwurf“ still says why it is in the Veraltet filter), the reserved-title hint, and for a waiting ad when it starts.
 */
export function statusTitle(ad: AdListItem, label: AdStatusLabel, adStats?: AdStatsEntry): string | undefined {
  const issues = ad.catalog_issues ?? [];
  const relevant = label === 'Veraltet' ? issues.filter(isOutdatedIssue) : label === 'Unvollständig' ? issues.filter((i) => !isOutdatedIssue(i)) : issues;
  const fallback = labelFromSyncStatus(ad, label, adStats) ? SYNC_STATUS_HINT : undefined;
  const waiting = label === 'Wartet' ? waitingHint(ad) : undefined;
  const lines = [waiting, reservedTitleHint(ad, adStats), ...relevant.map(issueReason), fallback].filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : undefined;
}

/**
 * Whether the live "Inserat löschen" action applies: the ad has an id and is still on KA. Inactive ads (e.g. reserved)
 * count, as the bot deletes explicit IDs regardless of `active`. Uses raw fields, not getStatusLabel, because the label
 * resolves "Inaktiv" before "Verwaist".
 */
export function isLiveDeletable(ad: AdListItem): boolean {
  return !!ad.id && !ad.is_orphaned;
}
