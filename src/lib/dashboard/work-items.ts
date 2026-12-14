import { isIncomplete, isOutdated, isOutdatedIssue, issueReason } from '@/lib/ads/catalog-check';
import { SHIPPING_REVIEW_LABEL, shippingReviewHint, isExpired, isExpiringSoon, statsFor } from '@/lib/ads/status';
import { adValue } from '@/lib/dashboard/category-value';
import { isAboveSuggestion, priceGapPercent } from '@/lib/dashboard/price-gap';
import { formatEuro, formatSignedPercent } from '@/lib/format-number';
import type { BadgeVariant } from '@/components/ui';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

export interface WorkHint {
  /** Short problem name, also the badge text of the status it mirrors (orphaned, outdated …). */
  label: string;
  /** What to do about it: the chip on the row. */
  action: string;
  variant: BadgeVariant;
  /** One sentence for the tooltip. */
  detail: string;
}

export interface WorkItem {
  ad: AdListItem;
  /** Most urgent first. */
  hints: WorkHint[];
}

const hint = (label: string, action: string, variant: BadgeVariant, detail: string): WorkHint => ({ label, action, variant, detail });

const OVER_SUGGESTION_LABEL = 'Preis über Vorschlag';

/** Urgency of the hints: the first one an ad has is its main hint. */
const HINT_ORDER = ['Verwaist', 'Abgelaufen', 'Veraltet', 'Unvollständig', 'Keine Bilder', 'Keine Beschreibung', 'Läuft bald ab', 'Inaktiv', SHIPPING_REVIEW_LABEL, 'Preis am Minimum', OVER_SUGGESTION_LABEL, 'Zu verschenken'];
const rankOf = (h: WorkHint) => HINT_ORDER.indexOf(h.label);

/** The things to do about one ad, most urgent first; empty when the ad needs nothing. */
export function hintsFor(ad: AdListItem, statsData?: StatsResponse): WorkHint[] {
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
  const suggestion = online ? statsFor(ad, statsData)?.price_suggestion : undefined;
  const gap = suggestion ? priceGapPercent(adValue(ad), suggestion.recommended) : null;
  if (suggestion && gap !== null && isAboveSuggestion(gap)) {
    hints.push(hint(OVER_SUGGESTION_LABEL, 'Preis', 'warning', `Der Preis liegt ${formatSignedPercent(gap)} über dem Vorschlag von Kleinanzeigen (${formatEuro(suggestion.recommended)}).`));
  }
  if (ad.price_type === 'GIVE_AWAY') hints.push(hint('Zu verschenken', 'Preis', 'muted', 'Die Anzeige wird verschenkt.'));
  return hints.sort((a, b) => rankOf(a) - rankOf(b));
}

/** Ads that need something: the ones with the most urgent main hint first, then by title. */
export function workItems(ads: readonly AdListItem[], statsData?: StatsResponse): WorkItem[] {
  return ads
    .map((ad) => ({ ad, hints: hintsFor(ad, statsData) }))
    .filter((item) => item.hints.length > 0)
    .sort((a, b) => rankOf(a.hints[0]) - rankOf(b.hints[0]) || (a.ad.title || '').localeCompare(b.ad.title || '', 'de'));
}
