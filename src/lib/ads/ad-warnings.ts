// Texts of what an ad costs or lacks, shared by the ad list (triangle tooltip) and the ad form (notice + footer).
// Pure: the fee notice itself comes from `fee-rules.ts` / `/api/ads/fee-check`.

import type { FeeNotice } from '@/lib/ads/fee-rules';
import { issueReason } from '@/lib/ads/catalog-check';
import type { CatalogIssue } from '@/types/catalog';

/** „Kostet bei Kleinanzeigen 9,99 €“ (one line, list tooltip). */
export function feeLine(notice: Pick<FeeNotice, 'price'>): string {
  return notice.price ? `Kostet bei Kleinanzeigen ${notice.price}` : 'Kostet bei Kleinanzeigen Geld';
}

/** One line per reason the triangle stands for: the fee first, then every known catalog issue. */
export function adWarningLines(fee: FeeNotice | null | undefined, issues: CatalogIssue[] | null | undefined): string[] {
  const lines: string[] = [];
  if (fee) lines.push(feeLine(fee));
  for (const issue of issues ?? []) {
    const line = issueReason(issue);
    if (!lines.includes(line)) lines.push(line);
  }
  return lines;
}

/** Headline of the form notice; an online ad whose category was changed gets the category-change wording. */
export function feeHeadline(notice: Pick<FeeNotice, 'price'>, categoryChange = false): string {
  if (categoryChange) return notice.price ? `Kategoriewechsel: kostet bei Kleinanzeigen ${notice.price}` : 'Kategoriewechsel: kostet bei Kleinanzeigen Geld';
  return notice.price ? `Diese Anzeige kostet bei Kleinanzeigen ${notice.price}` : 'Diese Anzeige kostet bei Kleinanzeigen Geld';
}

/** What the bot cannot do about a fee. A category change of an online ad goes through „Aktualisieren“. */
export const feeBotCannotPay = (categoryChange = false): string =>
  `Der Bot kann nicht bezahlen – beim ${categoryChange ? 'Aktualisieren oder Veröffentlichen' : 'Veröffentlichen'} würde sie scheitern. Speichern geht trotzdem.`;

/** Where the notice comes from, as the small line under it. */
export function feeSourceLine(notice: Pick<FeeNotice, 'source' | 'approximate'>): string {
  if (notice.source === 'ka') return 'Antwort von Kleinanzeigen';
  if (notice.source === 'help') return 'Laut Kleinanzeigen-Hilfe';
  return notice.approximate ? 'Laut Kleinanzeigen, geschätzt aus deinen Anzeigen' : 'Laut Kleinanzeigen';
}

/** One line above the publish buttons. */
export function feeFooterLine(notice: Pick<FeeNotice, 'price'>): string {
  return notice.price ? `Kostet bei Kleinanzeigen ${notice.price} – der Bot kann nicht bezahlen.` : 'Kostet bei Kleinanzeigen Geld – der Bot kann nicht bezahlen.';
}

/** The form shows a notice for every fee except a full goods quota (the quota hint covers that one). */
export function showsFeeNotice(notice: FeeNotice | null | undefined): notice is FeeNotice {
  return !!notice && notice.reason !== 'quota-full';
}

export interface FeeFormInput {
  /** Only a form with publish buttons shows fees (a template never posts anything). */
  enabled: boolean;
  /** The ad is online (has a Kleinanzeigen ID). */
  isPublished: boolean;
  /** Category as typed now and as saved. */
  category: string;
  savedCategory: string;
  /** The edited ad's file; a new ad has none. */
  adFile?: string;
  /** Answer of the live check for the typed category and price. */
  answer: FeeNotice | null;
  /** Files a publish would post anew (`GET /api/ads/fees`). */
  targets: string[];
}

export interface FeeFormState {
  /** The notice at the top of the form: only for an ad that would really be posted anew. */
  notice: FeeNotice | null;
  /** The line above the publish buttons: „Erneut veröffentlichen“ always posts anew, so any fee counts. */
  footer: FeeNotice | null;
  /** An online ad moved to another category (the notice uses the category-change wording). */
  categoryChange: boolean;
}

/**
 * What the ad form shows about fees. A published ad gets the top notice only when it would be posted anew: moved to
 * another category, or in the publish targets (due for republishing, not online) — the saved version's own notice does
 * not matter, the answer is for the values typed now. The footer needs no such condition.
 */
export function feeFormState({ enabled, isPublished, category, savedCategory, adFile, answer, targets }: FeeFormInput): FeeFormState {
  const fee = enabled && showsFeeNotice(answer) ? answer : null;
  const categoryChange = enabled && isPublished && category !== savedCategory;
  const postsAnew = !isPublished || categoryChange || (!!adFile && targets.includes(adFile));
  return { notice: postsAnew ? fee : null, footer: fee, categoryChange };
}
