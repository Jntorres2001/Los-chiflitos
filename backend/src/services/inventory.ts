import type { Db } from '../db.js';
import type { User } from '../auth.js';
import { bad, conflict } from '../errors.js';
import { D, Decimal, fmtQty, qty4, type Num } from '../money.js';

export type Item = { kind: 'ingredient' | 'product'; id: number };
type MoveType = 'initial' | 'purchase' | 'production_in' | 'production_out' | 'sale' | 'waste' | 'adjustment';
const table = (i: Item) => (i.kind === 'ingredient' ? 'ingredients' : 'products');

export async function unitFactor(db: Db, ingredientId: number, unitId: number) {
  const r = await db.one(
    `SELECT a.factor, a.dimension = b.dimension AS ok, i.name FROM ingredients i JOIN units b ON b.id = i.unit_id, units a
     WHERE i.id = $1 AND a.id = $2`, [ingredientId, unitId]);
  if (!r) throw bad('No encontramos ese ingrediente');
  if (!r.ok) throw bad(`Esa medida no sirve para ${r.name}`);
  return D(r.factor);
}
/** Convierte a unidad base (g, ml, u). */
export async function toBase(db: Db, ingredientId: number, qty: Num, unitId: number) {
  const base = qty4(D(qty).times(await unitFactor(db, ingredientId, unitId)));
  if (base.lte(0)) throw bad('La cantidad es demasiado pequeña');
  return base;
}

/**
 * Única puerta del inventario. Mantiene el costo promedio ponderado.
 * qty positiva entra (con su costo unitario, o null si no se conoce); negativa sale al costo promedio.
 */
export async function moveStock(db: Db, user: User, m: {
  item: Item; qty: Num; unitCost?: Num | null; type: MoveType; ref: [string, number]; note?: string; reversalOf?: number;
}): Promise<{ unitCost: Decimal | null }> {
  const qty = qty4(m.qty);
  const row = await db.one(`SELECT stock_qty, avg_cost FROM ${table(m.item)} WHERE id = $1 FOR UPDATE`, [m.item.id]);
  if (!row) throw bad('No encontramos ese artículo');
  const stock = D(row.stock_qty);
  const avg: Decimal | null = row.avg_cost === null ? null : D(row.avg_cost);
  const after = stock.plus(qty);
  let unitCost = m.unitCost == null ? null : D(m.unitCost).toDecimalPlaces(6);
  let newAvg = avg;

  if (qty.gt(0)) {
    if (unitCost === null) { if (stock.lte(0)) newAvg = m.type === 'production_in' ? null : avg; }
    else if (stock.lte(0) || avg === null) newAvg = unitCost;
    else newAvg = stock.times(avg).plus(qty.times(unitCost)).div(after);
  } else if (m.reversalOf && unitCost !== null && avg !== null && after.gt(0)) {
    // Se deshace una entrada: se retira también el valor con el que entró.
    const value = stock.times(avg).plus(qty.times(unitCost));
    if (value.gte(0)) newAvg = value.div(after);
  } else if (!m.reversalOf) {
    unitCost = avg;
  }
  await db.rows(`UPDATE ${table(m.item)} SET stock_qty = $2, avg_cost = $3 WHERE id = $1`,
    [m.item.id, after.toFixed(4), newAvg?.toFixed(6) ?? null]);
  await db.insert('inventory_movements', {
    ingredient_id: m.item.kind === 'ingredient' ? m.item.id : null, product_id: m.item.kind === 'product' ? m.item.id : null,
    type: m.type, qty: qty.toFixed(4), unit_cost: unitCost?.toFixed(6) ?? null, stock_after: after.toFixed(4),
    ref_type: m.ref[0], ref_id: m.ref[1], note: m.note ?? '', reversal_of: m.reversalOf ?? null, user_id: user.id,
  });
  return { unitCost };
}

export async function reverseStock(db: Db, user: User, ref: [string, number], note: string) {
  const list = await db.rows(
    `SELECT m.* FROM inventory_movements m WHERE ref_type = $1 AND ref_id = $2 AND reversal_of IS NULL
       AND NOT EXISTS (SELECT 1 FROM inventory_movements r WHERE r.reversal_of = m.id) ORDER BY id DESC`, ref);
  for (const m of list) {
    await moveStock(db, user, {
      item: m.ingredient_id ? { kind: 'ingredient', id: m.ingredient_id } : { kind: 'product', id: m.product_id },
      qty: D(m.qty).neg(), unitCost: m.unit_cost, type: m.type, ref, note, reversalOf: m.id,
    });
  }
}

/** Avisa si algo no alcanza. Se puede continuar si la persona lo confirma y los ajustes lo permiten. */
export async function checkStock(db: Db, needs: { item: Item; qty: Num }[], confirmed: boolean) {
  const totals = new Map<string, { item: Item; qty: Decimal }>();
  for (const n of needs) {
    const key = `${n.item.kind}:${n.item.id}`;
    totals.set(key, { item: n.item, qty: D(n.qty).plus(totals.get(key)?.qty ?? 0) });
  }
  const missing: string[] = [];
  for (const { item, qty } of totals.values()) {
    const row = item.kind === 'product'
      ? await db.one(`SELECT name, stock_qty, 1 AS factor, '' AS unit FROM products WHERE id = $1`, [item.id])
      : await db.one(`SELECT i.name, stock_qty, u.factor, u.name AS unit FROM ingredients i JOIN units u ON u.id = i.unit_id WHERE i.id = $1`, [item.id]);
    if (D(row.stock_qty).lt(qty)) {
      const left = Decimal.max(0, D(row.stock_qty)).div(row.factor);
      missing.push(`${row.name}: ${left.isZero() ? 'no queda nada' : `solo quedan ${fmtQty(left)} ${row.unit}`.trim()}`);
    }
  }
  if (!missing.length) return;
  const allowed = (await db.one(`SELECT value FROM settings WHERE key = 'sell_without_stock'`))?.value === true;
  if (!allowed) throw conflict(`No alcanza. ${missing.join('. ')}.`, 'no_stock', { missing });
  if (!confirmed) throw conflict('Según el sistema, no alcanza', 'low_stock', { missing });
}

export async function activeRecipe(db: Db, productId: number) {
  const recipe = await db.one('SELECT * FROM recipes WHERE product_id = $1 AND active', [productId]);
  if (!recipe) return null;
  const items = await db.rows(
    `SELECT ri.ingredient_id, ri.qty, ri.unit_id, ri.qty_base, i.name, i.avg_cost, u.name AS unit
     FROM recipe_items ri JOIN ingredients i ON i.id = ri.ingredient_id JOIN units u ON u.id = ri.unit_id
     WHERE recipe_id = $1 ORDER BY ri.id`, [recipe.id]);
  return { ...recipe, items } as { id: number; version: number; yield_qty: string; notes: string; items: any[] };
}
