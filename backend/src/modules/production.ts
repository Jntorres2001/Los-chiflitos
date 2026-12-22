import { z } from 'zod';
import { bad, notFound } from '../errors.js';
import { Api, zId, zQty, zText, dateRange } from '../http.js';
import { D, Decimal, fmtQty, usd } from '../money.js';
import { logEvent } from '../services/events.js';
import { activeRecipe, checkStock, moveStock, toBase } from '../services/inventory.js';
import { recordWaste, zWasteReason } from './catalog.js';

const api = new Api();
export const productionRouter = api.router;

api.post('/production', 'production.create', z.object({
  productId: zId, qty: zQty,
  /** Si no se envía, se usan las cantidades de la receta en proporción. */
  items: z.array(z.object({ ingredientId: zId, qty: zQty, unitId: zId })).max(50).nullish(),
  wasted: z.object({ qty: zQty, reason: zWasteReason }).nullish(),
  notes: zText(), confirmLowStock: z.boolean().default(false),
}), async (ctx) => {
  const { db, user, body: b } = ctx;
  const p = await db.one('SELECT * FROM products WHERE id = $1', [b.productId]);
  if (!p) throw notFound('ese producto');
  if (p.stock_mode === 'on_demand') throw bad(`${p.name} se prepara al momento de vender. No hace falta registrarlo aquí.`);
  if (b.wasted && D(b.wasted.qty).gt(b.qty)) throw bad('No se pueden dañar más de las que se prepararon');
  const recipe = await activeRecipe(db, p.id);
  const uses: { id: number; qty: Decimal }[] = [];
  if (b.items) {
    if (new Set(b.items.map((i) => i.ingredientId)).size !== b.items.length) throw bad('Hay un ingrediente repetido');
    for (const i of b.items) uses.push({ id: i.ingredientId, qty: await toBase(db, i.ingredientId, i.qty, i.unitId) });
  } else {
    for (const i of recipe?.items ?? []) uses.push({ id: i.ingredient_id, qty: D(i.qty_base).times(b.qty).div(recipe!.yield_qty).toDecimalPlaces(4) });
  }
  await checkStock(db, uses.map((u) => ({ item: { kind: 'ingredient', id: u.id }, qty: u.qty })), b.confirmLowStock);

  let cost: Decimal | null = uses.length ? D(0) : null;
  const lines: string[] = [];
  const costs = new Map<number, string | null>();
  for (const u of uses) {
    const i = await db.one('SELECT i.name, i.avg_cost, un.name AS unit, un.factor FROM ingredients i JOIN units un ON un.id = i.unit_id WHERE i.id = $1', [u.id]);
    costs.set(u.id, i.avg_cost);
    cost = i.avg_cost === null || cost === null ? null : cost.plus(u.qty.times(i.avg_cost));
    lines.push(`${i.name}: ${fmtQty(u.qty.div(i.factor))} ${i.unit}`);
  }
  const batch = await db.insert('production_batches', { product_id: p.id, recipe_id: recipe?.id ?? null, qty: b.qty, total_cost: cost?.toFixed(4) ?? null, notes: b.notes, user_id: user.id });
  for (const u of uses) {
    await db.insert('production_batch_items', { batch_id: batch.id, ingredient_id: u.id, qty_base: u.qty.toFixed(4), unit_cost: costs.get(u.id) ?? null });
    await moveStock(db, user, { item: { kind: 'ingredient', id: u.id }, qty: u.qty.neg(), type: 'production_out', ref: ['production', batch.id] });
  }
  await moveStock(db, user, { item: { kind: 'product', id: p.id }, qty: b.qty, unitCost: cost?.div(b.qty) ?? null, type: 'production_in', ref: ['production', batch.id] });
  lines.push(cost === null ? 'Costo: todavía no se conoce' : `Costo total: ${usd(cost)}`);
  await logEvent(db, user, { type: 'production', description: `Se prepararon ${fmtQty(b.qty)} ${p.name}`, entity: ['production', batch.id], amount: cost?.toFixed(2) ?? null, details: { lines } });
  if (b.wasted) await recordWaste(ctx, { item: { kind: 'product', id: p.id }, qtyBase: D(b.wasted.qty), reason: b.wasted.reason, notes: '', batchId: batch.id });
  const after = await db.one('SELECT stock_qty FROM products WHERE id = $1', [p.id]);
  return { id: batch.id, stock: fmtQty(after.stock_qty), total_cost: ctx.can('recipes.manage') ? cost?.toFixed(4) ?? null : null };
});
api.get('/production', 'production.create', async ({ db, query, can }) => {
  const { from, to } = await dateRange(query, db);
  const rows = await db.rows(
    `SELECT b.id, b.created_at, b.qty, b.total_cost, b.status, p.name, u.full_name AS user_name, r.version,
       (SELECT coalesce(sum(qty_base),0) FROM waste_records w WHERE w.batch_id = b.id AND w.status = 'confirmed') AS wasted
     FROM production_batches b JOIN products p ON p.id = b.product_id JOIN users u ON u.id = b.user_id LEFT JOIN recipes r ON r.id = b.recipe_id
     WHERE b.created_at::date BETWEEN $1 AND $2 ORDER BY b.id DESC LIMIT 300`, [from, to]);
  if (!can('recipes.manage')) rows.forEach((r) => delete r.total_cost);
  return rows;
});
