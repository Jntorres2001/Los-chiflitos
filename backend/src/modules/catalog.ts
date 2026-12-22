import { z } from 'zod';
import type { Db } from '../db.js';
import type { User } from '../auth.js';
import { db as rootDb } from '../db.js';
import { bad, conflict, notFound } from '../errors.js';
import { Api, zId, zMoney, zMoney0, zName, zQty, zQty0, zText, type Ctx } from '../http.js';
import { D, Decimal, fmtQty, usd, type Num } from '../money.js';
import { logEvent } from '../services/events.js';
import { activeRecipe, moveStock, toBase, type Item } from '../services/inventory.js';

const api = new Api();
export const catalogRouter = api.router;

api.get('/lists', null, async ({ db }) => ({
  units: await db.rows('SELECT * FROM units ORDER BY dimension, factor'),
  methods: await db.rows('SELECT * FROM payment_methods ORDER BY id'),
  categories: await db.rows('SELECT * FROM categories ORDER BY id'),
  expenseCategories: await db.rows('SELECT * FROM expense_categories ORDER BY id'),
  settings: Object.fromEntries((await db.rows('SELECT * FROM settings')).map((s) => [s.key, s.value])),
}));

// ───────────── Productos ─────────────
/** Costo de una unidad según la receta actual y el costo promedio de hoy. */
export async function estimatedCost(db: Db, product: { id: number; stock_mode: string; avg_cost: string | null }) {
  const recipe = await activeRecipe(db, product.id);
  if (recipe?.items.length) {
    if (recipe.items.some((i) => i.avg_cost === null)) return null;
    return recipe.items.reduce((a, i) => a.plus(D(i.qty_base).times(i.avg_cost)), D(0)).div(recipe.yield_qty);
  }
  return product.avg_cost === null ? null : D(product.avg_cost);
}
api.get('/products', 'products.view', async ({ db, can }) => {
  const list = await db.rows(
    `SELECT p.id, p.name, p.category_id, c.name AS category, p.price, p.description, p.stock_mode, p.stock_qty, p.avg_cost, p.active,
       extract(epoch FROM ph.updated_at)::int AS photo, EXISTS (SELECT 1 FROM recipes r WHERE r.product_id = p.id AND r.active) AS has_recipe,
       (SELECT coalesce(sum(i.qty),0) FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.product_id = p.id AND s.status = 'confirmed' AND s.created_at > now() - interval '30 days') AS sold_30
     FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN product_photos ph ON ph.product_id = p.id ORDER BY p.active DESC, sold_30 DESC, p.id`);
  for (const p of list) {
    if (can('recipes.manage')) p.cost = (await estimatedCost(db, p))?.toFixed(4) ?? null;
    delete p.avg_cost;
  }
  return list;
});
const zProduct = z.object({
  name: zName, categoryId: zId, price: zMoney.nullish(), description: zText(), stockMode: z.enum(['batch', 'on_demand']), active: z.boolean().default(true),
});
async function setPrice(db: Db, user: User, p: { id: number; name: string; price: string | null }, price: Num) {
  if (p.price !== null && D(p.price).eq(price)) return;
  await db.rows('UPDATE products SET price = $2 WHERE id = $1', [p.id, String(price)]);
  await db.insert('price_history', { product_id: p.id, old_value: p.price, new_value: String(price), user_id: user.id });
  await logEvent(db, user, {
    type: 'price_change', entity: ['product', p.id], amount: price,
    description: p.price === null ? `${p.name} ahora cuesta ${usd(price)}` : `${p.name} cambió de ${usd(p.price)} a ${usd(price)}`,
  });
}
api.post('/products', 'products.manage', zProduct, async ({ db, user, body: b }) => {
  const p = await db.insert('products', { name: b.name, category_id: b.categoryId, description: b.description, stock_mode: b.stockMode, active: b.active });
  await logEvent(db, user, { type: 'product_created', description: `Producto nuevo: ${b.name}`, entity: ['product', p.id] });
  if (b.price) await setPrice(db, user, p, b.price);
  return { id: p.id };
});
api.put('/products/:id', 'products.manage', zProduct, async ({ db, user, id, body: b }) => {
  const old = await db.one('SELECT p.*, c.name AS category FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = $1', [id]);
  if (!old) throw notFound('ese producto');
  if (old.stock_mode !== b.stockMode && !D(old.stock_qty).isZero()) {
    throw conflict(`Todavía hay ${fmtQty(old.stock_qty)} en inventario. Déjalo en cero con un conteo antes de cambiar cómo se prepara.`);
  }
  if (old.price !== null && !b.price) throw bad('Escribe el precio');
  await db.rows('UPDATE products SET name=$2, category_id=$3, description=$4, stock_mode=$5, active=$6 WHERE id=$1', [id, b.name, b.categoryId, b.description, b.stockMode, b.active]);
  const lines: string[] = [];
  if (old.name !== b.name) lines.push(`Nombre: ${old.name} → ${b.name}`);
  if (old.category_id !== b.categoryId) lines.push(`Categoría: ${old.category} → ${(await db.one('SELECT name FROM categories WHERE id=$1', [b.categoryId]))?.name}`);
  if (old.description !== b.description) lines.push(`Descripción: ${b.description || '(vacía)'}`);
  if (old.stock_mode !== b.stockMode) lines.push(b.stockMode === 'batch' ? 'Ahora se prepara por tandas' : 'Ahora se prepara al momento');
  if (old.active !== b.active) lines.push(b.active ? 'Volvió a la venta' : 'Ya no se vende');
  if (lines.length) await logEvent(db, user, { type: 'product_updated', description: `Se cambió ${b.name}`, entity: ['product', id], details: { lines } });
  if (b.price) await setPrice(db, user, { id, name: b.name, price: old.price }, b.price);
});
const MIMES: Record<string, number[]> = { 'image/jpeg': [0xff, 0xd8], 'image/png': [0x89, 0x50], 'image/webp': [0x52, 0x49] };
api.post('/products/:id/photo', 'products.manage', z.object({ dataUrl: z.string().max(1_500_000, 'La foto es muy pesada') }), async ({ db, user, id, body }) => {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body.dataUrl);
  const data = m && Buffer.from(m[2], 'base64');
  if (!m || !data || !MIMES[m[1]].every((b, i) => data[i] === b)) throw bad('Esa foto no se puede usar');
  const p = await db.one('SELECT name FROM products WHERE id = $1', [id]);
  if (!p) throw notFound('ese producto');
  await db.rows(`INSERT INTO product_photos (product_id, mime, data) VALUES ($1,$2,$3) ON CONFLICT (product_id) DO UPDATE SET mime = $2, data = $3, updated_at = now()`, [id, m[1], data]);
  await logEvent(db, user, { type: 'product_updated', description: `Foto nueva de ${p.name}`, entity: ['product', id] });
});
catalogRouter.get('/products/:id/photo', async (req, res) => {
  const row = /^\d{1,9}$/.test(req.params.id) && req.user ? await rootDb.one('SELECT mime, data FROM product_photos WHERE product_id = $1', [req.params.id]) : null;
  if (!row) { res.sendStatus(404); return; }
  res.set({ 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable' }).send(row.data);
});

// ───────────── Recetas ─────────────
api.get('/products/:id/recipe', 'production.create', async ({ db, id, can }) => {
  const product = await db.one('SELECT id, name, price, stock_mode, avg_cost, stock_qty FROM products WHERE id = $1', [id]);
  if (!product) throw notFound('ese producto');
  const recipe = await activeRecipe(db, id);
  const costs = can('recipes.manage');
  const cost = costs ? await estimatedCost(db, product) : null;
  return {
    product: { id, name: product.name, price: product.price, stock_mode: product.stock_mode, stock_qty: product.stock_qty },
    recipe: recipe && {
      id: recipe.id, version: recipe.version, yield_qty: recipe.yield_qty, notes: recipe.notes,
      items: recipe.items.map((i) => ({
        ingredient_id: i.ingredient_id, name: i.name, qty: i.qty, unit_id: i.unit_id, unit: i.unit,
        cost: costs && i.avg_cost !== null ? D(i.qty_base).times(i.avg_cost).toFixed(4) : null,
      })),
    },
    unit_cost: cost?.toFixed(4) ?? null,
    versions: costs ? await db.rows(`SELECT r.version, r.yield_qty, r.created_at, r.active, u.full_name AS user_name,
        (SELECT string_agg(trim_scale(ri.qty) || ' ' || CASE WHEN ri.qty = 1 THEN regexp_replace(regexp_replace(un.name, 'dades$', 'dad'), '^(\\w+)s\\M', '\\1') ELSE un.name END || ' de ' || i.name, ', ' ORDER BY ri.id) FROM recipe_items ri JOIN ingredients i ON i.id = ri.ingredient_id JOIN units un ON un.id = ri.unit_id WHERE ri.recipe_id = r.id) AS items
      FROM recipes r JOIN users u ON u.id = r.user_id WHERE product_id = $1 ORDER BY version DESC`, [id]) : [],
  };
});
api.post('/products/:id/recipe', 'recipes.manage', z.object({
  yieldQty: zQty, notes: zText(1000),
  items: z.array(z.object({ ingredientId: zId, qty: zQty, unitId: zId })).min(1, 'Agrega al menos un ingrediente').max(50),
}), async ({ db, user, id, body: b }) => {
  const product = await db.one('SELECT name FROM products WHERE id = $1', [id]);
  if (!product) throw notFound('ese producto');
  if (new Set(b.items.map((i) => i.ingredientId)).size !== b.items.length) throw bad('Hay un ingrediente repetido');
  const last = await db.one('SELECT max(version) AS v FROM recipes WHERE product_id = $1', [id]);
  await db.rows('UPDATE recipes SET active = false WHERE product_id = $1 AND active', [id]);
  const recipe = await db.insert('recipes', { product_id: id, version: (last.v ?? 0) + 1, yield_qty: b.yieldQty, notes: b.notes, user_id: user.id });
  const lines = [`Rinde: ${fmtQty(b.yieldQty)}`];
  for (const i of b.items) {
    await db.insert('recipe_items', { recipe_id: recipe.id, ingredient_id: i.ingredientId, qty: i.qty, unit_id: i.unitId, qty_base: (await toBase(db, i.ingredientId, i.qty, i.unitId)).toFixed(4) });
    const n = await db.one('SELECT i.name, u.name AS unit FROM ingredients i, units u WHERE i.id = $1 AND u.id = $2', [i.ingredientId, i.unitId]);
    lines.push(`${n.name}: ${fmtQty(i.qty)} ${n.unit}`);
  }
  await logEvent(db, user, { type: 'recipe_change', description: `${last.v ? 'Se cambió' : 'Se creó'} la receta de ${product.name}`, entity: ['recipe', recipe.id], details: { lines } });
  return { id: recipe.id };
});

// ───────────── Ingredientes ─────────────
api.get('/ingredients', 'products.view', async ({ db, can }) => (await db.rows(
  `SELECT i.id, i.name, i.unit_id, u.name AS unit, u.dimension, u.factor, i.active, i.stock_qty / u.factor AS stock, i.min_stock / u.factor AS min_stock,
     i.avg_cost * u.factor AS unit_cost, (i.stock_qty <= i.min_stock AND i.min_stock > 0) OR i.stock_qty < 0 AS low,
     EXISTS (SELECT 1 FROM inventory_movements m WHERE m.ingredient_id = i.id) AS started
   FROM ingredients i JOIN units u ON u.id = i.unit_id ORDER BY i.active DESC, i.name`)).map((r) => {
    const out = { ...r, stock: fmtQty(r.stock), min_stock: fmtQty(r.min_stock), unit_cost: r.unit_cost && D(r.unit_cost).toFixed(4) };
    if (!can('inventory.view')) { delete out.stock; delete out.min_stock; delete out.low; }
    if (!can('recipes.manage') && !can('purchases.manage')) delete out.unit_cost;
    return out;
  }));
const zIngredient = z.object({ name: zName, unitId: zId, minStock: zQty0.default('0'), active: z.boolean().default(true) });
api.post('/ingredients', 'purchases.manage', zIngredient, async ({ db, user, body: b }) => {
  const u = await db.one('SELECT factor FROM units WHERE id = $1', [b.unitId]);
  if (!u) throw bad('Elige la medida');
  const i = await db.insert('ingredients', { name: b.name, unit_id: b.unitId, min_stock: D(b.minStock).times(u.factor).toFixed(4) });
  await logEvent(db, user, { type: 'ingredient_created', description: `Ingrediente nuevo: ${b.name}`, entity: ['ingredient', i.id] });
  return { id: i.id };
});
api.put('/ingredients/:id', 'inventory.manage', zIngredient, async ({ db, user, id, body: b }) => {
  const old = await db.one('SELECT i.*, u.dimension, u.factor FROM ingredients i JOIN units u ON u.id = i.unit_id WHERE i.id = $1', [id]);
  const u = await db.one('SELECT * FROM units WHERE id = $1', [b.unitId]);
  if (!old || !u) throw notFound('ese ingrediente');
  if (old.dimension !== u.dimension && await db.one(
    `SELECT 1 FROM inventory_movements WHERE ingredient_id = $1 UNION SELECT 1 FROM recipe_items WHERE ingredient_id = $1 LIMIT 1`, [id])) {
    throw conflict('Este ingrediente ya se usó con otra clase de medida. Crea uno nuevo.');
  }
  await db.rows('UPDATE ingredients SET name=$2, unit_id=$3, min_stock=$4, active=$5 WHERE id=$1', [id, b.name, b.unitId, D(b.minStock).times(u.factor).toFixed(4), b.active]);
  await logEvent(db, user, { type: 'ingredient_updated', description: `Se cambió el ingrediente ${b.name}`, entity: ['ingredient', id], details: { lines: [`Medida: ${u.name}`, `Avisar cuando queden: ${fmtQty(b.minStock)}`, ...(b.active ? [] : ['Ya no se usa'])] } });
});

// ───────────── Inventario ─────────────
const describe = async (db: Db, i: Item) => {
  const r = i.kind === 'product'
    ? await db.one(`SELECT name, stock_qty, stock_mode, 1 AS factor, 'unidades' AS unit FROM products WHERE id = $1`, [i.id])
    : await db.one(`SELECT i.name, i.stock_qty, '' AS stock_mode, u.factor, u.name AS unit FROM ingredients i JOIN units u ON u.id = i.unit_id WHERE i.id = $1`, [i.id]);
  if (!r) throw notFound('ese artículo');
  return r as { name: string; stock_qty: string; stock_mode: string; factor: string; unit: string };
};
const zKind = z.enum(['ingredient', 'product']);
api.post('/inventory/count', 'inventory.manage', z.object({
  kind: zKind, id: zId, counted: zQty0, totalCost: zMoney0.nullish(), reason: zText(),
}), async ({ db, user, body: b }) => {
  const item: Item = { kind: b.kind, id: b.id };
  const a = await describe(db, item);
  if (a.stock_mode === 'on_demand') throw bad(`${a.name} se prepara al momento, no se guarda en inventario`);
  const col = b.kind === 'product' ? 'product_id' : 'ingredient_id';
  const first = !(await db.one(`SELECT 1 FROM inventory_movements WHERE ${col} = $1 LIMIT 1`, [b.id]));
  const counted = D(b.counted).times(a.factor).toDecimalPlaces(4);
  const diff = counted.minus(a.stock_qty);
  const rec = await db.insert('stock_counts', { [col]: b.id, kind: first ? 'initial' : 'count', qty_before: a.stock_qty, qty_counted: counted.toFixed(4), reason: b.reason, user_id: user.id });
  const cost = b.totalCost != null && counted.gt(0) && first ? D(b.totalCost).div(counted) : null;
  if (!diff.isZero()) {
    const avg = (await db.one(`SELECT avg_cost FROM ${b.kind === 'product' ? 'products' : 'ingredients'} WHERE id = $1`, [b.id])).avg_cost;
    await moveStock(db, user, { item, qty: diff, unitCost: diff.gt(0) ? cost ?? avg : null, type: first ? 'initial' : 'adjustment', ref: ['stock_count', rec.id], note: b.reason });
  }
  await logEvent(db, user, {
    type: 'stock_count', entity: ['stock_count', rec.id],
    description: first ? `${a.name}: se empezó con ${fmtQty(b.counted)} ${a.unit}` : diff.isZero() ? `Conteo de ${a.name}: cuadró en ${fmtQty(b.counted)} ${a.unit}`
      : `Conteo de ${a.name}: había ${fmtQty(D(a.stock_qty).div(a.factor))} y se contó ${fmtQty(b.counted)} ${a.unit}`,
    details: { lines: b.reason ? [b.reason] : [] },
  });
});
api.get('/inventory/movements', 'inventory.view', async ({ db, query }) => {
  const kind = zKind.parse(query.kind);
  const a = await describe(db, { kind, id: Number(query.id) || 0 });
  const TYPES: Record<string, string> = { initial: 'Cantidad inicial', purchase: 'Compra', production_in: 'Preparado', production_out: 'Usado al preparar', sale: 'Vendido', waste: 'Desperdicio', adjustment: 'Conteo' };
  return {
    name: a.name, unit: a.unit, stock: fmtQty(D(a.stock_qty).div(a.factor)),
    rows: (await db.rows(`SELECT m.*, u.full_name AS user_name FROM inventory_movements m JOIN users u ON u.id = m.user_id WHERE ${kind === 'product' ? 'product_id' : 'ingredient_id'} = $1 ORDER BY m.id DESC LIMIT 100`, [query.id]))
      .map((m) => ({ id: m.id, created_at: m.created_at, user_name: m.user_name, type: TYPES[m.type] + (m.reversal_of ? ' (anulado)' : ''), qty: fmtQty(D(m.qty).div(a.factor)), after: fmtQty(D(m.stock_after).div(a.factor)), note: m.note })),
  };
});

/** Saca un desperdicio del inventario una sola vez y calcula cuánto costó. */
export async function recordWaste(ctx: Pick<Ctx, 'db' | 'user'>, w: { item: Item; qtyBase: Decimal; reason: string; notes: string; batchId?: number }) {
  const { db, user } = ctx;
  const a = await describe(db, w.item);
  const uses: { item: Item; qty: Decimal }[] = [];
  if (a.stock_mode === 'on_demand') {
    const recipe = await activeRecipe(db, w.item.id);
    for (const i of recipe?.items ?? []) uses.push({ item: { kind: 'ingredient', id: i.ingredient_id }, qty: D(i.qty_base).times(w.qtyBase).div(recipe!.yield_qty) });
  } else uses.push({ item: w.item, qty: w.qtyBase });
  let cost: Decimal | null = uses.length ? D(0) : null;
  for (const u of uses) {
    const avg = (await db.one(`SELECT avg_cost FROM ${u.item.kind === 'product' ? 'products' : 'ingredients'} WHERE id = $1`, [u.item.id])).avg_cost;
    cost = avg === null || cost === null ? null : cost.plus(u.qty.times(avg));
  }
  const rec = await db.insert('waste_records', {
    [w.item.kind === 'product' ? 'product_id' : 'ingredient_id']: w.item.id, batch_id: w.batchId ?? null, qty_base: w.qtyBase.toFixed(4),
    reason: w.reason, notes: w.notes, cost: cost?.toFixed(4) ?? null, user_id: user.id,
  });
  for (const u of uses) await moveStock(db, user, { item: u.item, qty: u.qty.neg(), type: 'waste', ref: ['waste', rec.id] });
  await logEvent(db, user, {
    type: 'waste', entity: ['waste', rec.id], amount: cost?.toFixed(2) ?? null,
    description: `Se perdió: ${fmtQty(w.qtyBase.div(a.factor))} ${w.item.kind === 'product' ? '' : `${a.unit} de `}${a.name}. ${WASTE_REASONS[w.reason]}`.replace('  ', ' '),
    details: { lines: [cost === null ? 'Costo: todavía no se conoce' : `Costo aproximado: ${usd(cost)}`, ...(w.notes ? [w.notes] : [])] },
  });
  return { id: rec.id as number };
}
export const WASTE_REASONS: Record<string, string> = {
  damaged: 'Se dañó', unsold: 'No se vendió', expired: 'Se venció', burned: 'Se quemó', prep_error: 'Error al preparar', other: 'Otro motivo',
};
export const zWasteReason = z.enum(['damaged', 'unsold', 'expired', 'burned', 'prep_error', 'other'], { error: 'Elige qué pasó' });
api.post('/waste', 'inventory.manage', z.object({ kind: zKind, id: zId, qty: zQty, unitId: zId.nullish(), reason: zWasteReason, notes: zText() }), async (ctx) => {
  const b = ctx.body;
  const item: Item = { kind: b.kind, id: b.id };
  const a = await describe(ctx.db, item);
  const qtyBase = b.kind === 'product' ? D(b.qty) : b.unitId ? await toBase(ctx.db, b.id, b.qty, b.unitId) : D(b.qty).times(a.factor);
  if (a.stock_mode !== 'on_demand' && qtyBase.gt(a.stock_qty)) {
    throw conflict(`Según el inventario solo hay ${fmtQty(Decimal.max(0, D(a.stock_qty).div(a.factor)))} ${a.unit} de ${a.name}. Cuenta primero lo que tienes.`);
  }
  return recordWaste(ctx, { item, qtyBase, reason: b.reason, notes: b.notes });
});

// ───────────── Listas configurables ─────────────
api.post('/settings', 'settings.manage', z.object({ business_name: zName, business_phone: zText(30), sell_without_stock: z.boolean() }), async ({ db, user, body }) => {
  for (const [k, v] of Object.entries(body)) await db.rows('UPDATE settings SET value = $2 WHERE key = $1', [k, JSON.stringify(v)]);
  await logEvent(db, user, { type: 'settings', description: 'Se cambiaron los ajustes del negocio', entity: ['settings', 0], details: { lines: [`Nombre: ${body.business_name}`, `Teléfono: ${body.business_phone || '—'}`, `Vender aunque el inventario no alcance: ${body.sell_without_stock ? 'sí' : 'no'}`] } });
});
const LISTS = { categories: 'la categoría', payment_methods: 'la forma de pago', expense_categories: 'la clase de gasto' } as const;
api.post('/lists/save', 'settings.manage', z.object({
  list: z.enum(['categories', 'payment_methods', 'expense_categories']), id: zId.nullish(), name: zName, active: z.boolean().default(true),
  kind: z.enum(['bank', 'other', 'operating', 'production', 'investment']).nullish(),
}), async ({ db, user, body: b }) => {
  if (b.list === 'payment_methods' && b.kind && !['bank', 'other'].includes(b.kind)) throw bad('Elige la clase');
  if (b.list === 'expense_categories' && b.kind && ['bank', 'other'].includes(b.kind)) throw bad('Elige la clase');
  let id = b.id;
  if (id) {
    const old = await db.one(`SELECT * FROM ${b.list} WHERE id = $1`, [id]);
    if (!old) throw notFound('eso');
    if (old.kind === 'cash' && !b.active) throw bad('El efectivo siempre debe estar disponible');
    await db.rows(`UPDATE ${b.list} SET name = $2, active = $3 WHERE id = $1`, [id, b.name, b.active]);
  } else {
    if (b.list !== 'categories' && !b.kind) throw bad('Elige la clase');
    id = (await db.insert(b.list, { name: b.name, ...(b.list === 'categories' ? {} : { kind: b.kind }) })).id;
  }
  await logEvent(db, user, { type: 'settings', description: `Se guardó ${LISTS[b.list]} "${b.name}"${b.active ? '' : ' (oculta)'}`, entity: [b.list, id!] });
  return { id };
});
