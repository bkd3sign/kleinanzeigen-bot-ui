import type { LoginLoopState } from '@/lib/vnc/loop-state';
import { LOGIN_LOOP_TEXT } from '@/lib/vnc/loop-messages';

export interface LoginViewInput {
  mode: 'auto' | 'headless' | 'visible' | undefined;
  /** The messaging session failed (status "error"), e.g. the automatic login. */
  failed: boolean;
  /** The session's error text; only shown while `failed`. */
  error?: string;
  /** The last browser login ended in a redirect loop. */
  loginLoop?: LoginLoopState;
  /** Why the auto-responder is paused, when it is. */
  pause: { title: string; description: string } | null;
}

export interface LoginViewText {
  title: string | null;
  text: string;
  /** What actually went wrong, when known (a real error text or a login loop); null otherwise. */
  reason: string | null;
}

/** The texts of the Nachrichten login prompt. */
export function describeLoginView({ mode, failed, error, loginLoop, pause }: LoginViewInput): LoginViewText {
  let title: string | null = pause?.title ?? null;
  let text = pause?.description ?? 'Mit Kleinanzeigen verbinden um Nachrichten zu lesen und zu beantworten.';
  if (!pause && mode === 'auto' && failed) {
    title = 'Login erforderlich';
    text = 'Die automatische Anmeldung hat nicht geklappt (z. B. Captcha oder Bestätigung). Bitte einmal manuell im sichtbaren Browser anmelden — danach nutzt die App diese Session.';
  } else if (!pause && mode === 'visible') {
    text = `${text} Die Anmeldung läuft im sichtbaren Browser.`;
  }
  const failure = failed && error?.trim() ? error.trim() : null;
  // A real session error is the news; the loop hint only describes the last browser login attempt.
  return { title, text, reason: failure ?? (loginLoop ? LOGIN_LOOP_TEXT[loginLoop] : null) };
}
