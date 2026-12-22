import type { Db } from '../db.js';
import type { User } from '../auth.js';
import { conflict, notFound } from '../errors.js';
import { D, usd } from '../money.js';
import { checkStock, reverseStock } from './inventory.js';
import { reverseMoney } from './money-ledger.js';
import { refreshAccount } from './sales.js';
import { logEvent } from './events.js';

const TABLES = {
  sale: ['sales', 'la venta'], receivable_payment: ['receivable_payments', 'el abono'], receivable: ['receivables', 'la deuda anterior'],
  purchase: ['purchases', 'la compra'], supplier_payment: ['supplier_payments', 'el pago a proveedor'],
  expense: ['expenses', 'el gasto'], withdrawal: ['personal_withdrawals', 'el retiro'], income: ['other_incomes', 'el ingreso'],
  transfer: ['account_transfers', 'el paso de dinero'], production: ['production_batches', 'la preparación'], waste: ['waste_records', 'el desperdicio'],
} as const;
export type Voidable = keyof typeof TABLES;
export const VOIDABLE = Object.keys(TABLES) as [Voidable, ...Voidable[]];

/** Lo que hay que sacar otra vez del inventario al deshacer una entrada debe seguir ahí. */
async function ensureStillThere(db: Db, ref: [string, number], message: string) {
  const rows = await db.rows(`SELECT ingredient_id, product_id, qty FROM inventory_movements WHERE ref_type = $1 AND ref_id = $2 AND qty > 0 AND reversal_of IS NULL`, ref);
  try {
    await checkStock(db, rows.map((r) => ({ item: r.product_id ? { kind: 'product', id: r.product_id } : { kind: 'ingredient', id: r.ingredient_id }, qty: r.qty })), false);
  } catch { throw conflict(message, 'already_used'); }
}

/** Anula una operación con movimientos inversos. El registro original nunca se borra. */
export async function voidOperation(db: Db, user: User, entity: Voidable, id: number, reason: string) {
  const [table, label] = TABLES[entity];
  const row = await db.one(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
  if (!row) throw notFound('esa operación');
  if (row.status === 'voided') throw conflict('Esa operación ya estaba anulada', 'already_void');
  const note = `Anulación: ${reason}`;
  let amount: string | null = row.amount ?? row.total ?? null;

  switch (entity) {
    case 'sale': {
      const debt = await db.one('SELECT * FROM receivables WHERE sale_id = $1', [id]);
      if (debt && !D(debt.balance).eq(debt.original_amount)) {
        throw conflict('Esta venta ya tiene abonos. Primero anula los abonos del cliente.', 'has_payments');
      }
      await reverseStock(db, user, ['sale', id], note);
      await reverseMoney(db, user, ['sale', id], 'refund', `Devolución de la venta #${id}`);
      await db.rows(`UPDATE payments SET status = 'refunded' WHERE sale_id = $1`, [id]);
      if (row.order_id) {
        await reverseMoney(db, user, ['order', row.order_id], 'refund', `Devolución del anticipo del pedido #${row.order_id}`);
        await db.rows(`UPDATE payments SET status = 'refunded' WHERE order_id = $1`, [row.order_id]);
        await db.rows(`UPDATE orders SET status = 'cancelled' WHERE id = $1`, [row.order_id]);
      }
      if (debt) await db.rows(`UPDATE receivables SET status = 'voided', balance = 0 WHERE id = $1`, [debt.id]);
      break;
    }
    case 'receivable_payment':
      for (const a of await db.rows('SELECT * FROM receivable_payment_allocations WHERE payment_id = $1', [id])) {
        const r = await db.one(`UPDATE receivables SET balance = balance + $2, status = 'open' WHERE id = $1 RETURNING *`, [a.receivable_id, a.amount]);
        if (r.sale_id) {
          await db.rows(`UPDATE sales SET payment_status = CASE WHEN paid_at_sale + $2::numeric - $3::numeric > 0 THEN 'partial' ELSE 'unpaid' END WHERE id = $1`,
            [r.sale_id, r.original_amount, r.balance]);
        }
      }
      await reverseMoney(db, user, ['receivable_payment', id], 'refund', `Devolución del abono #${id}`);
      break;
    case 'receivable':
      if (row.sale_id) throw conflict('Para quitar esta deuda, anula la venta', 'use_sale');
      if (!D(row.balance).eq(row.original_amount)) throw conflict('Esta deuda ya tiene abonos. Primero anula los abonos.', 'has_payments');
      amount = row.original_amount;
      break;
    case 'purchase':
      if (await db.one(`SELECT 1 FROM supplier_payments WHERE purchase_id = $1 AND status = 'confirmed' AND NOT at_purchase`, [id])) {
        throw conflict('Esta compra ya tiene pagos posteriores. Primero anula esos pagos.', 'has_payments');
      }
      await ensureStillThere(db, ['purchase', id], 'Ya usaste parte de estos ingredientes. Corrige el inventario con un conteo en lugar de anular la compra.');
      await reverseStock(db, user, ['purchase', id], note);
      await reverseMoney(db, user, ['purchase', id], 'void_return', `Compra #${id} anulada`);
      await db.rows(`UPDATE supplier_payments SET status = 'voided' WHERE purchase_id = $1`, [id]);
      break;
    case 'supplier_payment':
      if (row.at_purchase) throw conflict('Este pago es parte de la compra. Anula la compra.', 'use_purchase');
      await db.rows(`UPDATE purchases SET balance = balance + $2, payment_status = CASE WHEN balance + $2 = total THEN 'unpaid' ELSE 'partial' END WHERE id = $1`, [row.purchase_id, row.amount]);
      await reverseMoney(db, user, ['supplier_payment', id], 'void_return', `Pago a proveedor #${id} anulado`);
      break;
    case 'production': {
      const wastes = await db.rows(`SELECT id FROM waste_records WHERE batch_id = $1 AND status = 'confirmed'`, [id]);
      for (const w of wastes) await voidOperation(db, user, 'waste', w.id, reason);
      await ensureStillThere(db, ['production', id], 'Ya se vendió parte de esta preparación. Corrige el inventario con un conteo.');
      await reverseStock(db, user, ['production', id], note);
      amount = row.total_cost;
      break;
    }
    case 'waste':
      await reverseStock(db, user, ['waste', id], note);
      amount = row.cost;
      break;
    default: // gasto, retiro, ingreso, paso de dinero
      await reverseMoney(db, user, [entity, id], 'void_return', `Se anuló ${label} #${id}`);
  }
  if (entity !== 'receivable') await db.rows(`UPDATE ${table} SET status = 'voided' WHERE id = $1`, [id]);
  else await db.rows(`UPDATE receivables SET status = 'voided', balance = 0 WHERE id = $1`, [id]);
  await refreshAccount(db, row.customer_id);

  const original = await db.one(
    `SELECT id, description FROM audit_logs WHERE entity_type = $1 AND entity_id = $2 AND type <> 'void' ORDER BY id LIMIT 1`, [entity, id]);
  await logEvent(db, user, {
    type: 'void', description: `Se anuló ${label} #${id}${amount ? ` de ${usd(amount)}` : ''}. Motivo: ${reason}`,
    entity: [entity, id], amount: amount ? D(amount).toFixed(2) : null, reverses: original?.id ?? null,
    details: { lines: original ? [`Operación original: ${original.description}`] : [] },
  });
}
