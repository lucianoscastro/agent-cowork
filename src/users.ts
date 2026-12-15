import { randomBytes, scrypt, type ScryptOptions, timingSafeEqual } from 'node:crypto';
import { safeEqual } from './crypto.ts';
import { sql } from './db.ts';
import { env } from './env.ts';
import type { Role } from './http.ts';

/**
 * The people who log in: the admin of the environment (ADMIN_USERNAME), and the people an admin adds. A member uses
 * the pages its routes allow (a lawyer: the cases); an admin uses everything. Each person logs in as themselves, so
 * the audit and every approval name who acted.
 */

export type User = { username: string; role: Role; createdAt: string; createdBy: string };

const USERNAME = /^[a-z0-9][a-z0-9._@-]{1,63}$/;
export const MIN_PASSWORD = 12;
const KEY_LENGTH = 64;
/** OWASP's scrypt setting with 32 MiB per hash (N=2^15, r=8, p=3): an unauthenticated login cannot take much memory. */
const COST = { N: 2 ** 15, r: 8, p: 3 };

// Off the event loop: a login does not stall the platform.
const derive = (password: string, salt: Buffer, cost: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, KEY_LENGTH, { ...cost, maxmem: 64 * 2 ** 20 }, (err, key) => (err ? reject(err) : resolve(key))));

/** scrypt with a salt of its own and its cost: `scrypt$<N>$<r>$<p>$<salt>$<hash>`, base64. Exported for tests. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64')}$${(await derive(password, salt, COST)).toString('base64')}`;
}

/** Whether a password matches its stored hash; a wrong one takes the same time. Exported for tests. */
export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash ?? '', 'base64');
  if (kind !== 'scrypt' || expected.length !== KEY_LENGTH) return false;
  return timingSafeEqual(await derive(password, Buffer.from(salt ?? '', 'base64'), { N: Number(N), r: Number(r), p: Number(p) }), expected);
}

// A username nobody has is checked against this hash, so a login takes the same time whether the person exists or not.
const NOBODY = await hashPassword(randomBytes(16).toString('hex'));

const row = (username: string) => sql().prepare('SELECT password, role FROM users WHERE username = ?').get(username) as { password: string; role: Role } | undefined;

/** Who a login is and their role, or undefined for a wrong username or password. */
export async function authenticate(username: string, password: string): Promise<{ user: string; role: Role } | undefined> {
  if (env.adminUsername && safeEqual(username, env.adminUsername) && safeEqual(password, env.adminPassword)) return { user: env.adminUsername, role: 'admin' };
  const name = username.trim().toLowerCase();
  const found = row(name);
  const ok = await passwordMatches(password, found?.password ?? NOBODY);
  return found && ok ? { user: name, role: found.role } : undefined;
}

/** The role of someone logged in, or undefined once an admin removed them: their session ends on their next request. */
// ponytail: a new password does not end the sessions already open (stateless, 12 hours at most); a session version
// stored per person would.
export function roleOf(username: string): Role | undefined {
  return username === env.adminUsername ? 'admin' : row(username)?.role;
}

export function listUsers(): User[] {
  return sql().prepare('SELECT username, role, created_at AS createdAt, created_by AS createdBy FROM users ORDER BY username').all() as User[];
}

/**
 * Adds a person, or changes one's role or password (a new person needs a password). Throws with a readable reason for
 * a name that is not one, the admin's own name, a short password or an unknown role.
 */
export async function putUser(username: string, change: { role?: unknown; password?: unknown }, by: string): Promise<User> {
  const name = username.trim().toLowerCase();
  if (!USERNAME.test(name)) throw new Error('A username has 2 to 64 letters, digits, dots, dashes, underscores or @, and starts with a letter or digit');
  if (name === env.adminUsername.toLowerCase()) throw new Error("That is the environment's admin, who logs in with ADMIN_USERNAME");
  if (change.role !== undefined && change.role !== 'admin' && change.role !== 'member') throw new Error('role must be admin or member');
  if (change.password !== undefined && (typeof change.password !== 'string' || change.password.length < MIN_PASSWORD || change.password.length > 200)) {
    throw new Error(`A password has ${MIN_PASSWORD} to 200 characters`);
  }
  const existing = row(name);
  if (!existing && change.password === undefined) throw new Error('A new person needs a password');
  const role = (change.role as Role | undefined) ?? existing?.role ?? 'member';
  const password = change.password === undefined ? existing!.password : await hashPassword(change.password as string);
  sql()
    .prepare('INSERT INTO users (username, password, role, created_at, created_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO UPDATE SET password = excluded.password, role = excluded.role')
    .run(name, password, role, new Date().toISOString(), by);
  return listUsers().find((u) => u.username === name)!;
}

export function deleteUser(username: string): boolean {
  return sql().prepare('DELETE FROM users WHERE username = ?').run(username.trim().toLowerCase()).changes > 0;
}
