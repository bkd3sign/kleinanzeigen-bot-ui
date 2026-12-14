import { NextResponse } from 'next/server';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { checkPublishQuota, publishTargets, quotaFullMessage, type Run } from '@/lib/stats/quota';
import { readPublishLimit } from '@/lib/publish-throttle/settings';
import { feeNoticesOf, feeStopsOf, feeStopsText } from '@/lib/ka/fee-check';
import type { FeeRequiredItem } from '@/types/fees';

/** What the user agreed to in the dialogs: each stop has its own consent. */
export interface PublishConsent { fees: boolean; quota: boolean }

/**
 * The money stops of every user-started publish (publish route, „Wiederholen“): first the fees (409 `fee_required` with the paid ads: a car from 30.000 € and
 * every ad Kleinanzeigen itself names as paid; local estimates are only GUI hints), then the shared general quota (409 `quota_full`). The try-anyway answer of a dialog
 * lets only its own stop through (`consent.fees`, `consent.quota`); the quota consent means the ads beyond the free slots are queued, not posted. Returns the job log lines and the overrides really used; `mayAskKleinanzeigen` is the caller's rate limit for live car questions.
 */
export async function publishGate(
  workspace: string,
  run: Run,
  consent: PublishConsent,
  listed?: ListedAd[],
  mayAskKleinanzeigen: () => boolean = () => true,
): Promise<{ stop: NextResponse } | { log?: string[]; overrode: PublishConsent }> {
  const log: string[] = [];
  const overrode: PublishConsent = { fees: false, quota: false };
  const catalog = loadCatAttrsData();
  if (catalog) {
    const ads = listed ?? buildAdList(workspace, { migrate: false }).ads;
    listed = ads;
    const targets = publishTargets(workspace, run, ads);
    const stops = feeStopsOf(targets, await feeNoticesOf(workspace, catalog, ads, targets, mayAskKleinanzeigen));
    if (stops.length > 0) {
      if (!consent.fees) {
        const fees: FeeRequiredItem[] = stops.map(({ ad, notice }) => ({
          file: ad.item.file, title: ad.item.title, price: notice.price, text: notice.text,
        }));
        return { stop: NextResponse.json({ error: 'fee_required', fees }, { status: 409 }) };
      }
      overrode.fees = true;
      log.push(`[Gebühren] übergangen – ${stops.length === 1 ? 'kostet' : 'kosten'} bei Kleinanzeigen Geld: ${feeStopsText(stops)}`);
    }
  } else {
    log.push('[Gebühren] nicht geprüft – Kategoriekatalog fehlt');
  }

  const quota = checkPublishQuota(workspace, run, listed);
  if (!quota.ok) {
    if (!consent.quota) {
      return {
        stop: NextResponse.json(
          { error: quota.code, bucket: quota.bucket, label: quota.label, used: quota.used, limit: quota.limit, free: quota.free, requested: quota.requested },
          { status: 409 },
        ),
      };
    }
    overrode.quota = true;
    if (readPublishLimit().enabled) {
      const waiting = Math.max(1, quota.requested - quota.free);
      log.push(`[Kontingent] ${quotaFullMessage(quota)} – ${waiting} ${waiting === 1 ? 'Anzeige wartet' : 'Anzeigen warten'} auf freie Plätze`);
    } else {
      log.push(`[Kontingent] übergangen – ${quotaFullMessage(quota)}, ${quota.requested} neue ${quota.requested === 1 ? 'Anzeige' : 'Anzeigen'} angefragt`);
    }
  }
  return log.length > 0 ? { log, overrode } : { overrode };
}
