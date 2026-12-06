import { HEADLESS_REJECTION } from '@/lib/bot/diagnostics';
import { isVncStackAvailable } from '@/lib/vnc/stack';

export type BrowserMode = 'auto' | 'headless' | 'visible';

const VALID: ReadonlySet<string> = new Set(['auto', 'headless', 'visible']);

// Commands that actually launch a browser; non-browser commands must never
// trigger VNC start/stop, acquire the browser lock, or switch to a visible browser.
export const BROWSER_COMMANDS: ReadonlySet<string> = new Set(['publish', 'draft', 'delete', 'update', 'download', 'extend', 'reserve', 'activate', 'list', 'fields', 'sync-status']);

/** Read browser.mode from a (merged) config; default 'auto'. */
export function resolveBrowserMode(config: Record<string, unknown>): BrowserMode {
  const browser = (config?.browser ?? {}) as Record<string, unknown>;
  const mode = typeof browser.mode === 'string' ? browser.mode : '';
  return (VALID.has(mode) ? mode : 'auto') as BrowserMode;
}

/**
 * Whether the host has a real display the bot can open a visible browser window on:
 * desktop OS (macOS/Windows) always, Linux only with an X DISPLAY. Headless servers and
 * Docker have none → visible mode uses the Xvnc/noVNC path instead.
 */
export function hasNativeDisplay(): boolean {
  if (process.platform === 'darwin' || process.platform === 'win32') return true;
  return !!process.env.DISPLAY;
}

/** A visible browser can be shown here: native desktop display or an installed VNC stack. */
export function canRunVisible(): boolean {
  return hasNativeDisplay() || isVncStackAvailable();
}

/**
 * Whether visible runs happen on the VNC display (headless server: no native display). There the bot launches its OWN visible browser on the
 * Xvnc screen the noVNC viewer shows and never attaches to the login (kiosk) browser. Also tells the viewer to keep the display alive when closed.
 */
export function runsOnVncDisplay(mode: BrowserMode): boolean {
  return mode === 'visible' && !hasNativeDisplay();
}

/** Where a run's browser goes: invisible, a native desktop window, or the VNC display. */
export type RunTarget = 'headless' | 'native' | 'display';

/**
 * Single source of truth for the queue (profile prep) and the runner (launch): a run is visible
 * in visible mode or when forced (AUTO retry / learned preference), and then opens on the
 * desktop when one exists, else on the VNC display.
 */
export function visibleRunTarget(mode: BrowserMode, forceVisible: boolean): RunTarget {
  if (mode !== 'visible' && !forceVisible) return 'headless';
  return hasNativeDisplay() ? 'native' : 'display';
}

/**
 * AUTO mode: when Kleinanzeigen turned the invisible browser away (IP_RANGE_BLOCKED or a captcha,
 * i.e. headless detection), retry the run ONCE visibly (desktop window or VNC display), where a
 * login usually passes. Only when a visible browser can be shown, and never a second time.
 */
export function shouldRetryVisible(opts: {
  mode: BrowserMode;
  forceVisible: boolean;
  status: string;
  output: string;
  /** A visible browser can be shown: native desktop display or an installed VNC stack. */
  visibleAvailable: boolean;
}): boolean {
  return opts.mode === 'auto'
    && !opts.forceVisible
    && opts.visibleAvailable
    && (opts.status === 'failed' || opts.status === 'login_required')
    && HEADLESS_REJECTION.test(opts.output);
}

interface BuildOpts {
  /** Visible run (desktop window or VNC display) — else an invisible --headless browser. */
  visible: boolean;
  profilePath: string;
  baseArguments: string[];
}

/**
 * Build the effective browser config block for the bot: it always launches its own browser on
 * the shared login profile, visible (the display comes from the DISPLAY env) or headless.
 * Stale headless/remote-debugging/profile flags from config.yaml are dropped.
 */
export function buildBrowserConfig(opts: BuildOpts): { arguments: string[]; user_data_dir: string; use_private_window: boolean } {
  const { visible, profilePath, baseArguments } = opts;
  const args = baseArguments.filter(
    a => !a.startsWith('--headless') && !a.startsWith('--remote-debugging-port=') &&
         !a.startsWith('--remote-debugging-host=') && !a.startsWith('--user-data-dir='),
  );
  if (!visible) args.push('--headless=new');
  args.push(`--user-data-dir=${profilePath}`);
  return { arguments: args, user_data_dir: profilePath, use_private_window: false };
}
