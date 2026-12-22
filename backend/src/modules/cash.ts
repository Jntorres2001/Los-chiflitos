import { z } from 'zod';
import type { Db } from '../db.js';
import { AppError, bad, conflict, notFound } from '../errors.js';
import { Api, dateRange, zId, zMoney, zMoney0, zReason, zText, type Ctx } from '../http.js';
import { D, sum, usd } from '../money.js';
import { logEvent } from '../services/events.js';
import { balanceOf, getMethod, moveMoney, openSession } from '../services/money-ledger.js';

const api = new Api();
export const cashRouter = api.router;

/** Resumen de una caja: lo que entró y salió en efectivo, y lo recibido por otros medios. */
export async function sessionSummary(db: Db, id: number) {
  const s = await db.one(
    `SELECT s.*, a.full_name AS opened_by_name, b.full_name AS closed_by_name FROM cash_sessions s JOIN users a ON a.id = s.opened_by LEFT JOIN users b ON b.id = s.closed_by WHERE s.id = $1`, [id]);
  if (!s) throw notFound('esa caja');
  const rows = await db.rows<{ kind: string; name: string; category: string; amount: string }>(
    `SELECT pm.kind, pm.name, m.category, sum(m.amount) AS amount FROM cash_movements m JOIN payment_methods pm ON pm.id = m.payment_method_id
     WHERE m.cash_session_id = $1 AND m.category NOT IN ('opening_difference','closing_difference') GROUP BY 1,2,3`, [id]);
  const cash = (...cats: string[]) => sum(rows.filter((r) => r.kind === 'cash' && cats.includes(r.category)).map((r) => r.amount)).toFixed(2);
  const digital = rows.filter((r) => r.kind !== 'cash');
  const received = ['sale', 'receivable_payment', 'order_advance'];
  const window = [s.opened_at, s.closed_at];
  const credit = await db.one(`SELECT coalesce(sum(r.original_amount),0) AS s FROM receivables r WHERE r.sale_id IS NOT NULL AND r.status <> 'voided' AND r.created_at >= $1 AND ($2::timestamptz IS NULL OR r.created_at <= $2)`, window);
  const collected = await db.one(`SELECT coalesce(sum(amount),0) AS s FROM receivable_payments WHERE status = 'confirmed' AND created_at >= $1 AND ($2::timestamptz IS NULL OR created_at <= $2)`, window);
  const names = [...new Set(digital.map((r) => r.name))];
  return {
    id: s.id, opened_at: s.opened_at, opened_by: s.opened_by_name, closed_at: s.closed_at, closed_by: s.closed_by_name, notes: s.notes,
    opening: s.opening_amount,
    sales: cash('sale'), collections: cash('receivable_payment'), advances: cash('order_advance'), incomes: cash('other_income', 'capital'),
    purchases: cash('purchase', 'supplier_payment'), expenses: cash('expense'), withdrawals: cash('withdrawal'), refunds: cash('refund'),
    returns: cash('void_return'), adjustments: cash('adjustment'), transfers: cash('transfer'),
    expected: sum([s.opening_amount, ...rows.filter((r) => r.kind === 'cash').map((r) => r.amount)]).toFixed(2),
    counted: s.counted_cash as string | null, difference: s.difference as string | null,
    digital_received: names.map((n) => ({ name: n, amount: sum(digital.filter((r) => r.name === n && received.includes(r.category)).map((r) => r.amount)).toFixed(2) })),
    credit_given: D(credit.s).toFixed(2), debts_collected: D(collected.s).toFixed(2),
  };
}
const canSee = (c: Pick<Ctx, 'can'>) => {
  if (!c.can('cash.operate') && !c.can('reports.view')) throw new AppError(403, 'No tienes permiso para ver la caja', 'forbidden');
};

api.get('/cash/status', null, async ({ db }) => {
  const s = await db.one(`SELECT id, opened_at, opened_at::date < current_date AS from_before FROM cash_sessions WHERE closed_at IS NULL`);
  return { open: !!s, from_before: !!s?.from_before, opened_at: s?.opened_at ?? null };
});
api.get('/cash', null, async (ctx) => {
  canSee(ctx);
  const { db } = ctx;
  const s = await openSession(db);
  const last = await db.one('SELECT id FROM cash_sessions WHERE closed_at IS NOT NULL ORDER BY id DESC LIMIT 1');
  const methods = await db.rows(`SELECT pm.id, pm.name, pm.kind, coalesce(sum(m.amount),0) AS balance FROM payment_methods pm LEFT JOIN cash_movements m ON m.payment_method_id = pm.id
    GROUP BY pm.id HAVING pm.active OR coalesce(sum(m.amount),0) <> 0 ORDER BY pm.id`);
  return {
    balances: ctx.can('reports.view') ? methods : methods.filter((m) => m.kind === 'cash'),
    session: s ? await sessionSummary(db, s.id) : null,
    last: last ? await sessionSummary(db, last.id) : null,
    movements: s ? await db.rows(
      `SELECT m.id, m.created_at, m.category, m.amount, m.description, pm.name AS method, pm.kind, u.full_name AS user_name FROM cash_movements m
       JOIN payment_methods pm ON pm.id = m.payment_method_id JOIN users u ON u.id = m.user_id WHERE m.cash_session_id = $1 ORDER BY m.id DESC LIMIT 200`, [s.id]) : [],
  };
});
api.get('/cash/sessions', null, async (ctx) => {
  canSee(ctx);
  return ctx.db.rows(`SELECT s.id, s.opened_at, s.closed_at, s.opening_amount, s.expected_cash, s.counted_cash, s.difference, u.full_name AS closed_by
    FROM cash_sessions s JOIN users u ON u.id = s.closed_by WHERE closed_at IS NOT NULL ORDER BY s.id DESC LIMIT 200`);
});
api.get('/cash/sessions/:id', null, async (ctx) => {
  canSee(ctx);
  const { db, id } = ctx;
  const latest = await db.one('SELECT max(id) AS id FROM cash_sessions');
  const live = await sessionSummary(db, id);
  // Un cierre muestra lo que se confirmó ese día, aunque después se anule alguna operación.
  const saved = (await db.one('SELECT summary FROM cash_sessions WHERE id = $1', [id])).summary;
  return {
    ...live, ...(saved ?? {}), counted: live.counted, difference: live.difference,
    correctable: latest.id === id && live.closed_at !== null && ctx.can('cash.manage'),
    corrections: await db.rows(`SELECT c.*, u.full_name AS user_name FROM cash_session_corrections c JOIN users u ON u.id = c.user_id WHERE session_id = $1 ORDER BY c.id`, [id]),
  };
});
api.post('/cash/open', 'cash.operate', z.object({ amount: zMoney0 }), async ({ db, user, body }) => {
  if (await openSession(db)) throw conflict('La caja ya está abierta', 'already_open');
  const register = await db.one('SELECT id FROM cash_registers ORDER BY id LIMIT 1');
  const cash = await db.one(`SELECT * FROM payment_methods WHERE kind = 'cash'`);
  const before = await balanceOf(db, cash.id);
  const s = await db.insert('cash_sessions', { register_id: register.id, opened_by: user.id, opening_amount: body.amount });
  const diff = D(body.amount).minus(before);
  await moveMoney(db, user, { method: cash, category: 'opening_difference', amount: diff, ref: ['cash_session', s.id], description: 'Dinero al abrir la caja' });
  await logEvent(db, user, {
    type: 'cash_open', description: `Se abrió la caja con ${usd(body.amount)}`, entity: ['cash_session', s.id], amount: body.amount, method: cash.name,
    details: { lines: diff.isZero() ? [] : [`El sistema esperaba ${usd(before)}; se contaron ${usd(body.amount)}`] },
  });
  return { id: s.id };
});
api.post('/cash/close', 'cash.operate', z.object({ counted: zMoney0, notes: zText(500) }), async ({ db, user, body }) => {
  const open = await openSession(db);
  if (!open) throw conflict('La caja ya está cerrada', 'cash_closed');
  const cash = await db.one(`SELECT * FROM payment_methods WHERE kind = 'cash'`);
  const before = await sessionSummary(db, open.id);
  const diff = D(body.counted).minus(before.expected);
  await moveMoney(db, user, { method: cash, category: 'closing_difference', amount: diff, ref: ['cash_session', open.id], description: diff.gt(0) ? 'Sobró al cerrar la caja' : 'Faltó al cerrar la caja' });
  await db.rows(`UPDATE cash_sessions SET closed_by = $2, closed_at = now(), expected_cash = $3, counted_cash = $4, difference = $5, notes = $6 WHERE id = $1`,
    [open.id, user.id, before.expected, body.counted, diff.toFixed(2), body.notes]);
  const summary = await sessionSummary(db, open.id);
  await db.rows('UPDATE cash_sessions SET summary = $2 WHERE id = $1', [open.id, JSON.stringify(summary)]);
  await logEvent(db, user, {
    type: 'cash_close', entity: ['cash_session', open.id], amount: body.counted, method: cash.name,
    description: `Se cerró la caja con ${usd(body.counted)}. ${diff.isZero() ? 'Todo cuadró' : diff.gt(0) ? `Sobraron ${usd(diff)}` : `Faltaron ${usd(diff.abs())}`}`,
    details: { lines: [`Debía haber: ${usd(before.expected)}`, `Se contó: ${usd(body.counted)}`, ...(body.notes ? [body.notes] : [])] },
  });
  return summary;
});
api.post('/cash/sessions/:id/correct', 'cash.manage', z.object({ counted: zMoney0, reason: zReason }), async ({ db, user, id, body }) => {
  const latest = await db.one('SELECT * FROM cash_sessions ORDER BY id DESC LIMIT 1');
  if (!latest || latest.id !== id || !latest.closed_at) throw conflict('Solo se puede corregir el último cierre, antes de volver a abrir la caja. Si no, registra un ajuste de caja.');
  const delta = D(body.counted).minus(latest.counted_cash);
  if (delta.isZero()) throw bad('Es el mismo valor que ya estaba');
  const cash = await db.one(`SELECT id FROM payment_methods WHERE kind = 'cash'`);
  const c = await db.insert('cash_session_corrections', { session_id: id, old_counted: latest.counted_cash, new_counted: body.counted, reason: body.reason, user_id: user.id });
  await db.insert('cash_movements', { payment_method_id: cash.id, cash_session_id: id, category: 'closing_difference', amount: delta.toFixed(2), description: `Corrección del cierre: ${body.reason}`, ref_type: 'cash_correction', ref_id: c.id, user_id: user.id });
  await db.rows('UPDATE cash_sessions SET counted_cash = $2, difference = $2::numeric - expected_cash WHERE id = $1', [id, body.counted]);
  await logEvent(db, user, { type: 'cash_correction', description: `Se corrigió el cierre #${id}: de ${usd(latest.counted_cash)} a ${usd(body.counted)}. Motivo: ${body.reason}`, entity: ['cash_session', id], amount: body.counted });
});
api.post('/cash/adjust', 'cash.manage', z.object({ methodId: zId, realBalance: zMoney0, reason: zReason }), async ({ db, user, body: b }) => {
  const method = await getMethod(db, b.methodId);
  const before = await balanceOf(db, method.id);
  const diff = D(b.realBalance).minus(before);
  if (diff.isZero()) throw bad('El sistema ya tiene ese valor');
  const ev = await logEvent(db, user, {
    type: 'cash_adjustment', description: `Ajuste de ${method.name}: el sistema tenía ${usd(before)} y hay ${usd(b.realBalance)}. Motivo: ${b.reason}`,
    entity: ['cash_adjustment', 0], amount: diff.toFixed(2), method: method.name,
  });
  await moveMoney(db, user, { method, category: 'adjustment', amount: diff, ref: ['cash_adjustment', ev.id], description: b.reason });
});

// ───────────── Gastos, retiros, ingresos y pasos de dinero ─────────────
const zSpend = z.object({ amount: zMoney, methodId: zId, description: zText() });
api.post('/expenses', 'expenses.create', zSpend.extend({ categoryId: zId }), async ({ db, user, body: b }) => {
  const cat = await db.one('SELECT * FROM expense_categories WHERE id = $1 AND active', [b.categoryId]);
  if (!cat) throw bad('Elige en qué se gastó');
  const method = await getMethod(db, b.methodId);
  const e = await db.insert('expenses', { category_id: cat.id, kind: cat.kind, amount: b.amount, payment_method_id: method.id, description: b.description, user_id: user.id });
  await moveMoney(db, user, { method, category: 'expense', amount: D(b.amount).neg(), ref: ['expense', e.id], description: `${cat.name}${b.description ? `: ${b.description}` : ''}` });
  await logEvent(db, user, { type: 'expense', description: `${cat.kind === 'investment' ? 'Inversión' : 'Gasto'}: ${cat.name}${b.description ? ` (${b.description})` : ''}`, entity: ['expense', e.id], amount: b.amount, method: method.name });
  return { id: e.id };
});
api.get('/expenses', 'expenses.create', async ({ db, user, query, can }) => {
  const { from, to } = await dateRange(query, db);
  return db.rows(`SELECT e.*, c.name AS category, m.name AS method, u.full_name AS user_name FROM expenses e JOIN expense_categories c ON c.id = e.category_id JOIN payment_methods m ON m.id = e.payment_method_id JOIN users u ON u.id = e.user_id
    WHERE e.created_at::date BETWEEN $1 AND $2 AND ($3::int IS NULL OR e.user_id = $3) ORDER BY e.id DESC LIMIT 500`, [from, to, can('history.view_all') ? null : user.id]);
});
api.post('/withdrawals', 'cash.manage', zSpend, async ({ db, user, body: b }) => {
  const method = await getMethod(db, b.methodId);
  const w = await db.insert('personal_withdrawals', { amount: b.amount, payment_method_id: method.id, reason: b.description, user_id: user.id });
  await moveMoney(db, user, { method, category: 'withdrawal', amount: D(b.amount).neg(), ref: ['withdrawal', w.id], description: b.description || 'Retiro personal' });
  await logEvent(db, user, { type: 'withdrawal', description: `Retiro personal${b.description ? `: ${b.description}` : ''}`, entity: ['withdrawal', w.id], amount: b.amount, method: method.name });
  return { id: w.id };
});
api.post('/incomes', 'cash.manage', zSpend.extend({ kind: z.enum(['capital', 'other_income'], { error: 'Elige de dónde viene el dinero' }) }), async ({ db, user, body: b }) => {
  const method = await getMethod(db, b.methodId);
  const i = await db.insert('other_incomes', { kind: b.kind, amount: b.amount, payment_method_id: method.id, description: b.description, user_id: user.id });
  const label = b.kind === 'capital' ? 'Dinero puesto por los dueños' : 'Otro ingreso';
  await moveMoney(db, user, { method, category: b.kind, amount: b.amount, ref: ['income', i.id], description: b.description || label });
  await logEvent(db, user, { type: 'income', description: `${label}${b.description ? `: ${b.description}` : ''}`, entity: ['income', i.id], amount: b.amount, method: method.name });
  return { id: i.id };
});
api.post('/transfers', 'cash.manage', z.object({ fromId: zId, toId: zId, amount: zMoney, notes: zText() }), async ({ db, user, body: b }) => {
  if (b.fromId === b.toId) throw bad('Elige dos lugares diferentes');
  const from = await getMethod(db, b.fromId), to = await getMethod(db, b.toId);
  const t = await db.insert('account_transfers', { from_method_id: from.id, to_method_id: to.id, amount: b.amount, notes: b.notes, user_id: user.id });
  const description = `De ${from.name} a ${to.name}`;
  await moveMoney(db, user, { method: from, category: 'transfer', amount: D(b.amount).neg(), ref: ['transfer', t.id], description });
  await moveMoney(db, user, { method: to, category: 'transfer', amount: b.amount, ref: ['transfer', t.id], description });
  await logEvent(db, user, { type: 'transfer', description: `Se pasó dinero de ${from.name} a ${to.name}`, entity: ['transfer', t.id], amount: b.amount, method: from.name, details: { lines: b.notes ? [b.notes] : [] } });
  return { id: t.id };
});
