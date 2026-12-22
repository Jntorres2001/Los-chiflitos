import { z } from 'zod';
import type { Db } from '../db.js';
import type { User } from '../auth.js';
import { bad, conflict, notFound } from '../errors.js';
import { D, Decimal, fmtQty, money, sum, usd, type Num } from '../money.js';
import { zDate, zId, zMoney, zQty, zText } from '../http.js';
import { activeRecipe, checkStock, moveStock, type Item } from './inventory.js';
import { getMethod, moveMoney, openSession } from './money-ledger.js';
import { logEvent } from './events.js';

export const zItems = z.array(z.object({ productId: zId, qty: zQty })).min(1, 'Elige al menos un producto').max(100);
export const zPayments = z.array(z.object({ methodId: zId, amount: zMoney })).max(5).default([]);
export const zSale = z.object({
  kind: z.enum(['normal', 'pending', 'credit']),
  customerId: zId.nullish(),
  label: zText(80),
  items: zItems,
  discount: zMoney.nullish(),
  payments: zPayments,
  expectedTotal: zMoney,
  dueDate: zDate.nullish(),
  notes: zText(),
  confirmLowStock: z.boolean().default(false),
});

export interface Line { productId: number; name: string; qty: Decimal; unitPrice: Decimal; gross: Decimal; mode: string }

/** Precios siempre desde la base de datos, nunca desde el teléfono. Une productos repetidos. */
export async function priceLines(db: Db, items: { productId: number; qty: Num }[]): Promise<Line[]> {
  const merged = new Map<number, Decimal>();
  for (const i of items) merged.set(i.productId, D(i.qty).plus(merged.get(i.productId) ?? 0));
  const lines: Line[] = [];
  for (const [productId, qty] of merged) {
    const p = await db.one('SELECT * FROM products WHERE id = $1', [productId]);
    if (!p || !p.active) throw bad(`${p?.name ?? 'Ese producto'} ya no está a la venta`);
    if (p.price === null) throw bad(`${p.name} todavía no tiene precio`, 'no_price');
    lines.push({ productId, name: p.name, qty, unitPrice: D(p.price), gross: money(qty.times(p.price)), mode: p.stock_mode });
  }
  return lines;
}
export const lineTexts = (lines: { name: string; qty: Num; gross: Num }[]) => lines.map((l) => `${fmtQty(l.qty)} × ${l.name}: ${usd(l.gross)}`);

export async function refreshAccount(db: Db, customerId: number | null | undefined) {
  if (!customerId) return D(0);
  const r = await db.one(
    `UPDATE customer_accounts SET
       total_charged = (SELECT coalesce(sum(original_amount),0) FROM receivables WHERE customer_id = $1 AND status <> 'voided'),
       total_paid    = (SELECT coalesce(sum(amount),0) FROM receivable_payments WHERE customer_id = $1 AND status = 'confirmed'),
       balance       = (SELECT coalesce(sum(balance),0) FROM receivables WHERE customer_id = $1 AND status = 'open')
     WHERE customer_id = $1 RETURNING balance`, [customerId]);
  return D(r.balance);
}
export async function getCustomer(db: Db, id: number) {
  const c = await db.one('SELECT * FROM customers WHERE id = $1', [id]);
  if (!c) throw notFound('a ese cliente');
  return c as { id: number; name: string; phone: string };
}

/** Cierra una venta completa: inventario, cobros, caja y fiado, todo junto o nada. */
export async function recordSale(db: Db, user: User, s: {
  kind: 'normal' | 'pending' | 'credit' | 'order'; customerId?: number | null; label?: string; lines: Line[]; discount?: Num | null;
  payments: { methodId: number; amount: Num }[]; advance?: Num; orderId?: number; dueDate?: string | null; notes?: string; confirmLowStock: boolean;
}) {
  const subtotal = sum(s.lines.map((l) => l.gross));
  if (subtotal.lte(0)) throw bad('El total debe ser mayor que cero');
  const discount = money(s.discount ?? 0);
  if (discount.gte(subtotal)) throw bad('El descuento no puede ser igual o mayor que el total');
  const total = subtotal.minus(discount);
  const advance = money(s.advance ?? 0);
  const paidNow = sum(s.payments.map((p) => p.amount));
  const paid = paidNow.plus(advance);
  if (paid.gt(total)) throw bad(`El pago (${usd(paid)}) es mayor que el total (${usd(total)})`);
  const debt = total.minus(paid);
  if (s.kind === 'normal' && !debt.isZero()) throw bad(`Falta cobrar ${usd(debt)}. Si queda debiendo, anótalo como fiado.`);
  if ((s.kind === 'credit' || s.kind === 'pending') && debt.isZero()) throw bad('Si paga todo, regístralo como venta normal');
  if (s.kind === 'credit' && !s.customerId) throw bad('Elige a qué cliente se le anota');
  const customer = s.customerId ? await getCustomer(db, s.customerId) : null;

  // Qué sale del inventario por cada producto
  const plan: { line: Line; uses: { item: Item; qty: Decimal }[]; known: boolean }[] = [];
  for (const line of s.lines) {
    if (line.mode === 'batch') {
      plan.push({ line, uses: [{ item: { kind: 'product', id: line.productId }, qty: line.qty }], known: true });
    } else {
      const recipe = await activeRecipe(db, line.productId);
      plan.push({
        line, known: !!recipe?.items.length,
        uses: (recipe?.items ?? []).map((i) => ({
          item: { kind: 'ingredient', id: i.ingredient_id }, qty: D(i.qty_base).times(line.qty).div(recipe!.yield_qty).toDecimalPlaces(4),
        })),
      });
    }
  }
  await checkStock(db, plan.flatMap((p) => p.uses), s.confirmLowStock);

  const session = await openSession(db);
  // El costo se conoce al sacar el inventario; se calcula antes para no tener que modificar la venta después.
  const costs: (Decimal | null)[] = [];
  for (const p of plan) {
    let cost: Decimal | null = p.known ? D(0) : null;
    for (const u of p.uses) {
      const t = u.item.kind === 'product' ? 'products' : 'ingredients';
      const avg = (await db.one(`SELECT avg_cost FROM ${t} WHERE id = $1`, [u.item.id])).avg_cost;
      cost = avg === null || cost === null ? null : cost.plus(u.qty.times(avg));
    }
    costs.push(cost?.toDecimalPlaces(4) ?? null);
  }

  const sale = await db.insert('sales', {
    kind: s.kind, payment_status: debt.isZero() ? 'paid' : paid.isZero() ? 'unpaid' : 'partial',
    customer_id: customer?.id ?? null, label: s.label ?? '', order_id: s.orderId ?? null,
    subtotal: subtotal.toFixed(2), discount: discount.toFixed(2), total: total.toFixed(2),
    paid_at_sale: paid.toFixed(2), advance_applied: advance.toFixed(2),
    cost_total: sum(costs.map((c) => c ?? 0)).toFixed(4), cost_complete: costs.every((c) => c !== null),
    notes: s.notes ?? '', cash_session_id: session?.id ?? null, user_id: user.id,
  });

  let shared = D(0);
  for (const [n, p] of plan.entries()) {
    const last = n === plan.length - 1;
    const part = last ? discount.minus(shared) : money(discount.times(p.line.gross).div(subtotal));
    shared = shared.plus(part);
    await db.insert('sale_items', {
      sale_id: sale.id, product_id: p.line.productId, qty: p.line.qty.toFixed(4), unit_price: p.line.unitPrice.toFixed(2),
      total: p.line.gross.minus(part).toFixed(2), cost_total: costs[n]?.toFixed(4) ?? null,
    });
    for (const u of p.uses) await moveStock(db, user, { item: u.item, qty: u.qty.neg(), type: 'sale', ref: ['sale', sale.id] });
  }

  const who = customer?.name ?? s.label ?? '';
  const names: string[] = [];
  for (const p of s.payments) {
    const method = await getMethod(db, p.methodId);
    names.push(method.name);
    await db.insert('payments', { sale_id: sale.id, payment_method_id: method.id, amount: money(p.amount).toFixed(2), user_id: user.id });
    await moveMoney(db, user, { method, category: 'sale', amount: p.amount, ref: ['sale', sale.id], description: `Venta #${sale.id}${who ? ` · ${who}` : ''}` });
  }
  if (debt.gt(0)) {
    await db.insert('receivables', {
      customer_id: customer?.id ?? null, label: s.label ?? '', sale_id: sale.id, original_amount: debt.toFixed(2), balance: debt.toFixed(2),
      due_date: s.dueDate ?? null, notes: s.notes ?? '', user_id: user.id,
    });
    await refreshAccount(db, customer?.id);
  }
  const lines = lineTexts(s.lines);
  if (discount.gt(0)) lines.push(`Descuento: −${usd(discount)}`);
  if (advance.gt(0)) lines.push(`Anticipo ya recibido: ${usd(advance)}`);
  if (paidNow.gt(0)) lines.push(`Pagó ahora: ${usd(paidNow)}`);
  if (debt.gt(0)) lines.push(`Queda debiendo: ${usd(debt)}`);
  await logEvent(db, user, {
    type: debt.gt(0) && customer ? 'credit_sale' : 'sale',
    description: debt.gt(0)
      ? `${who || 'Cliente'} llevó ${usd(total)} y quedó debiendo ${usd(debt)}`
      : `Venta #${sale.id}${s.orderId ? ` del pedido #${s.orderId}` : ''}${who ? ` a ${who}` : ''}: ${s.lines.map((l) => `${fmtQty(l.qty)} ${l.name}`).join(', ')}`,
    entity: ['sale', sale.id], amount: total.toFixed(2), method: names.join(' y ') || null, details: { lines },
  });
  return sale as { id: number };
}

/** Todo lo que necesita un comprobante de venta. */
export async function saleDetail(db: Db, id: number) {
  const sale = await db.one(
    `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, u.full_name AS user_name,
       r.id AS receivable_id, r.balance AS debt, r.original_amount AS debt_original, r.due_date, a.balance AS customer_balance
     FROM sales s JOIN users u ON u.id = s.user_id LEFT JOIN customers c ON c.id = s.customer_id
     LEFT JOIN customer_accounts a ON a.customer_id = c.id LEFT JOIN receivables r ON r.sale_id = s.id WHERE s.id = $1`, [id]);
  if (!sale) throw notFound('esa venta');
  sale.items = await db.rows(
    `SELECT i.product_id, i.qty, i.unit_price, i.total, i.cost_total, p.name FROM sale_items i JOIN products p ON p.id = i.product_id WHERE sale_id = $1 ORDER BY i.id`, [id]);
  sale.payments = await db.rows(
    `SELECT p.amount, p.status, p.created_at, m.name AS method, p.order_id IS NOT NULL AS advance FROM payments p JOIN payment_methods m ON m.id = p.payment_method_id
     WHERE p.sale_id = $1 OR p.order_id = $2 ORDER BY p.id`, [id, sale.order_id]);
  return sale;
}

/** Aplica un abono a las deudas, de la más antigua a la más nueva. */
export async function collect(db: Db, user: User, c: { customerId?: number | null; receivableId?: number | null; amount: Num; methodId: number; notes: string }) {
  const debts = await db.rows(
    `SELECT * FROM receivables WHERE status = 'open' AND ${c.receivableId ? 'id = $1' : 'customer_id = $1'} ORDER BY created_at, id FOR UPDATE`,
    [c.receivableId ?? c.customerId]);
  const owed = sum(debts.map((d) => d.balance));
  if (owed.isZero()) throw conflict('No tiene deudas pendientes', 'no_debt');
  const amount = money(c.amount);
  if (amount.gt(owed)) throw bad(`Solo debe ${usd(owed)}. No se puede abonar más que eso.`);
  const customerId: number | null = debts[0].customer_id;
  const name = customerId ? (await getCustomer(db, customerId)).name : debts[0].label || 'Cliente';
  const method = await getMethod(db, c.methodId);
  const after = customerId && c.receivableId
    ? D((await db.one(`SELECT balance FROM customer_accounts WHERE customer_id = $1`, [customerId])).balance).minus(amount) : owed.minus(amount);
  const payment = await db.insert('receivable_payments', {
    customer_id: customerId, amount: amount.toFixed(2), payment_method_id: method.id, balance_after: after.toFixed(2), notes: c.notes, user_id: user.id,
  });
  let left = amount;
  for (const d of debts) {
    if (left.isZero()) break;
    const part = Decimal.min(left, d.balance);
    left = left.minus(part);
    const balance = D(d.balance).minus(part);
    await db.insert('receivable_payment_allocations', { payment_id: payment.id, receivable_id: d.id, amount: part.toFixed(2) });
    await db.rows('UPDATE receivables SET balance = $2, status = $3 WHERE id = $1', [d.id, balance.toFixed(2), balance.isZero() ? 'paid' : 'open']);
    if (d.sale_id) await db.rows('UPDATE sales SET payment_status = $2 WHERE id = $1', [d.sale_id, balance.isZero() ? 'paid' : 'partial']);
  }
  await moveMoney(db, user, { method, category: 'receivable_payment', amount, ref: ['receivable_payment', payment.id], description: `Abono de ${name}` });
  await refreshAccount(db, customerId);
  await logEvent(db, user, {
    type: 'receivable_payment', description: after.isZero() ? `${name} pagó toda su deuda` : `${name} abonó ${usd(amount)} y le falta ${usd(after)}`,
    entity: ['receivable_payment', payment.id], amount: amount.toFixed(2), method: method.name,
    details: { lines: [`Debía: ${usd(after.plus(amount))}`, `Abonó: ${usd(amount)}`, `Le falta: ${usd(after)}`, ...(c.notes ? [c.notes] : [])] },
  });
  return paymentDetail(db, payment.id);
}
export async function paymentDetail(db: Db, id: number) {
  const p = await db.one(
    `SELECT p.*, c.phone AS customer_phone, m.name AS method, u.full_name AS user_name,
       coalesce(c.name, (SELECT nullif(r.label,'') FROM receivable_payment_allocations a JOIN receivables r ON r.id = a.receivable_id WHERE a.payment_id = p.id LIMIT 1), 'Cliente') AS customer_name
     FROM receivable_payments p LEFT JOIN customers c ON c.id = p.customer_id JOIN payment_methods m ON m.id = p.payment_method_id
     JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id]);
  if (!p) throw notFound('ese abono');
  return p;
}
