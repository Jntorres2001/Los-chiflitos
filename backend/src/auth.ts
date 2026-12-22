import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';
import { db } from './db.js';
import { AppError } from './errors.js';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;
const PARAMS = { N: 2 ** 15, r: 8, p: 3, maxmem: 128 * 1024 * 1024 };

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize(), salt, 32, PARAMS);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function checkPassword(password: string, stored: string) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  const got = await scryptAsync(password.normalize(), Buffer.from(salt, 'base64'), 32, PARAMS);
  return timingSafeEqual(got, expected);
}

export interface User {
  id: number;
  username: string;
  full_name: string;
  role: string;
  permissions: Set<string>;
  session_id: number;
}
declare global {
  namespace Express {
    interface Request { user?: User }
  }
}

const COOKIE = 'chiflitos_sesion';
const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
const cookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: config.secureCookies, path: '/' };

export async function startSession(res: Response, userId: number, userAgent: string | undefined) {
  const token = randomBytes(32).toString('base64url');
  await db.insert('user_sessions', {
    user_id: userId,
    token_hash: hashToken(token),
    user_agent: userAgent?.slice(0, 200),
    expires_at: new Date(Date.now() + config.sessionDays * 86400_000),
  });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: config.sessionDays * 86400_000 });
}
export async function endSession(req: Request, res: Response) {
  if (req.user) await db.rows('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [req.user.session_id]);
  res.clearCookie(COOKIE, cookieOptions);
}

export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (token) {
    const row = await db.one(
      `SELECT u.id, u.username, u.full_name, r.code AS role, s.id AS session_id, s.last_seen_at < now() - interval '1 hour' AS stale,
         ARRAY(SELECT permission_code FROM role_permissions WHERE role_id = u.role_id
               UNION SELECT permission_code FROM user_permissions WHERE user_id = u.id) AS permissions
       FROM user_sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.active`,
      [hashToken(token)],
    );
    if (row) {
      req.user = { ...row, permissions: new Set(row.permissions) };
      if (row.stale) await db.rows('UPDATE user_sessions SET last_seen_at = now() WHERE id = $1', [row.session_id]);
    }
  }
  next();
}
export function requireUser(req: Request): User {
  if (!req.user) throw new AppError(401, 'Entra con tu usuario para continuar', 'no_session');
  return req.user;
}
export function requirePermission(user: User, permission: string) {
  if (!user.permissions.has(permission)) {
    throw new AppError(403, 'No tienes permiso para hacer esto. Pídeselo a la administradora.', 'forbidden');
  }
}
