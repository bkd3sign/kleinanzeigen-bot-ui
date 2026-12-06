import { describe, it, expect, afterEach } from 'vitest';
import { resolveBrowserMode, buildBrowserConfig, hasNativeDisplay, runsOnVncDisplay, visibleRunTarget, shouldRetryVisible } from '../browser-mode';

const origPlatform = process.platform;
const origDisplay = process.env.DISPLAY;
const setPlatform = (p: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value: p, configurable: true });
const server = () => { setPlatform('linux'); delete process.env.DISPLAY; };
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
  if (origDisplay === undefined) delete process.env.DISPLAY;
  else process.env.DISPLAY = origDisplay;
});

describe('shouldRetryVisible', () => {
  const blocked = { mode: 'auto' as const, forceVisible: false, status: 'login_required', output: 'STILL_ON_PASSWORD_PAGE + IP_RANGE_BLOCKED', visibleAvailable: true };

  it('retries an auto run that Kleinanzeigen turned away for being invisible', () => {
    expect(shouldRetryVisible(blocked)).toBe(true);
    expect(shouldRetryVisible({ ...blocked, status: 'failed', output: '# Captcha vorhanden! Bitte lösen Sie das Captcha.' })).toBe(true);
  });

  // A second rejection in the visible browser is a real block: retrying again would loop.
  it('retries at most once and only in auto mode when a visible browser can be shown', () => {
    expect(shouldRetryVisible({ ...blocked, forceVisible: true })).toBe(false);
    expect(shouldRetryVisible({ ...blocked, mode: 'headless' })).toBe(false);
    expect(shouldRetryVisible({ ...blocked, mode: 'visible' })).toBe(false);
    expect(shouldRetryVisible({ ...blocked, visibleAvailable: false })).toBe(false);
  });

  it('leaves other failures and successful runs alone', () => {
    expect(shouldRetryVisible({ ...blocked, output: 'Page did not finish loading within 15.0 seconds.' })).toBe(false);
    expect(shouldRetryVisible({ ...blocked, status: 'completed' })).toBe(false);
  });
});

describe('resolveBrowserMode', () => {
  it('defaults to auto when unset/invalid', () => {
    expect(resolveBrowserMode({})).toBe('auto');
    expect(resolveBrowserMode({ browser: { mode: 'nonsense' } })).toBe('auto');
  });
  it('reads browser.mode', () => {
    expect(resolveBrowserMode({ browser: { mode: 'headless' } })).toBe('headless');
    expect(resolveBrowserMode({ browser: { mode: 'visible' } })).toBe('visible');
  });
});

describe('buildBrowserConfig', () => {
  const base = ['--no-sandbox', '--disable-dev-shm-usage'];
  it('invisible run: adds --headless=new + profile, no remote-debugging', () => {
    const c = buildBrowserConfig({ visible: false, profilePath: '/w/.temp/browser-profile', baseArguments: base });
    expect(c.arguments).toContain('--headless=new');
    expect(c.arguments).toContain('--user-data-dir=/w/.temp/browser-profile');
    expect(c.arguments.some(a => a.startsWith('--remote-debugging-port='))).toBe(false);
    expect(c.user_data_dir).toBe('/w/.temp/browser-profile');
    expect(c.use_private_window).toBe(false);
  });
  // The bot launches its own window (desktop or VNC display) — never attaches to another browser,
  // which broke image uploads and the bot's window sizing.
  it('visible run: own window on the profile, no --headless, no remote-debugging attach', () => {
    const c = buildBrowserConfig({ visible: true, profilePath: '/w/p', baseArguments: base });
    expect(c.arguments).toContain('--user-data-dir=/w/p');
    expect(c.arguments).not.toContain('--headless=new');
    expect(c.arguments.some(a => a.startsWith('--remote-debugging-'))).toBe(false);
  });
  it('drops stale headless/remote-debugging/profile args from the base config', () => {
    const c = buildBrowserConfig({
      visible: true,
      profilePath: '/w/p',
      baseArguments: ['--headless', '--remote-debugging-port=9300', '--remote-debugging-host=127.0.0.1', '--user-data-dir=/old', '--no-sandbox'],
    });
    expect(c.arguments).toEqual(['--no-sandbox', '--user-data-dir=/w/p']);
  });
  it('does not duplicate base args', () => {
    const c = buildBrowserConfig({ visible: false, profilePath: '/w/p', baseArguments: ['--no-sandbox'] });
    expect(c.arguments.filter(a => a === '--no-sandbox')).toHaveLength(1);
  });
});

describe('hasNativeDisplay', () => {
  it('true on macOS/Windows regardless of DISPLAY', () => {
    delete process.env.DISPLAY;
    setPlatform('darwin');
    expect(hasNativeDisplay()).toBe(true);
    setPlatform('win32');
    expect(hasNativeDisplay()).toBe(true);
  });
  it('Linux: only with an X DISPLAY set (headless server/Docker → false)', () => {
    server();
    expect(hasNativeDisplay()).toBe(false);
    process.env.DISPLAY = ':0';
    expect(hasNativeDisplay()).toBe(true);
  });
});

describe('runsOnVncDisplay', () => {
  it('true only for visible mode on a headless server (Docker/NAS: no DISPLAY)', () => {
    server();
    expect(runsOnVncDisplay('visible')).toBe(true);
    expect(runsOnVncDisplay('headless')).toBe(false);
    expect(runsOnVncDisplay('auto')).toBe(false);
  });
  it('false for visible on a desktop with a real display', () => {
    setPlatform('linux');
    process.env.DISPLAY = ':0';
    expect(runsOnVncDisplay('visible')).toBe(false);
    setPlatform('darwin');
    delete process.env.DISPLAY;
    expect(runsOnVncDisplay('visible')).toBe(false);
  });
});

describe('visibleRunTarget', () => {
  it('headless and auto without forceVisible run invisible', () => {
    server();
    expect(visibleRunTarget('auto', false)).toBe('headless');
    expect(visibleRunTarget('headless', false)).toBe('headless');
  });
  it('server: visible mode and forced-visible runs use the VNC display', () => {
    server();
    expect(visibleRunTarget('visible', false)).toBe('display');
    expect(visibleRunTarget('auto', true)).toBe('display');
  });
  // Desktop has no Xvnc stack: a forced-visible retry must open a real window, not spawn Xvnc.
  it('desktop: visible mode and forced-visible runs open a native window', () => {
    setPlatform('darwin');
    delete process.env.DISPLAY;
    expect(visibleRunTarget('visible', false)).toBe('native');
    expect(visibleRunTarget('auto', true)).toBe('native');
  });
});
