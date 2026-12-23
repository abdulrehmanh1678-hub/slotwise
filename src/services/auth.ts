import type { Db } from '../db.js';
import type { Context } from '../context.js';
import { AppError } from '../errors.js';
import { hashPassword, randomToken, sha256, verifyPassword } from './tokens.js';

export const SESSION_DAYS = 14;

export interface Owner {
  id: number;
  email: string;
}

// Checked when the email is unknown, so both failures take the same time.
const decoy = hashPassword(randomToken());

export async function login(ctx: Context, email: string, password: string): Promise<{ token: string; owner: Owner }> {
  const { rows } = await ctx.db.query<Owner & { passwordHash: string }>(
    'SELECT id, email, password_hash AS "passwordHash" FROM owners WHERE email = $1',
    [email],
  );
  const found = rows[0];
  const ok = await verifyPassword(password, found?.passwordHash ?? (await decoy));
  if (!found || !ok) throw new AppError(401, 'bad_login', 'That email and password do not match.');

  const token = randomToken();
  const now = ctx.now();
  await ctx.db.query('DELETE FROM sessions WHERE expires_at < $1', [new Date(now)]);
  // Only a hash is stored, so a copy of the table cannot be used to sign in.
  await ctx.db.query('INSERT INTO sessions (token_hash, owner_id, expires_at) VALUES ($1,$2,$3)', [
    sha256(token), found.id, new Date(now + SESSION_DAYS * 86_400_000),
  ]);
  return { token, owner: { id: found.id, email: found.email } };
}

export async function ownerFor(ctx: Context, token: string | undefined): Promise<Owner | null> {
  if (!token) return null;
  const { rows } = await ctx.db.query<Owner>(
    `SELECT o.id, o.email FROM sessions s JOIN owners o ON o.id = s.owner_id
     WHERE s.token_hash = $1 AND s.expires_at > $2`,
    [sha256(token), new Date(ctx.now())],
  );
  return rows[0] ?? null;
}

export async function logout(ctx: Context, token: string): Promise<void> {
  await ctx.db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}

/** Creates an owner or, if the email exists, sets a new password and ends their sessions. */
export async function saveOwner(db: Db, email: string, password: string): Promise<void> {
  if (password.length < 10) throw new Error('The password needs at least 10 characters.');
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO owners (email, password_hash) VALUES (lower($1), $2)
     ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash RETURNING id`,
    [email, await hashPassword(password)],
  );
  await db.query('DELETE FROM sessions WHERE owner_id = $1', [rows[0]!.id]);
}
