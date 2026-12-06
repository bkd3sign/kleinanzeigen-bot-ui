import { describe, it, expect } from 'vitest';
import { cookieHeader, kleinanzeigenCookies, toCookieParams, type CdpCookie } from '../cookies';

const cookie = (over: Partial<CdpCookie>): CdpCookie => ({ name: 'n', value: 'v', domain: '.kleinanzeigen.de', path: '/', ...over });

describe('kleinanzeigenCookies', () => {
  it('keeps only Kleinanzeigen and Auth0 login cookies with every attribute', () => {
    const all = [
      cookie({ name: 'a', httpOnly: true, secure: true, sameSite: 'Lax', expires: 1900000000 }),
      cookie({ name: 'b', domain: 'login.kleinanzeigen.de', path: '/u' }),
      cookie({ name: 'x', domain: '.example.com' }),
    ];
    expect(kleinanzeigenCookies(all)).toEqual([all[0], all[1]]);
  });
});

describe('cookieHeader', () => {
  it('joins name=value pairs', () => {
    expect(cookieHeader([cookie({ name: 'a', value: '1' }), cookie({ name: 'b', value: '2' })])).toBe('a=1; b=2');
  });
});

describe('toCookieParams', () => {
  it('keeps a host-only cookie host-only (url, no domain) so it is not duplicated as a domain cookie', () => {
    const [p] = toCookieParams([cookie({ name: 'auth0', domain: 'login.kleinanzeigen.de', path: '/u', secure: true, httpOnly: true })]);
    expect(p).toMatchObject({ name: 'auth0', url: 'https://login.kleinanzeigen.de/u', path: '/u', secure: true, httpOnly: true });
    expect(p).not.toHaveProperty('domain');
  });

  it('keeps a domain cookie as domain cookie with its own path and flags', () => {
    const [p] = toCookieParams([cookie({ name: 'KAAS', path: '/m', secure: false, httpOnly: true, sameSite: 'None', expires: 1900000000 })]);
    expect(p).toMatchObject({ name: 'KAAS', domain: '.kleinanzeigen.de', path: '/m', secure: false, httpOnly: true, sameSite: 'None', expires: 1900000000 });
    expect(p).not.toHaveProperty('url');
  });

  it('leaves session cookies without an expiry', () => {
    const [p] = toCookieParams([cookie({ expires: -1, session: true })]);
    expect(p).not.toHaveProperty('expires');
  });
});
