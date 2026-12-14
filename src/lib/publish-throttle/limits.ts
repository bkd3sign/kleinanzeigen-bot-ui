// Allowed values of the admin publish limit; shared by the config schema, the reader and the settings UI.
export const PER_WINDOW_VALUES = [5, 10, 20, 25] as const;
export const WINDOW_HOURS_VALUES = [1, 2, 3, 4, 6] as const;
export const SCOPE_VALUES = ['shared', 'account'] as const;
export const RESUME_AT_PERCENT_VALUES = [100, 90, 80, 50] as const;
/** Hours after a captcha stop until the queue continues once on its own; `0` = never. */
export const CAPTCHA_RESUME_HOURS_VALUES = [0, 6, 12, 24] as const;

export interface PublishLimitSettings {
  /** Master switch: when off, nothing is limited, held or stopped and every queued ad is released at once. */
  enabled: boolean;
  /** Ads per window; `null` = no limit. */
  perWindow: (typeof PER_WINDOW_VALUES)[number] | null;
  windowHours: (typeof WINDOW_HOURS_VALUES)[number];
  /** `shared`: one budget for all accounts; `account`: each account has its own. */
  scope: (typeof SCOPE_VALUES)[number];
  /** Waiting ads resume once the used quota is at or below this percentage (`100` = as soon as one slot is free). */
  resumeAtPercent: (typeof RESUME_AT_PERCENT_VALUES)[number];
  captchaResumeHours: (typeof CAPTCHA_RESUME_HOURS_VALUES)[number];
}

export const PUBLISH_LIMIT_DEFAULTS: PublishLimitSettings = {
  enabled: false,
  perWindow: null,
  windowHours: 3,
  scope: 'account',
  resumeAtPercent: 100,
  captchaResumeHours: 6,
};
