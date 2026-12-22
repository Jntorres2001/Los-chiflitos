import { Router } from 'express';
import { z } from 'zod';
import { checkPassword, endSession, hashPassword, requireUser, startSession } from '../auth.js';
import { config } from '../config.js';
import { db, transaction } from '../db.js';
import { AppError, bad, conflict, notFound } from '../errors.js';
import { Api, zName } from '../http.js';
import { logEvent } from '../services/events.js';

const zPassword = z.string({ error: 'Escribe la contraseña' }).min(8, 'La contraseña debe tener al menos 8 letras o números').max(100, 'La contraseña es muy larga');
const zUsername = z.string({ error: 'Escribe el usuario' }).trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'El usuario debe tener de 3 a 30 letras o números, sin espacios ni tildes');
const check = <T>(schema: z.ZodType<T>, body: unknown) => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw bad(r.error.issues[0].message);
  return r.data;
};

export const publicAuth = Router();
publicAuth.get('/status', async (req, res) => {
  const users = (await db.one('SELECT count(*) AS n FROM users')).n;
  const name = (await db.one(`SELECT value FROM settings WHERE key = 'business_name'`))?.value;
  res.json({
    needsSetup: users === 0, needsCode: users === 0 && !!config.setupCode, businessName: name,
    user: req.user ? { id: req.user.id, username: req.user.username, name: req.user.full_name, role: req.user.role, permissions: [...req.user.permissions] } : null,
  });
});
const zPerson = z.object({ name: zName, username: zUsername, password: zPassword });
publicAuth.post('/setup', async (req, res) => {
  const b = check(z.object({ code: z.string().max(100).default(''), admin: zPerson, seller: zPerson }), req.body);
  if (b.admin.username === b.seller.username) throw bad('Los dos usuarios deben ser diferentes');
  if (config.setupCode && b.code.trim() !== config.setupCode) {
    await new Promise((r) => setTimeout(r, 1000));
    throw new AppError(403, 'El código de instalación no es correcto', 'bad_code');
  }
  const hashes = [await hashPassword(b.admin.password), await hashPassword(b.seller.password)];
  const id = await transaction(async (d) => {
    if ((await d.one('SELECT count(*) AS n FROM users')).n > 0) throw conflict('El sistema ya tiene usuarios');
    const make = (p: typeof b.admin, hash: string, role: string) => d.one(
      `INSERT INTO users (username, full_name, password_hash, role_id) SELECT $1,$2,$3,id FROM roles WHERE code = $4 RETURNING id`, [p.username, p.name, hash, role]);
    const admin = await make(b.admin, hashes[0], 'admin');
    const seller = await make(b.seller, hashes[1], 'seller');
    await logEvent(d, admin, { type: 'user', description: `Se creó el usuario ${b.admin.name} (Administradora)`, entity: ['user', admin.id] });
    await logEvent(d, admin, { type: 'user', description: `Se creó el usuario ${b.seller.name} (Vendedor)`, entity: ['user', seller.id] });
    return admin.id as number;
  });
  await startSession(res, id, req.get('user-agent'));
  res.json({ ok: true });
});
const DUMMY = await hashPassword('ninguna-contraseña');
publicAuth.post('/login', async (req, res) => {
  const b = check(z.object({ username: z.string({ error: 'Escribe tu usuario' }).trim().toLowerCase().min(1, 'Escribe tu usuario').max(60), password: z.string({ error: 'Escribe tu contraseña' }).min(1, 'Escribe tu contraseña').max(200) }), req.body);
  const failed = await db.one(`SELECT count(*) AS n FROM login_attempts WHERE username = $1 AND NOT ok AND created_at > greatest(now() - interval '10 minutes',
      coalesce((SELECT max(created_at) FROM login_attempts WHERE username = $1 AND ok), '-infinity'))`, [b.username]);
  if (failed.n >= 8) throw new AppError(429, 'Muchos intentos seguidos. Espera 10 minutos y prueba otra vez.', 'too_many');
  const user = await db.one('SELECT id, password_hash, active FROM users WHERE username = $1', [b.username]);
  const ok = (await checkPassword(b.password, user?.password_hash ?? DUMMY)) && !!user?.active;
  await db.insert('login_attempts', { username: b.username, ok });
  if (!ok) throw new AppError(401, 'El usuario o la contraseña no son correctos', 'bad_login');
  await startSession(res, user.id, req.get('user-agent'));
  res.json({ ok: true });
});
publicAuth.post('/logout', async (req, res) => { await endSession(req, res); res.json({ ok: true }); });
// Fuera de la capa genérica para no guardar contraseñas ni bloquear la base mientras se calcula el hash.
publicAuth.post('/password', async (req, res) => {
  const user = requireUser(req);
  const b = check(z.object({ current: z.string().max(200), password: zPassword }), req.body);
  const row = await db.one('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  if (!(await checkPassword(b.current, row.password_hash))) throw bad('La contraseña actual no es correcta');
  await db.rows('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(b.password)]);
  await db.rows('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [user.id, user.session_id]);
  res.json({ ok: true });
});

const api = new Api();
export const usersRouter = api.router;
api.get('/users', 'settings.manage', async ({ db }) => ({
  users: await db.rows(`SELECT u.id, u.username, u.full_name AS name, u.active, r.code AS role, r.name AS role_name,
      ARRAY(SELECT permission_code FROM user_permissions WHERE user_id = u.id) AS extra,
      (SELECT max(last_seen_at) FROM user_sessions WHERE user_id = u.id) AS last_seen
    FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.active DESC, u.id`),
  grantable: await db.rows(`SELECT code, description FROM permissions p WHERE grantable AND NOT EXISTS
    (SELECT 1 FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = 'seller' AND rp.permission_code = p.code) ORDER BY description`),
}));
const zUser = z.object({
  name: zName, username: zUsername, password: zPassword.nullish(), role: z.enum(['admin', 'seller']), active: z.boolean().default(true),
  extra: z.array(z.string().max(40)).max(30).default([]),
});
async function saveUser(ctx: any, b: z.output<typeof zUser>, id?: number) {
  const { db, user } = ctx;
  if (id === user.id && (!b.active || b.role !== 'admin')) throw bad('No puedes quitarte tu propio acceso');
  const role = await db.one('SELECT id, name FROM roles WHERE code = $1', [b.role]);
  const taken = await db.one('SELECT id FROM users WHERE username = $1', [b.username]);
  if (taken && taken.id !== id) throw conflict('Ese usuario ya existe. Elige otro.');
  if (!id && !b.password) throw bad('Escribe la contraseña');
  const hash = b.password ? await hashPassword(b.password) : null;
  if (id) {
    const row = await db.one(`UPDATE users SET full_name=$2, username=$3, role_id=$4, active=$5, password_hash=coalesce($6, password_hash) WHERE id=$1 RETURNING id`,
      [id, b.name, b.username, role.id, b.active, hash]);
    if (!row) throw notFound('a ese usuario');
    if (hash || !b.active) await db.rows('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL', [id, user.session_id]);
  } else {
    id = (await db.insert('users', { full_name: b.name, username: b.username, role_id: role.id, password_hash: hash })).id as number;
  }
  await db.rows('DELETE FROM user_permissions WHERE user_id = $1', [id]);
  await db.rows(`INSERT INTO user_permissions SELECT $1, code FROM permissions WHERE grantable AND code = ANY($2)`, [id, b.role === 'admin' ? [] : b.extra]);
  await logEvent(db, user, {
    type: 'user', description: `Se guardó el usuario ${b.name} (${role.name}${b.active ? '' : ', desactivado'})${hash ? ' con contraseña nueva' : ''}`,
    entity: ['user', id], details: { lines: b.extra.length ? (await db.rows('SELECT description FROM permissions WHERE code = ANY($1)', [b.extra])).map((p: any) => `Permiso: ${p.description}`) : [] },
  });
  return { id };
}
api.post('/users', 'settings.manage', zUser, (c) => saveUser(c, c.body));
api.put('/users/:id', 'settings.manage', zUser, (c) => saveUser(c, c.body, c.id));
