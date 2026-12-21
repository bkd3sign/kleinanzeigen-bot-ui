export type JobStatus = 'queued' | 'running' | 'completed' | 'completed_with_errors' | 'failed' | 'mfa_required' | 'login_required' | 'waiting_for_user' | 'skipped';

export interface Job {
  job_id: string;
  command: string;
  status: JobStatus;
  started_at: string;
  finished_at?: string;
  exit_code?: number;
  output: string;
  last_output_at?: string;
  user_id: string;
  // Display-only: current email resolved from the frozen workspace id.
  // Server-set in API responses; user_id stays the stable internal key.
  user_label?: string;
  workspace: string;
  mfa_required?: boolean;
  // Publish queue, protection off: the job's reserved ads were freed when its MFA wait began; whoever holds them now is another batch.
  reservation_released?: boolean;
  // Bot paused at a login/CAPTCHA wall and waits for the user to act in the VNC browser
  // (pause_on_login_detection_failure + PTY). Resumed by writing to stdin. Suspends the watchdog.
  waiting_for_user?: boolean;
  // Why a waiting_for_user job paused: 'payment' = Kleinanzeigen's order form (the bot never pays; the user may pay in the VNC
  // browser or cancel). Absent = login/CAPTCHA wall. Cleared on resume and when the run ends.
  pause_reason?: 'payment';
  // Force this run visible (own browser on the VNC display or a desktop window, PTY + pause),
  // regardless of the configured mode. Set on the AUTO retry after a headless rejection and while
  // AUTO learned to start visible, so the user can sign in live; a normal AUTO job stays headless.
  force_visible?: boolean;
  cdp_port?: number;
  queue_position?: number;
  scheduled_by?: string;
  // Delayed profile-lock recovery: how many times this job was auto-re-queued after a browser
  // profile-lock failure, and the ISO time the next automatic attempt is scheduled for (while
  // the job sits in 'queued' waiting out the delay, outside the live queue).
  retry_count?: number;
  retry_at?: string;
  // "Mögliche Ursache" hints for a run that did not complete (lib/bot/diagnostics), set when it ends.
  hints?: string[];
  // Ads the bot skipped in this run, each with its likely cause (lib/bot/ad-issues), set when it ends.
  ad_issues?: AdIssue[];
  // Where the current run's output starts in `output`: lines written before the run (retry
  // banners, cleanup notes) stay visible on top, but status detection reads only this run.
  run_output_start?: number;
  // Partial publish: the ad files (workspace-relative) this job publishes, set server-side from the validated
  // `files` of POST /api/bot/publish. The runner puts exactly these into the run's `ad_files`; a repeat keeps them.
  files?: string[];
  // Lines written to the top of the job log before the run (e.g. the note that the quota override was used). The queue's in-place
  // browser retry resets `output` and writes them back, so they survive a retry.
  start_log?: string;
  // The user sent the publish with the quota dialog's queue-the-rest (`ignore_quota`). A repeat of the job keeps it.
  // (The fee override `ignore_fees` lives only in the request: it is never stored on a job.)
  ignore_quota?: boolean;
  // `fields` runs: whether the post-job hook could read and store the category fields (unset until the hook ran).
  fields_saved?: boolean;
  // Publish runs: old ads the bot kept online because their replacement was not confirmed active yet (set when the run ends).
  retained_old_ads?: RetainedOldAd[];
}

/** An old ad a republish kept online until its replacement is active on Kleinanzeigen. */
export interface RetainedOldAd {
  old_id: number;
  new_id: number;
  title: string;
  /** When the run reported it (ISO). */
  at: string;
}

/** A retained old ad whose replacement is active now: the user should delete the old copy. */
export interface RetainedOldAdReminder extends RetainedOldAd {
  /** Link to the old ad on Kleinanzeigen from the last sync, if known. */
  old_url: string | null;
}

/** Part of the ad form a failed ad points at (the editor scrolls there). */
export type AdIssueArea = 'category' | 'attribute' | 'condition' | 'price' | 'shipping' | 'images' | 'text'
  | 'location' | 'rejected' | 'package' | 'submitted' | 'bot' | 'other'
  // Delete/extend/reserve/activate/sync runs: the ad is not in the Kleinanzeigen account, or its per-ad action failed.
  | 'account' | 'action';

/** A fix the editor can offer from what the bot reported. */
export type AdIssueFix =
  // Kleinanzeigen wants one more level below `category`; `offered` are the values it listed.
  | { kind: 'category-level'; category: string; offered: string[] }
  // An attribute (base name without type suffix, e.g. device_equipment) could not be set. A rejected form
  // lists in `fields` every field it named (base name + the form's message); `attribute` is the first.
  | { kind: 'attribute'; attribute: string; observed?: string[]; fields?: { attribute: string; message: string }[] }
  // The category has no Versand: the editor offers to store the ad without a shipping type (NOT_APPLICABLE).
  | { kind: 'shipping-off' };

export interface AdIssue {
  /** Workspace-relative ad file (NFC), as the ads API returns it; absent when it is unknown. */
  file?: string;
  /** Kleinanzeigen id of a per-ad outcome (delete, extend, reserve …); keeps same-titled ads without a file apart. */
  id?: number;
  title: string;
  area: AdIssueArea;
  /** One short sentence; ads with the same cause are grouped by it in the job dialog. */
  cause: string;
  fix?: AdIssueFix;
  /** Set for a `draft` run: `uncertain` = the bot could not confirm the save, `failed` = nothing was saved. */
  draft?: 'uncertain' | 'failed';
}

export interface Schedule {
  id: string;
  name: string;
  command: string;
  cron: string;
  enabled: boolean;
  created_by?: string;
  // Display-only: current email resolved from the frozen creator id.
  // Server-set in API responses; created_by stays the stable internal key.
  created_by_label?: string;
  forked_from?: string;
  /** Server-set in API responses: a standard schedule (a default or owned by the app); everything else belongs to its creator. */
  system?: boolean;
  /** Publish schedules only: the most ads one run takes (the rest waits for the next run). Absent = unlimited. */
  max_ads?: number;
  last_run?: string;
  last_status?: JobStatus;
  next_run?: string;
}

export interface SetupData {
  username: string;
  password: string;
  contact_name?: string;
  contact_zipcode?: string;
  contact_location?: string;
  email: string;
  web_password: string;
  display_name?: string;
  openrouter_api_key?: string;
}
