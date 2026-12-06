import { describe, it, expect } from 'vitest';
import { formatLogTimestamp } from '../log-time';

describe('formatLogTimestamp', () => {
  it('formats local time like the bot logger with zero-padded fields', () => {
    expect(formatLogTimestamp(new Date(2026, 0, 2, 3, 4, 5, 6))).toBe('2026-01-02 03:04:05,006');
  });

  it('keeps two-digit fields and three-digit milliseconds unpadded', () => {
    expect(formatLogTimestamp(new Date(2026, 10, 22, 23, 59, 58, 987))).toBe('2026-11-22 23:59:58,987');
  });

  it('defaults to the current time', () => {
    expect(formatLogTimestamp()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3}$/);
  });
});
