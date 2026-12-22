import { z } from 'zod';
import { bad, conflict, notFound } from '../errors.js';
import { Api, dateRange, zDate, zId, zMoney, zName, zText } from '../http.js';
import { D, fmtQty, money, sum, usd } from '../money.js';
import { logEvent } from '../services/events.js';
import { moveStock, toBase } from '../services/inventory.js';
import { getMethod, moveMoney } from '../services/money-ledger.js';
import { zPayments } from '../services/sales.js';

const api = new Api();
export const purchasesRouter = api.router;

const ITEMS = `(SELECT string_agg(trim_scale(i.qty) || ' ' || CASE WHEN i.qty = 1 THEN regexp_replace(regexp_replace(u.name, 'dades$', 'dad'), '^(\\w+)s\\M', '\\1') ELSE u.name END || ' de ' || g.name, ', ' ORDER BY i.id) FROM purchase_items i JOIN ingredients g ON g.id = i.ingredient_id JOIN units u ON u.id = i.unit_id WHERE i.purchase_id = p.id)`;

api.post('/purchases', 'purchases.manage', z.object({
  supplierId: zId.nullish(),
  items: z.array(z.object({ ingredientId: zId, qty: zQtyIn(), unitId: zId, total: zMoney })).min(1, 'Agrega al menos un ingrediente').max(60),
  payments: zPayments, dueDate: zDate.nullish(), notes: zText(),
}), async ({ db, user, body: b }) => {
  const supplier = b.supplierId ? await db.one('SELECT * FROM suppliers WHERE id = $1', [b.supplierId]) : null;
  if (b.supplierId && !supplier) throw notFound('a ese proveedor');
  const total = sum(b.items.map((i) => i.total));
  const paid = sum(b.payments.map((p) => p.amount));
  if (paid.gt(total)) throw bad(`Pagaste ${usd(paid)}, pero la compra es de ${usd(total)}`);
  const balance = total.minus(paid);
  if (balance.gt(0) && !supplier) throw bad('Si queda debiendo, elige a qué proveedor');
  const p = await db.insert('purchases', {
    supplier_id: supplier?.id ?? null, total: total.toFixed(2), balance: balance.toFixed(2),
    payment_status: balance.isZero() ? 'paid' : paid.isZero() ? 'unpaid' : 'partial', due_date: b.dueDate ?? null, notes: b.notes, user_id: user.id,
  });
  const lines: string[] = [];
  for (const i of b.items) {
    const base = await toBase(db, i.ingredientId, i.qty, i.unitId);
    const cost = D(i.total).div(base).toDecimalPlaces(6);
    await db.insert('purchase_items', { purchase_id: p.id, ingredient_id: i.ingredientId, qty: i.qty, unit_id: i.unitId, qty_base: base.toFixed(4), total: i.total });
    await moveStock(db, user, { item: { kind: 'ingredient', id: i.ingredientId }, qty: base, unitCost: cost, type: 'purchase', ref: ['purchase', p.id] });
    const last = await db.one('SELECT new_value FROM price_history WHERE ingredient_id = $1 ORDER BY id DESC LIMIT 1', [i.ingredientId]);
    await db.insert('price_history', { ingredient_id: i.ingredientId, purchase_id: p.id, old_value: last?.new_value ?? null, new_value: cost.toFixed(6), user_id: user.id });
    const n = await db.one('SELECT i.name, u.name AS unit FROM ingredients i, units u WHERE i.id = $1 AND u.id = $2', [i.ingredientId, i.unitId]);
    lines.push(`${n.name}: ${fmtQty(i.qty)} ${n.unit} por ${usd(i.total)}`);
  }
  const names: string[] = [];
  for (const pay of b.payments) {
    const method = await getMethod(db, pay.methodId);
    names.push(method.name);
    await db.insert('supplier_payments', { purchase_id: p.id, payment_method_id: method.id, amount: money(pay.amount).toFixed(2), at_purchase: true, user_id: user.id });
    await moveMoney(db, user, { method, category: 'purchase', amount: D(pay.amount).neg(), ref: ['purchase', p.id], description: `Compra #${p.id}${supplier ? ` · ${supplier.name}` : ''}` });
  }
  if (balance.gt(0)) lines.push(`Se quedó debiendo: ${usd(balance)}`);
  await logEvent(db, user, {
    type: 'purchase', description: `Compra #${p.id}${supplier ? ` a ${supplier.name}` : ''}${balance.gt(0) ? `, se debe ${usd(balance)}` : ''}`,
    entity: ['purchase', p.id], amount: total.toFixed(2), method: names.join(' y ') || null, details: { lines },
  });
  return { id: p.id, total: total.toFixed(2), balance: balance.toFixed(2) };
});
function zQtyIn() {
  return z.union([z.string(), z.number()]).transform((v) => String(v).trim().replace(',', '.'))
    .refine((s) => /^\d{1,7}(\.\d{1,4})?$/.test(s) && D(s).gt(0), 'Escribe cuánto compraste');
}
api.get('/purchases', 'purchases.manage', async ({ db, query }) => {
  const { from, to } = await dateRange(query, db);
  return db.rows(`SELECT p.*, s.name AS supplier, u.full_name AS user_name, ${ITEMS} AS items FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id JOIN users u ON u.id = p.user_id
    WHERE p.created_at::date BETWEEN $1 AND $2 ORDER BY p.id DESC LIMIT 500`, [from, to]);
});
api.post('/purchases/:id/pay', 'purchases.manage', z.object({ amount: zMoney, methodId: zId }), async ({ db, user, id, body: b }) => {
  const p = await db.one(`SELECT p.*, s.name AS supplier FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = $1`, [id]);
  if (!p) throw notFound('esa compra');
  if (p.status === 'voided') throw conflict('Esa compra está anulada');
  if (D(b.amount).gt(p.balance)) throw bad(`Solo se debe ${usd(p.balance)}`);
  const method = await getMethod(db, b.methodId);
  const left = D(p.balance).minus(b.amount);
  const pay = await db.insert('supplier_payments', { purchase_id: id, payment_method_id: method.id, amount: b.amount, at_purchase: false, user_id: user.id });
  await db.rows('UPDATE purchases SET balance = $2, payment_status = $3 WHERE id = $1', [id, left.toFixed(2), left.isZero() ? 'paid' : 'partial']);
  await moveMoney(db, user, { method, category: 'supplier_payment', amount: D(b.amount).neg(), ref: ['supplier_payment', pay.id], description: `Pago a ${p.supplier}` });
  await logEvent(db, user, { type: 'supplier_payment', description: `Se pagó a ${p.supplier}${left.isZero() ? '. Ya no se le debe esa compra' : `. Se le debe todavía ${usd(left)}`}`, entity: ['supplier_payment', pay.id], amount: b.amount, method: method.name, details: { lines: [`Compra #${id}`] } });
  return { id: pay.id };
});

// ───────────── Proveedores ─────────────
api.get('/suppliers', 'purchases.manage', ({ db }) => db.rows(
  `SELECT s.*, coalesce(sum(p.balance) FILTER (WHERE p.status = 'confirmed'), 0) AS debt, max(p.created_at) FILTER (WHERE p.status = 'confirmed') AS last_purchase
   FROM suppliers s LEFT JOIN purchases p ON p.supplier_id = s.id GROUP BY s.id ORDER BY s.active DESC, lower(s.name)`));
const zSupplier = z.object({ name: zName, phone: zText(30), address: zText(200), supplies: zText(300), active: z.boolean().default(true) });
api.post('/suppliers', 'purchases.manage', zSupplier, async ({ db, user, body }) => {
  const s = await db.insert('suppliers', body);
  await logEvent(db, user, { type: 'supplier', description: `Proveedor nuevo: ${body.name}`, entity: ['supplier', s.id] });
  return { id: s.id, name: s.name };
});
api.put('/suppliers/:id', 'purchases.manage', zSupplier, async ({ db, user, id, body: b }) => {
  const r = await db.one('UPDATE suppliers SET name=$2, phone=$3, address=$4, supplies=$5, active=$6 WHERE id=$1 RETURNING id', [id, b.name, b.phone, b.address, b.supplies, b.active]);
  if (!r) throw notFound('a ese proveedor');
  await logEvent(db, user, { type: 'supplier', description: `Se corrigieron los datos de ${b.name}`, entity: ['supplier', id] });
});
api.get('/suppliers/:id', 'purchases.manage', async ({ db, id }) => {
  const supplier = await db.one('SELECT * FROM suppliers WHERE id = $1', [id]);
  if (!supplier) throw notFound('a ese proveedor');
  return {
    supplier,
    purchases: await db.rows(`SELECT p.*, ${ITEMS} AS items FROM purchases p WHERE supplier_id = $1 ORDER BY id DESC LIMIT 100`, [id]),
    prices: await db.rows(
      `SELECT g.name, u.name AS unit, h.new_value * u.factor AS price, h.old_value * u.factor AS before, h.created_at FROM price_history h JOIN purchases p ON p.id = h.purchase_id
       JOIN ingredients g ON g.id = h.ingredient_id JOIN units u ON u.id = g.unit_id WHERE p.supplier_id = $1 AND p.status = 'confirmed' ORDER BY h.id DESC LIMIT 60`, [id]),
  };
});
