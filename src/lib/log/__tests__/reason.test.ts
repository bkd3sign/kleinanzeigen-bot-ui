import { describe, expect, it } from 'vitest';
import { reasonOf } from '../reason';

describe('reasonOf', () => {
  it('prefers code, then status, then name', () => {
    expect(reasonOf(Object.assign(new Error('secret'), { code: 'EACCES', status: 500 }))).toBe('EACCES');
    expect(reasonOf(Object.assign(new Error('secret'), { status: 502 }))).toBe('502');
    expect(reasonOf(Object.assign(new Error('secret'), { statusCode: 410 }))).toBe('410');
    expect(reasonOf(new SyntaxError('secret'))).toBe('SyntaxError');
  });

  it('falls back to Error and never returns the message', () => {
    expect(reasonOf(null)).toBe('Error');
    expect(reasonOf(undefined)).toBe('Error');
    expect(reasonOf('plain string with e-mail a@b.de')).toBe('Error');
    expect(reasonOf({ message: 'a@b.de' })).toBe('Error');
  });
});
