import { describe, it, expect } from 'vitest';
import { parseRetryAfterSeconds } from '../retry-after';

describe('parseRetryAfterSeconds', () => {
  it('reads positive seconds', () => {
    expect(parseRetryAfterSeconds('120')).toBe(120);
  });
  it('returns null for missing, zero, negative and unreadable values', () => {
    for (const v of [null, '', '0', '-5', 'abc', 'Wed, 21 Oct 2026 07:28:00 GMT']) {
      expect(parseRetryAfterSeconds(v)).toBeNull();
    }
  });
});
