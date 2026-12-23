import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Secrets of the share links (shopping lists and recipes). A token is 32
 * random bytes in base64url (43 characters, see isShareToken). It is kept in
 * the shared row because the owner's devices get it through the change feed,
 * but it is looked up by its SHA-256 (unique partial index), never by the
 * token itself, and compared in constant time once the row is found.
 */

export const hashShareToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

export const newShareToken = (): string => randomBytes(32).toString('base64url');

/** Constant-time comparison of two tokens. */
export function sameToken(stored: string, presented: string): boolean {
  const a = Buffer.from(stored, 'utf8');
  const b = Buffer.from(presented, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
