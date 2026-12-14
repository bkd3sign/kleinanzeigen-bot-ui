import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';

const SALT_ROUNDS = 10;

/**
 * Hash a password using bcrypt.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(SALT_ROUNDS);
  return bcrypt.hash(password, salt);
}

/**
 * Verify a password against a bcrypt hash.
 */
export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

let dummyHash: Promise<string> | null = null;

/**
 * A valid bcrypt hash nobody can match, compared against when the account does not exist, so an
 * unknown e-mail costs the same time as a wrong password.
 */
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword(`unmatchable-${randomBytes(16).toString('hex')}`);
  return dummyHash;
}
