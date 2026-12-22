import { createHash } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { Db, db, snapshot, transaction } from './db.js';
import { AppError, bad } from './errors.js';
import { requirePermission, requireUser, type User } from './auth.js';
import { D } from './money.js';

export interface Ctx<B = any> {
  db: Db;
  user: User;
  body: B;
  id: number;
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  can: (permission: string) => boolean;
}
type Handler<B> = (ctx: Ctx<B>) => Promise<unknown>;

const KEY = /^[0-9a-f-]{36}$/i;
const parse = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> => {
  const r = schema.safeParse(value ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    // Los esquemas llevan mensajes en español; lo demás es un error de forma, no de la persona.
    throw bad(/[áéíóúñ ]/.test(issue.message) && !/^(Invalid|Too|Unrecognized)/.test(issue.message) ? issue.message : 'Revisa los datos: falta algo o no es válido', 'invalid', r.error.issues);
  }
  return r.data;
};
const context = (req: Request, database: Db, user: User, body: unknown): Ctx => ({
  db: database, user, body,
  id: Number(req.params.id),
  params: req.params as Record<string, string>,
  query: Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' && v !== '' ? v : undefined])),
  can: (p) => user.permissions.has(p),
});

export class Api {
  router = Router();

  get(path: string, permission: string | null, handler: Handler<undefined>) {
    this.router.get(path, async (req, res) => {
      const user = requireUser(req);
      if (permission) requirePermission(user, permission);
      this.checkId(req);
      res.json(await snapshot((d) => handler(context(req, d, user, undefined))));
    });
  }

  /**
   * Operación que escribe: valida, corre en una transacción y exige Idempotency-Key.
   * Si llega dos veces la misma clave, se devuelve la primera respuesta sin repetir nada.
   */
  post<S extends z.ZodType>(path: string, permission: string | null, schema: S, handler: Handler<z.output<S>>) {
    this.write('post', path, permission, schema, handler);
  }
  put<S extends z.ZodType>(path: string, permission: string | null, schema: S, handler: Handler<z.output<S>>) {
    this.write('put', path, permission, schema, handler);
  }

  private write(method: 'post' | 'put', path: string, permission: string | null, schema: z.ZodType, handler: Handler<any>) {
    this.router[method](path, async (req: Request, res: Response) => {
      const user = requireUser(req);
      if (permission) requirePermission(user, permission);
      this.checkId(req);
      const key = req.get('Idempotency-Key') ?? '';
      if (!KEY.test(key)) throw bad('Falta la clave de la operación', 'no_key');
      const hash = createHash('sha256').update(`${method} ${req.originalUrl} ${JSON.stringify(req.body ?? null)}`).digest('hex');
      const body = parse(schema, req.body);
      const result = await transaction(async (d) => {
        const seen = await d.one('SELECT * FROM idempotency_keys WHERE key = $1', [key]);
        if (seen) {
          if (seen.user_id !== user.id || seen.request_hash !== hash) throw bad('Esa operación ya se registró con otros datos', 'key_reused');
          return seen.response;
        }
        const response = (await handler(context(req, d, user, body))) ?? { ok: true };
        await d.insert('idempotency_keys', { key, user_id: user.id, request_hash: hash, status: 200, response: JSON.stringify(response) });
        return response;
      });
      res.json(result);
    });
  }
  private checkId(req: Request) {
    if (req.params.id !== undefined && !/^\d{1,9}$/.test(String(req.params.id))) throw new AppError(404, 'No encontramos eso', 'not_found');
  }
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    return;
  }
  if (err?.type === 'entity.too.large') { res.status(413).json({ error: 'La foto es muy pesada. Prueba con otra.', code: 'too_large' }); return; }
  if (err?.type === 'entity.parse.failed') { res.status(400).json({ error: 'No se entendió el pedido', code: 'invalid' }); return; }
  if (err?.code === '23505') { res.status(409).json({ error: 'Ya existe uno con ese nombre', code: 'duplicate' }); return; }
  if (err?.code === '23503') { res.status(400).json({ error: 'Uno de los datos elegidos ya no existe', code: 'invalid' }); return; }
  if (err?.code === '22003') { res.status(400).json({ error: 'Ese número es demasiado grande', code: 'invalid' }); return; }
  console.error(`${req.method} ${req.path}`, err);
  res.status(500).json({ error: 'Algo falló de nuestro lado. No se guardó nada; intenta otra vez.', code: 'internal' });
}

// ── Piezas de validación ──
const decimal = (max: number, places: number, message: string) =>
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    const s = String(v).trim().replace(',', '.');
    if (!/^\d{1,9}(\.\d+)?$/.test(s) || D(s).decimalPlaces() > places || D(s).gt(max)) {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
    return s;
  });
export const zMoney0 = decimal(9_999_999, 2, 'Escribe un valor de dinero válido, por ejemplo 2.50');
export const zMoney = zMoney0.refine((v) => D(v).gt(0), 'El valor debe ser mayor que cero');
export const zQty0 = decimal(9_999_999, 4, 'Escribe una cantidad válida');
export const zQty = zQty0.refine((v) => D(v).gt(0), 'La cantidad debe ser mayor que cero');
export const zId = z.number().int().positive();
export const zText = (max = 300) => z.string().trim().max(max, 'El texto es demasiado largo').default('');
export const zName = z.string({ error: 'Escribe el nombre' }).trim().min(1, 'Escribe el nombre').max(100, 'El nombre es muy largo');
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha no es válida')
  .refine((s) => { const d = new Date(`${s}T00:00:00Z`); return !isNaN(+d) && d.toISOString().startsWith(s); }, 'La fecha no es válida');
export const zReason = z.string({ error: 'Escribe el motivo' }).trim().min(3, 'Escribe el motivo').max(300, 'El motivo es muy largo');

/** Rango de fechas de los filtros; por defecto, hoy. */
export async function dateRange(query: Ctx['query'], d: Db = db) {
  const today = (await d.one<{ d: string }>('SELECT current_date AS d'))!.d;
  const from = parse(zDate, query.from ?? today);
  const to = parse(zDate, query.to ?? query.from ?? today);
  if (from > to) throw bad('La fecha inicial debe ser antes de la final');
  return { from, to, today };
}
