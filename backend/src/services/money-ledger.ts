import type { Db } from '../db.js';
import type { User } from '../auth.js';
import { bad, conflict } from '../errors.js';
import { D, money, type Num } from '../money.js';

export type MoneyCategory =
  | 'sale' | 'receivable_payment' | 'order_advance' | 'purchase' | 'supplier_payment' | 'expense' | 'withdrawal'
  | 'other_income' | 'capital' | 'refund' | 'void_return' | 'adjustment' | 'transfer' | 'opening_difference' | 'closing_difference';

export interface Method { id: number; name: string; kind: 'cash' | 'bank' | 'other' }

export async function getMethod(db: Db, id: number, allowInactive = false): Promise<Method> {
  const m = await db.one<Method & { active: boolean }>('SELECT * FROM payment_methods WHERE id = $1', [id]);
  if (!m || (!m.active && !allowInactive)) throw bad('Elige cómo se pagó');
  return m;
}
export const openSession = (db: Db) => db.one<{ id: number; opening_amount: string }>('SELECT * FROM cash_sessions WHERE closed_at IS NULL');

export async function balanceOf(db: Db, methodId: number) {
  return D((await db.one('SELECT sum(amount) AS s FROM cash_movements WHERE payment_method_id = $1', [methodId]))!.s);
}

/** Única puerta por la que entra o sale dinero. El efectivo exige caja abierta y nunca queda en negativo. */
export async function moveMoney(db: Db, user: User, m: {
  method: Method; category: MoneyCategory; amount: Num; ref: [string, number]; description?: string; reversalOf?: number;
}) {
  const amount = money(m.amount);
  if (amount.isZero()) return;
  const session = await openSession(db);
  if (m.method.kind === 'cash' && !session) {
    throw conflict('La caja está cerrada. Ábrela para mover efectivo.', 'cash_closed');
  }
  if (amount.isNegative()) {
    const balance = await balanceOf(db, m.method.id);
    if (balance.plus(amount).isNegative()) {
      throw conflict(
        m.method.kind === 'cash'
          ? `En la caja solo hay $${balance.toFixed(2)}. No alcanza para sacar $${amount.abs().toFixed(2)}.`
          : `En ${m.method.name} solo hay registrados $${balance.toFixed(2)}. Si tienes más dinero ahí, regístralo primero en Caja → Entró dinero.`,
        'no_funds');
    }
  }
  await db.insert('cash_movements', {
    payment_method_id: m.method.id, cash_session_id: session?.id ?? null, category: m.category, amount: amount.toFixed(2),
    description: m.description ?? '', ref_type: m.ref[0], ref_id: m.ref[1], reversal_of: m.reversalOf ?? null, user_id: user.id,
  });
}

/** Movimiento inverso de todo el dinero de una operación. El original queda intacto. */
export async function reverseMoney(db: Db, user: User, ref: [string, number], category: 'refund' | 'void_return', description: string) {
  const list = await db.rows(
    `SELECT m.* FROM cash_movements m WHERE ref_type = $1 AND ref_id = $2 AND reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM cash_movements r WHERE r.reversal_of = m.id)
     ORDER BY amount`, ref);
  for (const m of list) {
    await moveMoney(db, user, {
      method: await getMethod(db, m.payment_method_id, true), category, amount: D(m.amount).neg(), ref, description, reversalOf: m.id,
    });
  }
}
