import { describe, it, expect, vi } from 'vitest';
import { detectLoginState, LOGIN_URL, MFA_CODE_INPUT_SELECTOR, fillInput, dismissConsentBanner, requestSmsCodeIfNeeded, SMS_REQUEST_STAGE_SCRIPT, SMS_REQUEST_CLICK_SCRIPT } from '../login';
import type { CdpClient } from '../cdp';

describe('LOGIN_URL', () => {
  it('uses sso endpoint', () => {
    expect(LOGIN_URL).toContain('m-einloggen-sso');
  });
});

describe('MFA_CODE_INPUT_SELECTOR', () => {
  it('is a self-invoking function that covers all known MFA input selectors', () => {
    expect(MFA_CODE_INPUT_SELECTOR).toContain('input[name="code"]');
    expect(MFA_CODE_INPUT_SELECTOR).toContain('input[autocomplete="one-time-code"]');
    expect(MFA_CODE_INPUT_SELECTOR).toContain('input[inputmode="numeric"]');
  });
});

describe('detectLoginState', () => {
  const makeCdp = (url: string): CdpClient => ({
    send: vi.fn(),
    evaluate: vi.fn().mockResolvedValue(url),
  });

  it('detects mfa', async () => {
    expect(await detectLoginState(makeCdp('https://login.kleinanzeigen.de/mfa'))).toBe('mfa');
  });
  it('detects logged_in', async () => {
    expect(await detectLoginState(makeCdp('https://www.kleinanzeigen.de/m-nachrichten.html'))).toBe('logged_in');
  });
  it('detects login_page', async () => {
    expect(await detectLoginState(makeCdp('https://login.kleinanzeigen.de/u/login/identifier'))).toBe('login_page');
  });
  it('returns unknown for unexpected url', async () => {
    expect(await detectLoginState(makeCdp('https://example.com'))).toBe('unknown');
  });
});

describe('fillInput', () => {
  it('returns true when element is found', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue(true) };
    const result = await fillInput(cdp, 'test@example.com', 'document.querySelector("input")');
    expect(result).toBe(true);
  });

  it('returns false when element is not found', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue(false) };
    const result = await fillInput(cdp, 'test@example.com', 'document.querySelector("input")');
    expect(result).toBe(false);
  });

  it('uses prototype.value setter to bypass framework state', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue(true) };
    await fillInput(cdp, 'myvalue', 'document.querySelector("input")');
    const expr = (cdp.evaluate as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(expr).toContain('prototype');
    expect(expr).toContain('desc.set');
    expect(expr).toContain('input');
    expect(expr).toContain('change');
  });

  it('returns false for null/undefined evaluate result', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue(null) };
    expect(await fillInput(cdp, 'x', 'null')).toBe(false);
  });
});

describe('dismissConsentBanner', () => {
  it('does not throw when banner is found', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue('direct') };
    await expect(dismissConsentBanner(cdp)).resolves.toBeUndefined();
  });

  it('does not throw when no banner present', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockResolvedValue('none') };
    await expect(dismissConsentBanner(cdp)).resolves.toBeUndefined();
  });

  it('never throws even if evaluate rejects', async () => {
    const cdp: CdpClient = { send: vi.fn(), evaluate: vi.fn().mockRejectedValue(new Error('CDP error')) };
    await expect(dismissConsentBanner(cdp)).resolves.toBeUndefined();
  });
});

describe('SMS request stage scripts (upstream #1347)', () => {
  // The scripts are IIFEs executed in the page — run them against a real DOM.
  const runScript = (script: string, html: string): unknown => {
    document.body.innerHTML = html;
    // jsdom renders offsetParent as null for in-flow elements, so offsetParent
    // checks must be patched to "attached to the DOM".
    const origOffset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      get(this: HTMLElement) { return document.contains(this) ? document.body : null; },
    });
    try {
      return new Function(`return ${script};`)();
    } finally {
      document.body.innerHTML = '';
      if (origOffset) Object.defineProperty(HTMLElement.prototype, 'offsetParent', origOffset);
    }
  };

  const phrase = 'Wir senden dir einen 6-stelligen Code für die Telefonnummer +49 ***.';

  it('SMS_REQUEST_STAGE_SCRIPT: phrase in a direct text node → true', () => {
    expect(runScript(SMS_REQUEST_STAGE_SCRIPT, `<p>${phrase}</p><button>Code senden</button>`)).toBe(true);
  });

  it('SMS_REQUEST_STAGE_SCRIPT: split phrase in inline markup → true', () => {
    expect(runScript(SMS_REQUEST_STAGE_SCRIPT, '<p>Wir senden dir einen <strong>6-stelligen Code</strong>.</p>')).toBe(true);
  });

  it('SMS_REQUEST_STAGE_SCRIPT: phrase only inside a script tag → false', () => {
    expect(runScript(SMS_REQUEST_STAGE_SCRIPT, `<script>const t = "${phrase}";</script><p>Willkommen</p>`)).toBe(false);
  });

  it('SMS_REQUEST_STAGE_SCRIPT: unrelated page → false', () => {
    expect(runScript(SMS_REQUEST_STAGE_SCRIPT, '<p>Wir senden dir unsere Angebote per E-Mail.</p>')).toBe(false);
  });

  it('SMS_REQUEST_CLICK_SCRIPT: clicks the "Code senden" button', () => {
    expect(runScript(SMS_REQUEST_CLICK_SCRIPT, `<p>${phrase}</p><button type="button">Code senden</button>`)).toBe('clicked');
  });

  it('SMS_REQUEST_CLICK_SCRIPT: returns input-present when a visible input exists (stage advanced)', () => {
    expect(runScript(SMS_REQUEST_CLICK_SCRIPT, '<input name="code" inputmode="numeric"><button>Code senden</button>')).toBe('input-present');
  });

  it('SMS_REQUEST_CLICK_SCRIPT: no matching button → none', () => {
    expect(runScript(SMS_REQUEST_CLICK_SCRIPT, '<p>Gerät bestätigen</p><button>Aktualisieren</button>')).toBe('none');
  });

  // A CdpClient whose evaluate runs the expression in the jsdom page, so clicks persist.
  const pageCdp = (html: string, onClick?: () => void): CdpClient => {
    document.body.innerHTML = html;
    document.querySelector('button')?.addEventListener('click', () => onClick?.());
    return { send: vi.fn(), evaluate: vi.fn(async (expr: string) => new Function(`return ${expr};`)()) };
  };
  const withVisibleElements = async (fn: () => Promise<void>) => {
    const orig = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get(this: HTMLElement) { return document.contains(this) ? document.body : null; },
    });
    try { await fn(); } finally {
      document.body.innerHTML = '';
      if (orig) Object.defineProperty(HTMLElement.prototype, 'offsetParent', orig);
    }
  };

  it('requestSmsCodeIfNeeded: on the request stage clicks "Code senden" and waits for the code input', () =>
    withVisibleElements(async () => {
      const showInput = () => document.body.insertAdjacentHTML('beforeend', '<input name="code">');
      const cdp = pageCdp(`<p>${phrase}</p><button>Code senden</button>`, showInput);
      expect(await requestSmsCodeIfNeeded(cdp)).toBe(true);
      expect(document.querySelector('input[name="code"]')).not.toBeNull();
    }));

  it('requestSmsCodeIfNeeded: code input already shown → nothing clicked', () =>
    withVisibleElements(async () => {
      const clicked = vi.fn();
      const cdp = pageCdp('<p>Wir haben dir gerade einen Code geschickt.</p><input name="code"><button>Code senden</button>', clicked);
      expect(await requestSmsCodeIfNeeded(cdp)).toBe(false);
      expect(clicked).not.toHaveBeenCalled();
    }));

  it('requestSmsCodeIfNeeded: unrelated page (no request stage) → false', () =>
    withVisibleElements(async () => {
      expect(await requestSmsCodeIfNeeded(pageCdp('<p>Willkommen</p><button>Weiter</button>'))).toBe(false);
    }));
});
