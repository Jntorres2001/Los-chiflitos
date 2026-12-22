import { z } from 'zod';
import { bad, conflict, notFound, AppError } from '../errors.js';
import { Api, dateRange, zDate, zId, zMoney, zName, zReason, zText } from '../http.js';
import { D, sum, usd } from '../money.js';
import { logEvent } from '../services/events.js';
import { getMethod, moveMoney, reverseMoney } from '../services/money-ledger.js';
import { collect, getCustomer, lineTexts, paymentDetail, priceLines, recordSale, refreshAccount, saleDetail, zItems, zPayments, zSale } from '../services/sales.js';
import { VOIDABLE, voidOperation } from '../services/void.js';

const api = new Api();
export const salesRouter = api.router;

const dmy = (d: string) => d.split('-').reverse().join('/');
const samePrice = (expected: string, total: ReturnType<typeof sum>) => {
  if (!total.eq(expected)) throw conflict(`Los precios cambiaron. El total ahora es ${usd(total)}. Revisa y confirma otra vez.`, 'price_changed');
};

// ───────────── Ventas ─────────────
api.post('/sales', 'sales.create', zSale, async ({ db, user, body: b, can }) => {
  if (b.discount && !can('sales.discount')) throw new AppError(403, 'No tienes permiso para hacer descuentos', 'forbidden');
  const lines = await priceLines(db, b.items);
  samePrice(b.expectedTotal, sum(lines.map((l) => l.gross)).minus(b.discount ?? 0));
  const sale = await recordSale(db, user, { ...b, lines });
  return clean(await saleDetail(db, sale.id), can);
});
const clean = (sale: any, can: (p: string) => boolean) => {
  if (!can('reports.view')) { delete sale.cost_total; for (const i of sale.items ?? []) delete i.cost_total; }
  return sale;
};
api.get('/sales', 'sales.create', async ({ db, user, query, can }) => {
  const { from, to } = await dateRange(query, db);
  return db.rows(
    `SELECT s.id, s.created_at, s.kind, s.payment_status, s.status, s.total, coalesce(c.name, s.label) AS customer_name, u.full_name AS user_name, coalesce(r.balance, 0) AS debt,
       (SELECT string_agg(trim_scale(i.qty) || ' ' || p.name, ', ' ORDER BY i.id) FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.sale_id = s.id) AS items
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id LEFT JOIN receivables r ON r.sale_id = s.id
     WHERE s.created_at::date BETWEEN $1 AND $2 AND ($3::int IS NULL OR s.user_id = $3) ORDER BY s.id DESC LIMIT 500`,
    [from, to, can('history.view_all') ? null : user.id]);
});
api.get('/sales/:id', 'sales.create', async ({ db, id, user, can }) => {
  const s = await saleDetail(db, id);
  if (s.user_id !== user.id && !can('history.view_all') && !(s.customer_id && can('customers.view'))) throw notFound('esa venta');
  return clean(s, can);
});
api.post('/void', 'sales.void', z.object({ entity: z.enum(VOIDABLE), id: zId, reason: zReason }), async ({ db, user, body: b }) => {
  await voidOperation(db, user, b.entity, b.id, b.reason);
});

// ───────────── Clientes y fiados ─────────────
api.get('/customers', 'customers.view', async ({ db }) => db.rows(
  `SELECT c.id, c.name, c.phone, c.address, c.active, a.balance,
     (SELECT min(created_at) FROM receivables r WHERE r.customer_id = c.id AND r.status = 'open') AS oldest_debt,
     (SELECT min(due_date) FROM receivables r WHERE r.customer_id = c.id AND r.status = 'open') AS due_date
   FROM customers c JOIN customer_accounts a ON a.customer_id = c.id ORDER BY lower(c.name)`));
const zCustomer = z.object({ name: zName, phone: zText(30), address: zText(200), notes: zText(500), active: z.boolean().default(true) });
api.post('/customers', 'customers.manage', zCustomer, async ({ db, user, body: b }) => {
  const c = await db.insert('customers', b);
  await db.insert('customer_accounts', { customer_id: c.id });
  await logEvent(db, user, { type: 'customer', description: `Cliente nuevo: ${b.name}`, entity: ['customer', c.id] });
  return { id: c.id, name: c.name, phone: c.phone, balance: '0.00' };
});
api.put('/customers/:id', 'customers.manage', zCustomer, async ({ db, user, id, body: b }) => {
  const old = await getCustomer(db, id);
  await db.rows('UPDATE customers SET name=$2, phone=$3, address=$4, notes=$5, active=$6 WHERE id=$1', [id, b.name, b.phone, b.address, b.notes, b.active]);
  await logEvent(db, user, { type: 'customer', description: `Se corrigieron los datos de ${b.name}`, entity: ['customer', id], details: { lines: old.name !== b.name ? [`Antes: ${old.name}`] : [] } });
});
api.get('/customers/:id', 'customers.view', async ({ db, id }) => {
  const customer = await db.one(
    `SELECT c.*, a.total_charged, a.total_paid, a.balance, (SELECT coalesce(sum(total),0) FROM sales WHERE customer_id = c.id AND status = 'confirmed') AS total_bought
     FROM customers c JOIN customer_accounts a ON a.customer_id = c.id WHERE c.id = $1`, [id]);
  if (!customer) throw notFound('a ese cliente');
  const debts = await db.rows(
    `SELECT r.id, r.sale_id, r.created_at, r.original_amount, r.balance, r.due_date, r.notes, r.status, r.due_date < current_date AS overdue,
       coalesce((SELECT string_agg(trim_scale(i.qty) || ' ' || p.name, ', ' ORDER BY i.id) FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.sale_id = r.sale_id), 'Deuda anterior') AS items
     FROM receivables r WHERE customer_id = $1 ORDER BY r.created_at DESC`, [id]);
  // Estado de cuenta: compras fiadas, deudas anteriores, compras pagadas y abonos en orden
  const movements = await db.rows(
    `SELECT * FROM (
       SELECT 'sale' AS kind, s.id, s.created_at, s.status, s.total, coalesce(r.original_amount, 0) AS charge, 0::numeric AS paid, NULL AS method,
         (SELECT string_agg(trim_scale(i.qty) || ' ' || p.name, ', ' ORDER BY i.id) FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.sale_id = s.id) AS text
       FROM sales s LEFT JOIN receivables r ON r.sale_id = s.id WHERE s.customer_id = $1
       UNION ALL SELECT 'receivable', id, created_at, CASE status WHEN 'voided' THEN 'voided' ELSE 'confirmed' END, original_amount, original_amount, 0, NULL, coalesce(nullif(notes,''), 'Deuda anterior') FROM receivables WHERE customer_id = $1 AND sale_id IS NULL
       UNION ALL SELECT 'receivable_payment', p.id, p.created_at, p.status, p.amount, 0, p.amount, m.name, p.notes FROM receivable_payments p JOIN payment_methods m ON m.id = p.payment_method_id WHERE customer_id = $1
     ) x ORDER BY created_at, id`, [id]);
  let running = D(0);
  for (const m of movements) {
    if (m.status !== 'voided') running = running.plus(m.charge).minus(m.paid);
    m.balance = running.toFixed(2);
  }
  return {
    customer, debts, movements: movements.reverse(),
    agreement: await db.one(`SELECT *, next_date < current_date AS overdue FROM payment_agreements WHERE customer_id = $1 AND status = 'active'`, [id]) ?? null,
  };
});
api.get('/receivables', 'customers.view', async ({ db }) => ({
  customers: await db.rows(
    `SELECT c.id, c.name, c.phone, a.balance, min(r.created_at) AS oldest_debt, min(r.due_date) AS due_date, bool_or(coalesce(r.due_date < current_date, false)) AS overdue,
       (current_date - min(r.created_at)::date) AS days
     FROM customers c JOIN customer_accounts a ON a.customer_id = c.id JOIN receivables r ON r.customer_id = c.id AND r.status = 'open'
     GROUP BY c.id, a.balance ORDER BY a.balance DESC`),
  pending: await db.rows(
    `SELECT r.id, r.sale_id, r.label, r.balance, r.created_at,
       (SELECT string_agg(trim_scale(i.qty) || ' ' || p.name, ', ' ORDER BY i.id) FROM sale_items i JOIN products p ON p.id = i.product_id WHERE i.sale_id = r.sale_id) AS items
     FROM receivables r WHERE r.customer_id IS NULL AND r.status = 'open' ORDER BY r.id`),
}));
api.post('/receivables/collect', 'receivables.collect', z.object({ customerId: zId.nullish(), receivableId: zId.nullish(), amount: zMoney, methodId: zId, notes: zText() })
  .refine((b) => b.customerId || b.receivableId, 'Elige quién paga'), ({ db, user, body }) => collect(db, user, body));
api.get('/receivable-payments/:id', 'customers.view', ({ db, id }) => paymentDetail(db, id));
api.post('/receivables/old-debt', 'receivables.manage', z.object({ customerId: zId, amount: zMoney, dueDate: zDate.nullish(), notes: zText() }), async ({ db, user, body: b }) => {
  const c = await getCustomer(db, b.customerId);
  const r = await db.insert('receivables', { customer_id: c.id, original_amount: b.amount, balance: b.amount, due_date: b.dueDate ?? null, notes: b.notes, user_id: user.id });
  await refreshAccount(db, c.id);
  await logEvent(db, user, { type: 'old_debt', description: `${c.name} ya debía ${usd(b.amount)} antes de usar el sistema`, entity: ['receivable', r.id], amount: b.amount, details: { lines: b.notes ? [b.notes] : [] } });
  return { id: r.id };
});
api.put('/receivables/:id', 'receivables.manage', z.object({ dueDate: zDate.nullish(), notes: zText() }), async ({ db, user, id, body: b }) => {
  const r = await db.one('UPDATE receivables SET due_date = $2, notes = $3 WHERE id = $1 RETURNING *', [id, b.dueDate ?? null, b.notes]);
  if (!r) throw notFound('esa deuda');
  await logEvent(db, user, { type: 'agreement', description: `Se cambió la fecha o la nota de una deuda de ${usd(r.original_amount)}`, entity: ['receivable', id], details: { lines: [`Fecha para pagar: ${b.dueDate ?? 'sin fecha'}`, ...(b.notes ? [b.notes] : [])] } });
});
api.post('/customers/:id/agreement', 'receivables.manage', z.object({
  installment: zMoney, frequency: z.enum(['weekly', 'biweekly', 'monthly', 'once']), nextDate: zDate, notes: zText(),
}).nullable(), async ({ db, user, id, body: b }) => {
  const c = await getCustomer(db, id);
  await db.rows(`UPDATE payment_agreements SET status = 'finished' WHERE customer_id = $1 AND status = 'active'`, [id]);
  if (b) await db.insert('payment_agreements', { customer_id: id, installment: b.installment, frequency: b.frequency, next_date: b.nextDate, notes: b.notes, user_id: user.id });
  const F = { weekly: 'cada semana', biweekly: 'cada quincena', monthly: 'cada mes', once: 'una sola vez' };
  await logEvent(db, user, { type: 'agreement', description: b ? `${c.name} acordó pagar ${usd(b.installment)} ${F[b.frequency]}, desde el ${b.nextDate}` : `Terminó el acuerdo de pago de ${c.name}`, entity: ['customer', id] });
});

// ───────────── Pedidos ─────────────
const ORDER_STATUS = { pending: 'Pendiente', confirmed: 'Confirmado', preparing: 'En preparación', ready: 'Listo', delivered: 'Entregado', cancelled: 'Cancelado' } as const;
const zTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'La hora no es válida').nullish();
const orderSelect = `SELECT o.*, to_char(o.delivery_time, 'HH24:MI') AS delivery_time, o.total - o.advance_paid AS balance, c.name AS customer_name, c.phone AS customer_phone, u.full_name AS user_name,
   (SELECT id FROM sales s WHERE s.order_id = o.id) AS sale_id, o.delivery_date < current_date AND o.status NOT IN ('delivered','cancelled') AS late,
   (SELECT json_agg(json_build_object('product_id', i.product_id, 'name', p.name, 'qty', i.qty::text, 'unit_price', i.unit_price::text, 'total', i.total::text) ORDER BY i.id) FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = o.id) AS items
  FROM orders o JOIN customers c ON c.id = o.customer_id JOIN users u ON u.id = o.user_id`;
api.get('/orders', 'orders.manage', ({ db, query }) => db.rows(query.closed
  ? `${orderSelect} WHERE o.status IN ('delivered','cancelled') ORDER BY o.closed_at DESC NULLS LAST LIMIT 100`
  : `${orderSelect} WHERE o.status NOT IN ('delivered','cancelled') ORDER BY o.delivery_date, o.delivery_time NULLS LAST, o.id`));
const getOrder = async (db: any, id: number) => {
  const o = await db.one(`${orderSelect} WHERE o.id = $1`, [id]);
  if (!o) throw notFound('ese pedido');
  return o;
};
const openOrder = async (db: any, id: number) => {
  const o = await getOrder(db, id);
  if (['delivered', 'cancelled'].includes(o.status)) throw conflict(`Este pedido ya está ${o.status === 'delivered' ? 'entregado' : 'cancelado'}`);
  return o;
};
api.get('/orders/:id', 'orders.manage', async ({ db, id }) => ({
  ...(await getOrder(db, id)),
  payments: await db.rows(`SELECT p.amount, p.status, p.created_at, m.name AS method FROM payments p JOIN payment_methods m ON m.id = p.payment_method_id WHERE order_id = $1 ORDER BY p.id`, [id]),
}));
async function addAdvance(db: any, user: any, order: { id: number; total: string; advance_paid: string }, customer: string, payments: { methodId: number; amount: string }[]) {
  const amount = sum(payments.map((p) => p.amount));
  if (amount.isZero()) return;
  if (amount.plus(order.advance_paid).gt(order.total)) throw bad('El anticipo no puede ser mayor que lo que falta pagar');
  const names: string[] = [];
  for (const p of payments) {
    const method = await getMethod(db, p.methodId);
    names.push(method.name);
    await db.insert('payments', { order_id: order.id, payment_method_id: method.id, amount: p.amount, user_id: user.id });
    await moveMoney(db, user, { method, category: 'order_advance', amount: p.amount, ref: ['order', order.id], description: `Anticipo del pedido #${order.id} · ${customer}` });
  }
  await db.rows('UPDATE orders SET advance_paid = advance_paid + $2 WHERE id = $1', [order.id, amount.toFixed(2)]);
  await logEvent(db, user, { type: 'order_advance', description: `${customer} dejó ${usd(amount)} de anticipo para el pedido #${order.id}`, entity: ['order', order.id], amount: amount.toFixed(2), method: names.join(' y ') });
}
api.post('/orders', 'orders.manage', z.object({
  customerId: zId, items: zItems, deliveryDate: zDate, deliveryTime: zTime, advance: zPayments, notes: zText(500), expectedTotal: zMoney,
}), async ({ db, user, body: b }) => {
  const c = await getCustomer(db, b.customerId);
  if (!(await db.one('SELECT $1::date >= current_date AS ok', [b.deliveryDate])).ok) throw bad('La fecha de entrega ya pasó');
  const lines = await priceLines(db, b.items);
  const total = sum(lines.map((l) => l.gross));
  samePrice(b.expectedTotal, total);
  const o = await db.insert('orders', { customer_id: c.id, delivery_date: b.deliveryDate, delivery_time: b.deliveryTime ?? null, total: total.toFixed(2), notes: b.notes, user_id: user.id });
  for (const l of lines) await db.insert('order_items', { order_id: o.id, product_id: l.productId, qty: l.qty.toFixed(4), unit_price: l.unitPrice.toFixed(2), total: l.gross.toFixed(2) });
  await logEvent(db, user, {
    type: 'order', description: `Pedido #${o.id} de ${c.name} para el ${dmy(b.deliveryDate)}${b.deliveryTime ? ` a las ${b.deliveryTime}` : ''}`,
    entity: ['order', o.id], amount: total.toFixed(2), details: { lines: [...lineTexts(lines), ...(b.notes ? [b.notes] : [])] },
  });
  await addAdvance(db, user, o, c.name, b.advance);
  return { id: o.id };
});
api.put('/orders/:id', 'orders.manage', z.object({ deliveryDate: zDate, deliveryTime: zTime, notes: zText(500) }), async ({ db, user, id, body: b }) => {
  const o = await openOrder(db, id);
  await db.rows('UPDATE orders SET delivery_date = $2, delivery_time = $3, notes = $4 WHERE id = $1', [id, b.deliveryDate, b.deliveryTime ?? null, b.notes]);
  await logEvent(db, user, { type: 'order_status', description: `Se cambió la entrega del pedido #${id} de ${o.customer_name}: ${dmy(b.deliveryDate)} ${b.deliveryTime ?? ''}`.trim(), entity: ['order', id] });
});
api.post('/orders/:id/status', 'orders.manage', z.object({ status: z.enum(['pending', 'confirmed', 'preparing', 'ready']) }), async ({ db, user, id, body: b }) => {
  const o = await openOrder(db, id);
  if (o.status === b.status) return;
  await db.rows('UPDATE orders SET status = $2 WHERE id = $1', [id, b.status]);
  await logEvent(db, user, { type: 'order_status', description: `Pedido #${id} de ${o.customer_name}: ${ORDER_STATUS[b.status]}`, entity: ['order', id] });
});
api.post('/orders/:id/advance', 'orders.manage', z.object({ payments: zPayments }), async ({ db, user, id, body }) => {
  const o = await openOrder(db, id);
  if (!body.payments.length) throw bad('Escribe cuánto deja');
  await addAdvance(db, user, o, o.customer_name, body.payments);
});
/** Recién al entregar, el pedido se vuelve venta. El anticipo ya está en caja y no se cuenta otra vez. */
api.post('/orders/:id/deliver', 'orders.manage', z.object({ payments: zPayments, dueDate: zDate.nullish(), confirmLowStock: z.boolean().default(false) }), async ({ db, user, id, body: b, can }) => {
  const o = await openOrder(db, id);
  const lines = [];
  for (const i of o.items) {
    const p = await db.one('SELECT stock_mode FROM products WHERE id = $1', [i.product_id]);
    lines.push({ productId: i.product_id, name: i.name, qty: D(i.qty), unitPrice: D(i.unit_price), gross: D(i.total), mode: p.stock_mode });
  }
  const sale = await recordSale(db, user, {
    kind: 'order', customerId: o.customer_id, lines, payments: b.payments, advance: o.advance_paid, orderId: id, dueDate: b.dueDate, notes: o.notes, confirmLowStock: b.confirmLowStock,
  });
  await db.rows(`UPDATE orders SET status = 'delivered', closed_at = now() WHERE id = $1`, [id]);
  await logEvent(db, user, { type: 'order_status', description: `Pedido #${id} de ${o.customer_name}: Entregado`, entity: ['order', id] });
  return clean(await saleDetail(db, sale.id), can);
});
api.post('/orders/:id/cancel', 'orders.manage', z.object({ reason: zReason, refund: z.boolean().default(true) }), async ({ db, user, id, body: b, can }) => {
  const o = await openOrder(db, id);
  const advance = D(o.advance_paid);
  if (advance.gt(0)) {
    if (!can('sales.void')) throw new AppError(403, 'Este pedido tiene anticipo. Pide a la administradora que lo cancele.', 'forbidden');
    if (b.refund) {
      await reverseMoney(db, user, ['order', id], 'refund', `Devolución del anticipo del pedido #${id}`);
      await db.rows(`UPDATE payments SET status = 'refunded' WHERE order_id = $1`, [id]);
    } else await db.rows('UPDATE orders SET advance_retained = advance_paid WHERE id = $1', [id]);
  }
  await db.rows(`UPDATE orders SET status = 'cancelled', closed_at = now() WHERE id = $1`, [id]);
  await logEvent(db, user, {
    type: 'order_status', entity: ['order', id], amount: advance.gt(0) ? advance.toFixed(2) : null,
    description: `Pedido #${id} de ${o.customer_name}: Cancelado. Motivo: ${b.reason}`,
    details: { lines: advance.gt(0) ? [b.refund ? `Se devolvió el anticipo: ${usd(advance)}` : `El anticipo se quedó en el negocio: ${usd(advance)}`] : [] },
  });
});
