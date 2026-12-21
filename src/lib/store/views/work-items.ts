import { isIncomplete, isOutdated, isOutdatedIssue, issueReason } from '@/lib/ads/catalog-check';
import { SHIPPING_REVIEW_LABEL, shippingReviewHint, isExpired, isExpiringSoon, statsFor } from '@/lib/ads/status';
import { adValue } from '@/lib/dashboard/category-value';
import { adPerformance } from '@/lib/dashboard/ad-performance';
import { percentile } from '@/lib/dashboard/price-views';
import { isAboveSuggestion, priceGapOf } from '@/lib/dashboard/price-gap';
import { formatDecimal1, formatEuro, formatPercent1, formatSignedPercent } from '@/lib/format-number';
import type { BadgeVariant } from '@/components/ui';
import type { AdListItem } from '@/types/ad';
import type { CurrentStats } from '@/types/stats';

export interface WorkHint {
  /** Short problem name, also the badge text of the status it mirrors (orphaned, outdated …). */
  label: string;
  /** What to do about it: the chip on the row. */
  action: string;
  variant: BadgeVariant;
  /** One sentence for the tooltip. */
  detail: string;
  /** The measured figure behind a performance hint, shown next to the label. */
  figure?: string;
}

/** Account-wide reference values the performance hints compare one ad against. */
export interface PerformanceBenchmark {
  /** Median views per day. */
  viewsPerDay: number;
  /** Watchlist share of all views in percent. */
  watchRate: number;
  /** Message share of all views in percent. */
  replyRate: number;
}

export interface WorkItem {
  ad: AdListItem;
  /** Most urgent first. */
  hints: WorkHint[];
}

const hint = (label: string, action: string, variant: BadgeVariant, detail: string, figure?: string): WorkHint => (figure ? { label, action, variant, detail, figure } : { label, action, variant, detail });

const OVER_SUGGESTION_LABEL = 'Preis über Vorschlag';
const RARELY_SEEN_LABEL = 'Kaum gesehen';
const RARELY_WATCHED_LABEL = 'Kaum gemerkt';
const NO_INQUIRIES_LABEL = 'Keine Anfragen';

/** Days online before an ad's figures count. */
const MIN_DAYS = 7;
/** Views an ad needs before its watch and reply rates count. */
const MIN_VIEWS = 50;
/** Ads the benchmark needs before any performance hint shows. */
const MIN_BENCHMARK_ADS = 3;
/** Fewer photos than this make photos the fix for a rarely watched ad. */
const FEW_IMAGES = 3;

/** Reference values over the online ads with enough days; null with too few of them. */
export function performanceBenchmark(ads: readonly AdListItem[], statsData: CurrentStats | undefined, now: number = Date.now()): PerformanceBenchmark | null {
  let views = 0;
  let watchlist = 0;
  let replies = 0;
  const perDay: number[] = [];
  for (const ad of ads) {
    if (!ad.id || ad.is_orphaned || ad.active === false) continue;
    const stats = statsFor(ad, statsData);
    const perf = adPerformance(ad, statsData, now);
    if (!stats || perf.days === null || perf.days < MIN_DAYS || perf.viewsPerDay === null) continue;
    views += stats.views;
    watchlist += stats.watchlist ?? 0;
    replies += stats.replies ?? 0;
    perDay.push(perf.viewsPerDay);
  }
  if (perDay.length < MIN_BENCHMARK_ADS || views === 0) return null;
  return {
    viewsPerDay: percentile(perDay.sort((a, b) => a - b), 0.5),
    watchRate: (watchlist / views) * 100,
    replyRate: (replies / views) * 100,
  };
}

/** Where an online ad loses buyers compared with the account: unseen, seen but not watched, watched but not asked about. */
function performanceHint(ad: AdListItem, statsData: CurrentStats | undefined, bench: PerformanceBenchmark): WorkHint | null {
  const perf = adPerformance(ad, statsData);
  if (perf.days === null || perf.days < MIN_DAYS || perf.viewsPerDay === null) return null;
  if (perf.viewsPerDay < bench.viewsPerDay / 4) {
    return hint(RARELY_SEEN_LABEL, 'Titel', 'warning',
      `${formatDecimal1(perf.viewsPerDay)} Aufrufe pro Tag bei Ø ${formatDecimal1(bench.viewsPerDay)}. Titel und Kategorie bestimmen, wer sie findet.`,
      `${formatDecimal1(perf.viewsPerDay)} Aufrufe/Tag`);
  }
  const views = statsFor(ad, statsData)?.views ?? 0;
  if (views < MIN_VIEWS || perf.watchRate === null || perf.replyRate === null) return null;
  if (perf.watchRate < bench.watchRate / 2) {
    return hint(RARELY_WATCHED_LABEL, (ad.images ?? 0) < FEW_IMAGES ? 'Bilder' : 'Titel', 'warning',
      `Viele Aufrufe, aber Merkrate ${formatPercent1(perf.watchRate)} bei Ø ${formatPercent1(bench.watchRate)}. Erstes Bild und Titel entscheiden, ob jemand sie merkt.`,
      `Merkrate ${formatPercent1(perf.watchRate)}`);
  }
  if (perf.replyRate < bench.replyRate / 2) {
    return hint(NO_INQUIRIES_LABEL, 'Preis', 'warning',
      `Gesehen und gemerkt, aber Anfragequote ${formatPercent1(perf.replyRate)} bei Ø ${formatPercent1(bench.replyRate)}. Preis oder Beschreibung prüfen.`,
      `Anfragequote ${formatPercent1(perf.replyRate)}`);
  }
  return null;
}

/** Urgency of the hints: the first one an ad has is its main hint. */
const HINT_ORDER = ['Verwaist', 'Abgelaufen', 'Veraltet', 'Unvollständig', 'Keine Bilder', 'Keine Beschreibung', 'Läuft bald ab', 'Inaktiv', SHIPPING_REVIEW_LABEL, 'Preis am Minimum', OVER_SUGGESTION_LABEL, RARELY_SEEN_LABEL, RARELY_WATCHED_LABEL, NO_INQUIRIES_LABEL, 'Zu verschenken'];
const rankOf = (h: WorkHint) => HINT_ORDER.indexOf(h.label);

/** The things to do about one ad, most urgent first; empty when the ad needs nothing. Performance hints need a benchmark. */
export function hintsFor(ad: AdListItem, statsData?: CurrentStats, bench?: PerformanceBenchmark | null): WorkHint[] {
  const hints: WorkHint[] = [];
  const isDraft = !ad.id && !ad.is_archived;
  const online = !!ad.id && !ad.is_orphaned;

  if (ad.is_orphaned) hints.push(hint('Verwaist', 'Prüfen', 'warning', 'Die Anzeige ist bei Kleinanzeigen nicht mehr online.'));
  if (isOutdated(ad)) {
    const reason = ad.catalog_issues?.find(isOutdatedIssue);
    hints.push(hint('Veraltet', 'Prüfen', 'warning', reason ? issueReason(reason) : 'Kategorie oder Angaben passen nicht mehr zum Katalog.'));
  } else if (isIncomplete(ad)) {
    const reason = ad.catalog_issues?.find((i) => !isOutdatedIssue(i));
    hints.push(hint('Unvollständig', 'Ergänzen', 'warning', reason ? issueReason(reason) : 'Ein Pflichtfeld ist leer.'));
  }
  if (ad.images === 0) hints.push(hint('Keine Bilder', 'Bilder', 'warning', 'Die Anzeige hat kein Bild.'));
  if (ad.has_description === false) hints.push(hint('Keine Beschreibung', 'Text', 'warning', 'Die Anzeige hat keine Beschreibung.'));
  if (online && ad.active !== false) {
    const adStats = statsFor(ad, statsData);
    if (isExpired(ad, adStats)) hints.push(hint('Abgelaufen', 'Verlängern', 'danger', 'Das Enddatum bei Kleinanzeigen ist erreicht.'));
    else if (isExpiringSoon(ad, adStats)) hints.push(hint('Läuft bald ab', 'Verlängern', 'warning', 'Das Enddatum bei Kleinanzeigen ist in Sicht.'));
  }
  if (!isDraft && !ad.is_orphaned && (ad.active === false || ad.is_archived)) hints.push(hint('Inaktiv', 'Aktivieren', 'danger', 'Die Anzeige ist inaktiv und wird nicht veröffentlicht.'));
  const shippingHint = shippingReviewHint(ad);
  if (shippingHint) hints.push(hint(SHIPPING_REVIEW_LABEL, 'Prüfen', 'info', shippingHint));
  const apr = ad.auto_price_reduction;
  if (apr?.enabled) {
    const value = adValue(ad);
    if (value > 0 && value <= (apr.min_price ?? 0)) hints.push(hint('Preis am Minimum', 'Preis', 'warning', 'Der Mindestpreis der automatischen Preissenkung ist erreicht.'));
  }
  const over = online ? priceGapOf(ad, statsFor(ad, statsData)?.price_suggestion) : null;
  if (over && isAboveSuggestion(over.gap)) {
    hints.push(hint(OVER_SUGGESTION_LABEL, 'Preis', 'warning', `Der Preis liegt ${formatSignedPercent(over.gap)} über dem Vorschlag von Kleinanzeigen (${formatEuro(over.suggestion.recommended)}).`));
  }
  if (bench && online && ad.active !== false) {
    const perfHint = performanceHint(ad, statsData, bench);
    if (perfHint) hints.push(perfHint);
  }
  if (ad.price_type === 'GIVE_AWAY') hints.push(hint('Zu verschenken', 'Preis', 'muted', 'Die Anzeige wird verschenkt.'));
  return hints.sort((a, b) => rankOf(a) - rankOf(b));
}

/** Ads that need something: the ones with the most urgent main hint first, then by title. */
export function workItems(ads: readonly AdListItem[], statsData?: CurrentStats): WorkItem[] {
  const bench = performanceBenchmark(ads, statsData);
  return ads
    .map((ad) => ({ ad, hints: hintsFor(ad, statsData, bench) }))
    .filter((item) => item.hints.length > 0)
    .sort((a, b) => rankOf(a.hints[0]) - rankOf(b.hints[0]) || (a.ad.title || '').localeCompare(b.ad.title || '', 'de'));
}
