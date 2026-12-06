import { describe, it, expect } from 'vitest';
import { isEmailTaken } from '../users';

const users = [
  { id: 'admin_example.test', email: 'Admin@Example.test' },
  { id: 'a_b_x.test', email: 'a_b@x.test' },
];

describe('isEmailTaken', () => {
  it('matches emails case-insensitively', () => {
    expect(isEmailTaken(users, 'ADMIN@example.test')).toBe(true);
  });

  it('detects a generated-id collision only when checkId is set', () => {
    expect(isEmailTaken(users, 'a+b@x.test')).toBe(false);
    expect(isEmailTaken(users, 'a+b@x.test', { checkId: true })).toBe(true);
  });

  it('skips the excluded user (email change to own spelling)', () => {
    expect(isEmailTaken(users, 'admin@example.test', { excludeId: 'admin_example.test' })).toBe(false);
  });

  it('is false for a new address and for an empty list', () => {
    expect(isEmailTaken(users, 'new@example.test', { checkId: true })).toBe(false);
    expect(isEmailTaken([], 'new@example.test', { checkId: true })).toBe(false);
  });
});
