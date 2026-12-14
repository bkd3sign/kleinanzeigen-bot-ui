export interface QueueEntry {
  file: string;
  kind: 'due' | 'new';
  expiresOn?: string;
  enqueuedAt: string;
  feesConfirmed: boolean;
  /** Counts against the general Kleinanzeigen fee set; the quota brake ignores entries outside it. */
  inGeneralQuota: boolean;
  /** The keep-old choice of the request: the batch runs with `--keep-old`. */
  keepOld: boolean;
  source: 'schedule' | 'manual';
  /** How often the bot rejected this ad in a finished run (the ad itself, not the account); the third drops it from the queue. */
  rejections?: number;
  /** The Kleinanzeigen id of the ad when it was queued (a due republication). The bot renames the files of a republished ad, so this id finds them again in the run's log. */
  adId?: number;
}

export interface QueueStop {
  reason: 'captcha' | 'quota' | 'cancelled' | 'failed';
  /** Only for `failed`: the bot needs the user to log in, Kleinanzeigen asks for a payment, or several runs in a row posted nothing. */
  detail?: 'login' | 'payment' | 'failures';
  since: string;
  used?: number;
  limit?: number;
  /** Only for `captcha`: no automatic resume follows (the account was already resumed once after a captcha); only the user or the admin lifts it. */
  final?: true;
}

export interface QueueState {
  entries: QueueEntry[];
  stop?: QueueStop;
  reserved: string[];
  /** The entries of the reserved files as they were queued (keep-old and fee consent), so a returning file keeps them. Only files that are still reserved. */
  reservedEntries?: QueueEntry[];
  /** When the running batch took its first reserved file; a restart settles the files published since then. */
  reservedAt?: string;
  /** Runs in a row that posted nothing; resets with the first published ad and when a stop is set. */
  failures?: number;
  /** The admin's pause-all: holds this account like a stop but only the admin lifts it (not resume, not a lifted captcha). */
  adminPaused?: { since: string };
  /** Shared scope: set on every account when one account hits a captcha; holds this account like a stop until its own user (or the admin) resumes it. `source` is the account that hit it. `final`: no automatic resume. */
  captchaHold?: { since: string; source: string; final?: true };
  /** The account's one automatic captcha resume has been used; the next captcha stops it for good. Reset by the user's or the admin's resume. */
  captchaAutoResumed?: true;
}

export interface PublishedRecord {
  at: string;
  /** Absolute workspace path, the string `getUserWorkspace` returns. */
  workspace: string;
  count: number;
}
