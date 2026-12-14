import { feeStopsText } from '@/lib/ka/fee-check';
import { adsCount } from '@/lib/publish-queue-text';

type PaidAds = Parameters<typeof feeStopsText>[0];

/** The job-log line for ads left out of a publish because they cost money at Kleinanzeigen. */
export const paidSkippedLine = (paid: PaidAds): string =>
  `[Gebühren] ${adsCount(paid.length)} übersprungen – ${paid.length === 1 ? 'kostet' : 'kosten'} bei Kleinanzeigen Geld: ${feeStopsText(paid)}`;

/** The job-log line for a publish skipped because the general quota is full; says when it goes on. */
export const quotaSkippedLine = (used: number, limit: number, resumeAtPercent: number): string =>
  `[Kontingent] Übersprungen – ${used} von ${limit}, ${resumeAtPercent === 100 ? 'weiter sobald ein Platz frei ist' : `weiter ab ≤ ${resumeAtPercent} %`}`;
