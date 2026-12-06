export type Platform =
  | 'ios-safari'
  | 'ios-standalone'
  | 'android'
  | 'desktop-chromium'
  | 'desktop-safari'
  | 'desktop-other'
  | 'standalone';

export type InstallMethod = 'prompt' | 'ios-share' | 'mac-dock';

export type PushBlockReason = 'insecure' | 'ios-not-installed' | 'unsupported';

/** iPadOS Safari sends a Mac user agent; a touch screen on a "Mac" gives it away. */
export function isTouchMac(): boolean {
  return typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1;
}

/** iPad (also as „Mac“ with a touch screen): the share button sits at the top of Safari, on the iPhone at the bottom. */
export function isIpad(ua: string, touchMac = false): boolean {
  return /iPad/.test(ua) || (touchMac && /Macintosh/.test(ua));
}

/**
 * `standalone`: the app already runs installed (display-mode: standalone / iOS navigator.standalone), on any OS.
 * `touchMac`: a Mac user agent on a touch screen — iPadOS, so it counts as iOS (see `isTouchMac`).
 */
export function detectPlatform(ua: string, standalone: boolean, touchMac = false): Platform {
  const ios = /iPhone|iPad|iPod/.test(ua) || (touchMac && /Macintosh/.test(ua));
  if (standalone) return ios ? 'ios-standalone' : 'standalone';
  // Every iOS browser installs through the share sheet (iOS 16.4+), so they are treated alike.
  if (ios) return 'ios-safari';
  if (/Android/.test(ua)) return 'android';
  if (/Firefox\//.test(ua)) return 'desktop-other';
  if (/Edg\/|Chrome\/|Chromium\/|OPR\//.test(ua)) return 'desktop-chromium';
  if (/Safari\//.test(ua)) return 'desktop-safari';
  return 'desktop-other';
}

/** Why push cannot be switched on here; `hasApi` is whether the browser offers PushManager. */
export function canUsePush(
  p: Platform,
  secure: boolean,
  hasApi = true,
): { ok: boolean; reason?: PushBlockReason } {
  if (!secure) return { ok: false, reason: 'insecure' };
  // iPhone Safari only delivers push to the installed app.
  if (p === 'ios-safari') return { ok: false, reason: 'ios-not-installed' };
  if (!hasApi) return { ok: false, reason: 'unsupported' };
  return { ok: true };
}

export function installMethod(p: Platform): InstallMethod | null {
  switch (p) {
    case 'android':
    case 'desktop-chromium':
      return 'prompt';
    case 'ios-safari':
      return 'ios-share';
    case 'desktop-safari':
      return 'mac-dock';
    default:
      return null;
  }
}
