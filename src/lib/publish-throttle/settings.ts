import { readConfig } from '@/lib/yaml/config';
import { publishLimitSchema } from '@/validation/schemas';
import { PUBLISH_LIMIT_DEFAULTS, type PublishLimitSettings } from './limits';

export type { PublishLimitSettings } from './limits';

const DEFAULT_RESTART_DELAY = '6h';

/** Server-wide settings live in the root config.yaml, never in a user workspace. */
function readRootConfig(): Record<string, unknown> {
  return readConfig(process.env.BOT_DIR || process.cwd());
}

/** The admin publish limit; defaults when the block is missing or hand-edited into an invalid state. */
export function readPublishLimit(): PublishLimitSettings {
  const parsed = publishLimitSchema.safeParse(readRootConfig().publish_limit);
  // A hand-edited invalid block loses its limits but keeps the switch the admin set.
  if (!parsed.success) {
    const raw = readRootConfig().publish_limit;
    const enabled = raw !== null && typeof raw === 'object' && 'enabled' in raw && raw.enabled === true;
    return { ...PUBLISH_LIMIT_DEFAULTS, enabled };
  }
  const { enabled, per_window, window_hours, scope, resume_at_percent, captcha_resume_hours } = parsed.data;
  return { enabled, perWindow: per_window, windowHours: window_hours, scope, resumeAtPercent: resume_at_percent, captchaResumeHours: captcha_resume_hours };
}

function readCaptcha(): Record<string, unknown> {
  const captcha = readRootConfig().captcha;
  return captcha !== null && typeof captcha === 'object' ? (captcha as Record<string, unknown>) : {};
}

/** Whether the bot waits and retries inside a running job after a captcha (bypasses the publish limit); truthy values as the bot's config parser reads them. */
export function autoRestartOn(): boolean {
  const value = readCaptcha().auto_restart;
  if (value === true || value === 1) return true;
  return typeof value === 'string' && ['true', 'yes', 'on', '1', 'y', 't'].includes(value.trim().toLowerCase());
}

/** Configured `captcha.restart_delay` of the bot. */
export function autoRestartDelay(): string {
  const delay = readCaptcha().restart_delay;
  return typeof delay === 'string' && delay.trim() ? delay.trim() : DEFAULT_RESTART_DELAY;
}
