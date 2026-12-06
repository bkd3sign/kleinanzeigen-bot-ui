import { describe, it, expect } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { germanErrorText } from '../error-text';

describe('germanErrorText', () => {
  it('shows the server\'s German detail', () => {
    expect(germanErrorText(new ApiError(429, 'Zu viele Anfragen – bitte warte kurz'))).toBe('Zu viele Anfragen – bitte warte kurz');
  });

  it('turns a bare HTTP status into a German sentence', () => {
    expect(germanErrorText(new ApiError(500, 'HTTP 500'))).toContain('(HTTP 500)');
  });

  it('maps browser errors', () => {
    expect(germanErrorText(new TypeError('Failed to fetch'))).toContain('Keine Verbindung');
    expect(germanErrorText(new DOMException('Registration failed', 'AbortError'))).toBe('Das hat nicht geklappt');
  });

  it('keeps the app\'s own German messages and replaces unknown English ones', () => {
    expect(germanErrorText(new Error('Benachrichtigungen sind auf diesem Gerät nicht eingeschaltet'))).toContain('Benachrichtigungen');
    expect(germanErrorText(new Error('push service error'))).toBe('Das hat nicht geklappt');
    expect(germanErrorText('boom')).toBe('Das hat nicht geklappt');
  });
});
