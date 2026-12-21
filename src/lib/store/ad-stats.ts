import { dayKey, minutesIntoDay } from '@/lib/format-date';
import type { AdStatsEntry } from '@/types/stats';
import { chainIndex, type AdEvent } from './ad-stats-chains';
import { dayEntryOf, type AdRound, type CurrentAd, type CurrentDoc, type DayEntry } from './ad-stats-dataset';
import { dataset, type Dataset } from './dataset';
import type { PriceSuggestion } from '@/types/stats';
import { retentionCutoff } from './retention';
import { getSetting } from './settings';
import { adSpan } from './views/ad-stats';

// Writers of the `ad-stats` dataset. A sync writes only `current.json`; the finished day goes into its month file
// once, with the first write of a later day or when the daily cleanup closes it.

const queues = new Map<string, Promise<unknown>>();

/** Writes of one workspace run one after another, each on the data as it is when its turn comes. */
function exclusive<R>(ws: string, fn: () => Promise<R>): Promise<R> {
  const run = (queues.get(ws) ?? Promise.resolve()).then(fn);
  queues.set(ws, run.catch(() => undefined));
  return run;
}

type StatsDataset = Dataset<CurrentDoc, DayEntry>;

const statsDataset = (ws: string): StatsDataset => dataset<CurrentDoc, DayEntry>('ad-stats', ws);

export const emptyCurrent = (): CurrentDoc => ({ last_updated: '', day: '', ads: {} });

const monthOf = (day: string) => day.slice(0, 7);

/** Nothing of the history is written while `current.json` comes from a newer app version. */
function assertNotNewer(ds: StatsDataset): void {
  if (ds.newer()) throw new Error('current.json was written by a newer version; not writing');
}

/** Put the day `cur` stands for into its month file (once); a month that is over gets its summary. */
async function flushDay(ds: StatsDataset, cur: CurrentDoc, today: string): Promise<boolean> {
  const value = dayEntryOf(cur);
  if (!cur.day || cur.flushed_day === cur.day || Object.keys(value).length === 0) return false;
  await ds.upsert([{ at: cur.day, value }]);
  if (monthOf(cur.day) < monthOf(today)) await ds.summarize(monthOf(cur.day));
  return true;
}

/**
 * Drop the deleted ads whose last stored day is older than the "Anzeigen" period (their daily values expire at the
 * same time); the closed round in `ad-rounds` keeps their figures. Edits `ads` in place and returns the dropped ids.
 */
function dropExpiredAds(ws: string, ads: Record<string, CurrentAd>, now: Date): string[] {
  const cutoff = retentionCutoff('ads', now, {
    ads: getSetting<string>(ws, 'storage.retention.ads'),
    account: getSetting<string>(ws, 'storage.retention.account'),
  });
  if (!cutoff) return [];
  const cutoffDay = dayKey(cutoff);
  const dropped: string[] = [];
  for (const [id, ad] of Object.entries(ads)) {
    if (!ad.deleted_at) continue;
    const lastDay = ad.seen_day || dayKey(new Date(ad.deleted_at));
    if (lastDay >= cutoffDay) continue;
    delete ads[id];
    dropped.push(id);
  }
  return dropped;
}

/** Forget the price suggestions of ads that left `current.json`. */
async function dropPriceSuggestions(ws: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const ds = dataset<Record<string, PriceSuggestion>>('price-suggestions', ws);
  const cur = ds.read();
  if (!cur || !ids.some(id => id in cur)) return;
  await ds.update(prev => Object.fromEntries(Object.entries(prev ?? {}).filter(([id]) => !ids.includes(id))));
}

function warn(ws: string, err: unknown): false {
  console.warn(`[stats] ad history of ${ws} not written: ${err instanceof Error ? err.message : String(err)}`);
  return false;
}

// ─── Rounds and reposts ───────────────────────────────────────────────────────

const roundsOf = (ws: string) => dataset<AdRound[]>('ad-rounds', ws);
const eventsOf = (ws: string) => dataset<AdEvent[]>('ad-stats-events', ws);

/** The closing state of one id: its recorded span and last counters (the stored current state when no day was recorded). */
function closingRound(ws: string, id: number, chain: number, ad: CurrentAd | undefined, today: string): AdRound {
  const span = adSpan(ws, String(id));
  const last = span?.lastValues ?? (ad?.current ? { views: ad.current.views, watchlist: ad.current.watchlist, replies: ad.current.replies } : null);
  return {
    id,
    chain,
    start: span?.first ?? null,
    end: span?.last ?? today,
    ...(last ? { views: last.views, watchlist: last.watchlist, replies: last.replies } : {}),
  };
}

async function putRounds(ws: string, rounds: AdRound[]): Promise<void> {
  if (rounds.length === 0) return;
  await roundsOf(ws).update(cur => {
    const byId = new Map((cur ?? []).map(r => [r.id, r]));
    for (const r of rounds) byId.set(r.id, r);
    return [...byId.values()];
  });
}

/** Close the rounds of ids that vanished: each one stands alone unless the events chain it. */
async function closeRounds(ws: string, closed: { id: number; ad: CurrentAd }[], today: string): Promise<void> {
  if (closed.length === 0) return;
  const index = chainIndex(eventsOf(ws).read() ?? []);
  await putRounds(ws, closed.map(c => closingRound(ws, c.id, index.chainOf(c.id), c.ad, today)));
  // The round holds the figures now: the ad keeps only what the views of gone ads need.
  const ids = new Set(closed.map(c => String(c.id)));
  await writeIfChanged(ws, doc => {
    for (const id of ids) {
      const ad = doc.ads[id];
      if (!ad?.deleted_at) continue;
      const c = ad.current;
      ad.last_title = ad.last_title ?? c.title;
      ad.current = { views: c.views, watchlist: c.watchlist, replies: c.replies, state: c.state, expires_at: c.expires_at, activated_at: c.activated_at };
    }
    return true;
  });
}

/** An id that is listed again is no longer a closed round, unless it was reposted. */
async function reopenRounds(ws: string, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const reposted = new Set((eventsOf(ws).read() ?? []).map(e => e.from));
  const gone = new Set(ids.filter(id => !reposted.has(id)));
  if (gone.size === 0 || !(roundsOf(ws).read() ?? []).some(r => gone.has(r.id))) return;
  await roundsOf(ws).update(cur => (cur ?? []).filter(r => !gone.has(r.id)));
}

/**
 * The old ad `from` was published again as `to`: store the event and the closing round of `from`. A pair that is
 * already stored (the bot's log line and the download both report it) is not written twice. True when written.
 */
export function recordRepost(ws: string, from: number, to: number, now: Date = new Date()): Promise<boolean> {
  return exclusive(ws, async () => {
    if (from === to) return false;
    const events = eventsOf(ws).read() ?? [];
    if (events.some(e => e.from === from && e.to === to)) return false;
    const round = chainIndex(events).roundOf(from) + 1;
    const next = [...events, { at: now.toISOString(), from, to, round }];
    await eventsOf(ws).write(next);
    await putRounds(ws, [closingRound(ws, from, chainIndex(next).chainOf(from), statsDataset(ws).read()?.ads[String(from)], dayKey(now))]);
    return true;
  }).catch(err => warn(ws, err));
}

// ─── Sync and state changes ───────────────────────────────────────────────────

/**
 * Store one complete sync: the listed ads replace the current state, ads that are no longer listed are marked deleted
 * (their daily values and last title stay). The day that was current before is flushed into its month file when this
 * sync is on a later day. Quota and price recommendations have their own datasets.
 */
export function recordSync(ws: string, ads: { id: number; entry: AdStatsEntry }[], now: Date = new Date()): Promise<boolean> {
  return exclusive(ws, async () => {
    const ds = statsDataset(ws);
    assertNotNewer(ds);
    const day = dayKey(now);
    const stamp = now.toISOString();
    const before = ds.read();
    if (before && before.day !== day) await flushDay(ds, before, day);

    const closed: { id: number; ad: CurrentAd }[] = [];
    const returned: number[] = [];
    let expired: string[] = [];
    await ds.update(prev => {
      const base = prev ?? emptyCurrent();
      const next: Record<string, CurrentAd> = {};
      for (const { id, entry } of ads) {
        const existing = base.ads[String(id)];
        if (existing?.deleted_at) returned.push(id);
        const { deleted_at: _deleted, seen_day: _seen, ...rest } = existing ?? ({} as CurrentAd);
        next[String(id)] = { ...rest, current: entry, ...(entry.title ? { last_title: entry.title } : {}) };
      }
      for (const [id, rec] of Object.entries(base.ads)) {
        if (id in next) continue;
        if (rec.deleted_at) {
          next[id] = rec;
          continue;
        }
        next[id] = { ...rec, deleted_at: stamp, seen_day: rec.seen_day ?? base.day };
        closed.push({ id: Number(id), ad: rec });
      }
      expired = dropExpiredAds(ws, next, now);
      return { last_updated: stamp, day, at: minutesIntoDay(now), ads: next };
    });
    await dropPriceSuggestions(ws, expired);
    await closeRounds(ws, closed, day);
    await reopenRounds(ws, returned);
    return true;
  }).catch(err => warn(ws, err));
}

/** Write a changed copy of the stored current state; `change` returns false to skip the write. */
async function writeIfChanged(ws: string, change: (doc: CurrentDoc) => boolean): Promise<boolean> {
  const ds = statsDataset(ws);
  const doc = structuredClone(ds.read() ?? emptyCurrent());
  if (!change(doc)) return false;
  await ds.write(doc);
  return true;
}

/**
 * Change the stored current state in place (ad states). `change` edits a copy;
 * returning `false` skips the write. Resolves to whether something was written.
 */
export function updateStatsCurrent(ws: string, change: (doc: CurrentDoc) => boolean | void): Promise<boolean> {
  return exclusive(ws, () => writeIfChanged(ws, doc => change(doc) !== false)).catch(err => warn(ws, err));
}

/** Mark ads deleted (a delete run confirmed it): their daily values and last title stay, they drop out of the online state. */
export function markStatsDeleted(ws: string, ids: number[]): Promise<void> {
  const closed: { id: number; ad: CurrentAd }[] = [];
  return exclusive(ws, async () => {
    const stamp = new Date().toISOString();
    const changed = await writeIfChanged(ws, doc => {
      for (const id of ids) {
        const ad = doc.ads[String(id)];
        if (!ad || ad.deleted_at) continue;
        closed.push({ id, ad: { ...ad } });
        ad.deleted_at = stamp;
        ad.seen_day = ad.seen_day ?? doc.day;
      }
      return closed.length > 0;
    });
    if (changed) await closeRounds(ws, closed, dayKey(new Date()));
  }).catch(err => void warn(ws, err));
}

/**
 * Close the day that is over without waiting for the next sync: its values go into the month file, and every month
 * before the current one gets its summary. Safe to run any time; resolves to what was written.
 */
export function closeStatsDay(ws: string, now: Date = new Date()): Promise<{ flushed: boolean; summarized: number }> {
  return exclusive(ws, async () => {
    const ds = statsDataset(ws);
    assertNotNewer(ds);
    const today = dayKey(now);
    const cur = ds.read();
    let flushed = false;
    if (cur && cur.day && cur.day < today && (await flushDay(ds, cur, today))) {
      await ds.write({ ...cur, flushed_day: cur.day });
      flushed = true;
    }
    let expired: string[] = [];
    await writeIfChanged(ws, doc => {
      expired = dropExpiredAds(ws, doc.ads, now);
      return expired.length > 0;
    });
    await dropPriceSuggestions(ws, expired);
    let summarized = 0;
    for (const month of ds.months()) {
      if (month >= monthOf(today) || ds.summaryOf(month) !== null) continue;
      await ds.summarize(month);
      summarized++;
    }
    return { flushed, summarized };
  }).catch(err => {
    warn(ws, err);
    return { flushed: false, summarized: 0 };
  });
}
