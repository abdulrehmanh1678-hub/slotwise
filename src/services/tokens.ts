import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify<string, Buffer, number, Buffer>(scrypt);

export const randomToken = () => randomBytes(32).toString('base64url');
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const sign = (secret: string, id: string) =>
  createHmac('sha256', secret).update(`manage:${id}`).digest('base64url').slice(0, 32);

/**
 * The secret in a customer's "manage my booking" link. It is derived from the
 * appointment id, so there is nothing to store and nothing to leak from the
 * database, and a reminder can include the same link as the confirmation.
 */
export const manageToken = (secret: string, id: string) => `${id}.${sign(secret, id)}`;

/** The appointment id if the signature is genuine, otherwise null. */
export function readManageToken(secret: string, token: string): string | null {
  const match = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([\w-]{32})$/.exec(token);
  if (!match) return null;
  return safeEqual(match[2]!, sign(secret, match[1]!)) ? match[1]! : null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), expected.length);
  return timingSafeEqual(actual, expected);
}
