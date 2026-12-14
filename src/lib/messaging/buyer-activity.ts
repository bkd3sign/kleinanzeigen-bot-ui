import { listConversations } from '@/lib/messaging/gateway';

/** The state of the answer: a busy session is not "no buyers", and neither is a refusal. */
export type BuyerActivityState = 'ok' | 'waiting' | 'unavailable';

/** When buyers write: the conversation times, as far as the session reached. */
export interface BuyerActivity {
  state: BuyerActivityState;
  /** Raw receivedDate strings; the browser puts them into the user's weekday and hour. */
  receivedDates: string[];
  /** Number of conversations behind the times (each contributes its last buyer message). */
  total: number;
  /** The listing was longer than the page cap: only the most recent conversations count. */
  capped: boolean;
  fetchedAt: string;
}

/** How long a collected aggregate is served before the next run refreshes it. */
export const ACTIVITY_TTL_MS = 15 * 60 * 1000;
/** Page cap: the recent conversations carry the answer; old ones move nothing. */
export const ACTIVITY_PAGE_CAP = 8;
/** Conversation listings count 25 per page. */
const PAGE_SIZE = 25;

interface Entry { activity: BuyerActivity; at: number }

/** One aggregate per workspace, in memory only: nothing about buyers is written to disk. */
const store = new Map<string, Entry>();
/** One collection per workspace at a time; parallel callers share the same run. */
const running = new Map<string, Promise<BuyerActivity>>();

const empty = (state: BuyerActivityState): BuyerActivity => ({ state, receivedDates: [], total: 0, capped: false, fetchedAt: '' });

function isFresh(entry: Entry | undefined): boolean {
  return entry !== undefined && Date.now() - entry.at < ACTIVITY_TTL_MS;
}

/**
 * When buyers write: the last message time of every conversation whose last message came from the
 * buyer, as raw timestamps (no texts, no names; the browser turns them into weekday and hour in
 * the user's own zone). The listing carries `receivedDate` and `boundness`, so one page run
 * answers without reading a single thread. Served from memory; parallel callers share one run,
 * a busy or refused session keeps the last answer and says which state it is in.
 */
export async function buyerActivity(workspace: string): Promise<BuyerActivity> {
  const cached = store.get(workspace);
  if (cached && isFresh(cached)) return cached.activity;
  const inFlight = running.get(workspace);
  if (inFlight) return inFlight;

  const run = (async (): Promise<BuyerActivity> => {
    const receivedDates: string[] = [];
    let numFound = 0;
    let capped = false;
    let page = 0;
    do {
      const list = await listConversations(workspace, page, PAGE_SIZE);
      const conversations = list.conversations ?? [];
      numFound = list._meta?.numFound ?? conversations.length;
      for (const conv of conversations) {
        // The user's own sales conversations only: where they are the seller and the buyer wrote last
        if (conv.boundness === 'INBOUND' && conv.role === 'Seller') receivedDates.push(conv.receivedDate);
      }
      page += 1;
      capped = page >= ACTIVITY_PAGE_CAP && page * PAGE_SIZE < numFound;
    } while (page * PAGE_SIZE < numFound && page < ACTIVITY_PAGE_CAP);
    const activity: BuyerActivity = { state: 'ok', receivedDates, total: receivedDates.length, capped, fetchedAt: new Date().toISOString() };
    store.set(workspace, { activity, at: Date.now() });
    return activity;
  })().catch(() => {
    // A busy or refused session keeps the last aggregate standing, with its honest state
    const previous = store.get(workspace);
    return previous ? previous.activity : empty('unavailable');
  }).finally(() => {
    running.delete(workspace);
  });

  running.set(workspace, run);
  return run;
}
