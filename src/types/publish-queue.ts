import type { QueueStop } from '@/types/publish-throttle';

export type QueueWaitReason = 'captcha' | 'quota' | 'limit' | 'cancelled' | 'failed';

/** Answer of `GET /api/publish-queue`: the own queue as the notice shows it. */
export interface PublishQueueState {
  /** The admin's master switch of the publish protection; while off nothing waits or is stopped. */
  enabled: boolean;
  waiting: number;
  next_start_at?: string;
  wait_reason?: QueueWaitReason;
  stop?: QueueStop;
  /** While a captcha pause runs: when it ends on its own (ISO). */
  auto_resume_at?: string;
  /** Set while the admin's pause-all holds this account; only the admin lifts it. */
  admin_paused?: { since: string };
  /** Number of accounts (only while `admin_paused` is set): with several, the admin's resume lifts the pause of all. */
  accounts?: number;
  /** Null while nothing waits and nothing is stopped (the numbers are not read then). */
  quota?: {
    used: number | null;
    limit: number | null;
    /** Free slots of the general quota; null while the numbers are unknown or stale. */
    free: number | null;
    checked_at: string | null;
    resume_at_percent: number;
  } | null;
  entries: { file: string; start_at?: string }[];
}

/** State of an account's publish jobs in the admin overview. */
export type RunState = 'running' | 'queued' | 'mfa';

/** Answer of `GET /api/admin/publish-queues`: counts and times only. */
export interface PublishQueueAccount {
  user: string;
  user_id: string | null;
  waiting: number;
  /** Slots this account holds in the window (published plus reserved files); absent without a limit. */
  window_used?: number;
  /** Reserved files of the account's batch. */
  running_count?: number;
  /** What its publish jobs do: running, waiting in the bot queue, or waiting for the MFA code. */
  run_state?: RunState;
  next_start_at?: string;
  stop?: QueueStop['reason'];
  stop_detail?: QueueStop['detail'];
  /** The admin paused this account; resume of the account lifts it. */
  admin_paused?: boolean;
  /** When the pending automatic captcha resume happens (ISO). */
  captcha_resume_at?: string;
  /** The account's general Kleinanzeigen quota; absent while unknown or stale. */
  quota?: { used: number; limit: number };
}

export interface PublishQueuesOverviewData {
  accounts: PublishQueueAccount[];
  scope: 'shared' | 'account';
  /** Ads per window; null = no limit. */
  per_window: number | null;
  window_hours: number;
  /** Shared scope with a limit only: slots used and, when full, when the next one frees. */
  window?: { used: number; limit: number; free_at?: string };
}
