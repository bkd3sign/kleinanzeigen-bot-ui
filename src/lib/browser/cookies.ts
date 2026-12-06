/**
 * Cookie shapes shared by cookie extraction (CDP `Network.getAllCookies`) and injection
 * (`Network.setCookies`). Pure, no I/O, safe in tests.
 */

/** A browser cookie as CDP reports it: every attribute needed to put it back unchanged. */
export interface CdpCookie {
  name: string;
  value: string;
  /** Leading dot = domain cookie (`.kleinanzeigen.de`); none = host-only (`login.kleinanzeigen.de`). */
  domain: string;
  path: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
  /** Epoch seconds; -1 or absent for a session cookie. */
  expires?: number;
  session?: boolean;
}

/** Origins whose site data belongs to the Kleinanzeigen login (the shop and its Auth0 login host). */
export const KA_ORIGINS = ['https://www.kleinanzeigen.de', 'https://login.kleinanzeigen.de'];
/** Kleinanzeigen and its Auth0 login host (`login.kleinanzeigen.de`) — nothing else belongs to the session. */
export function kleinanzeigenCookies(all: CdpCookie[]): CdpCookie[] {
  return all.filter((c) => c.domain.includes('kleinanzeigen.de'));
}

/** `name=value; …` header for plain HTTP requests. */
export function cookieHeader(cookies: CdpCookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
}

/**
 * `Network.setCookies` parameters that restore each cookie exactly: a domain cookie keeps its
 * `domain`, a host-only cookie is given by `url` only (a `domain` would turn it into a second,
 * domain-wide cookie of the same name — two different Auth0 values, i.e. a redirect loop).
 */
export function toCookieParams(cookies: CdpCookie[]): Array<Record<string, unknown>> {
  return cookies.map((c) => {
    const base: Record<string, unknown> = { name: c.name, value: c.value, path: c.path };
    if (c.domain.startsWith('.')) base.domain = c.domain;
    else base.url = `https://${c.domain}${c.path}`;
    if (c.secure !== undefined) base.secure = c.secure;
    if (c.httpOnly !== undefined) base.httpOnly = c.httpOnly;
    if (c.sameSite) base.sameSite = c.sameSite;
    if (!c.session && c.expires !== undefined && c.expires > 0) base.expires = c.expires;
    return base;
  });
}
