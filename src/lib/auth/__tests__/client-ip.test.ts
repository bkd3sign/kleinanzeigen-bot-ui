import { describe, it, expect, afterEach } from 'vitest';
import { getClientIp } from '../rate-limiter';

const req = (xff?: string, remoteAddress?: string, url?: string) => ({
  headers: { get: (name: string) => (name === 'x-forwarded-for' && xff !== undefined ? xff : null) },
  socket: remoteAddress ? { remoteAddress } : undefined,
  url,
});

afterEach(() => {
  delete process.env.TRUSTED_PROXY_HOPS;
});

describe('getClientIp', () => {
  it('takes the last element (appended by our nginx), not the client-supplied first one', () => {
    expect(getClientIp(req('6.6.6.6, 203.0.113.7'))).toBe('203.0.113.7');
  });

  it('trims whitespace', () => {
    expect(getClientIp(req('1.1.1.1 ,  203.0.113.7 '))).toBe('203.0.113.7');
  });

  it('uses a lone element as-is', () => {
    expect(getClientIp(req('1.2.3.4'))).toBe('1.2.3.4');
  });

  it('falls back to the unknown key without a header or with an empty value', () => {
    expect(getClientIp(req())).toBe('unknown:');
    expect(getClientIp(req(''))).toBe('unknown:');
    expect(getClientIp(req(' , '))).toBe('unknown:');
  });

  it('ignores empty elements', () => {
    expect(getClientIp(req('1.1.1.1, '))).toBe('1.1.1.1');
  });

  describe('TRUSTED_PROXY_HOPS', () => {
    it('1 hop (default): last element is the client even behind a spoofed prefix', () => {
      process.env.TRUSTED_PROXY_HOPS = '1';
      expect(getClientIp(req('6.6.6.6, 203.0.113.7'))).toBe('203.0.113.7');
    });

    it('2 hops: skips the extra proxy and picks the client behind it', () => {
      process.env.TRUSTED_PROXY_HOPS = '2';
      expect(getClientIp(req('203.0.113.7, 172.18.0.2'))).toBe('203.0.113.7');
      // A spoofed leading entry stays ignored
      expect(getClientIp(req('6.6.6.6, 203.0.113.7, 172.18.0.2'))).toBe('203.0.113.7');
    });

    it('2 hops with fewer entries falls back to the first one', () => {
      process.env.TRUSTED_PROXY_HOPS = '2';
      expect(getClientIp(req('203.0.113.7'))).toBe('203.0.113.7');
    });

    it('2 hops without a header falls back to the per-path key', () => {
      process.env.TRUSTED_PROXY_HOPS = '2';
      expect(getClientIp(req(undefined, undefined, 'http://x/api/a'))).toBe('unknown:/api/a');
    });

    it('treats invalid values as 1 hop', () => {
      process.env.TRUSTED_PROXY_HOPS = 'abc';
      expect(getClientIp(req('1.1.1.1, 2.2.2.2'))).toBe('2.2.2.2');
      process.env.TRUSTED_PROXY_HOPS = '-1';
      expect(getClientIp(req('1.1.1.1, 2.2.2.2'))).toBe('2.2.2.2');
    });

    it('0 hops (no proxy in front): rotating X-Forwarded-For does not change the key', () => {
      process.env.TRUSTED_PROXY_HOPS = '0';
      const a = getClientIp(req('1.1.1.1, 2.2.2.2', '198.51.100.1'));
      const b = getClientIp(req('9.9.9.9', '198.51.100.1'));
      expect(a).toBe('198.51.100.1');
      expect(b).toBe(a);
    });

    it('0 hops: two different sockets get different keys', () => {
      process.env.TRUSTED_PROXY_HOPS = '0';
      expect(getClientIp(req('1.1.1.1', '198.51.100.1'))).not.toBe(getClientIp(req('1.1.1.1', '198.51.100.2')));
    });

    it('0 hops without a socket address degrades to a per-path fallback, never a global key', () => {
      process.env.TRUSTED_PROXY_HOPS = '0';
      expect(getClientIp(req('6.6.6.6', undefined, 'http://x/api/auth/login'))).toBe('unknown:/api/auth/login');
      expect(getClientIp(req('6.6.6.6', undefined, 'http://x/api/auth/setup'))).toBe('unknown:/api/auth/setup');
    });

    it('with a trusted hop but no usable header, the socket address is used', () => {
      expect(getClientIp(req(undefined, '198.51.100.3'))).toBe('198.51.100.3');
    });
  });
});
