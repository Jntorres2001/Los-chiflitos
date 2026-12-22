import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app, Client, db, people, pool, reset, start } from './helpers.js';

afterAll(() => pool.end());
type S = Awaited<ReturnType<typeof start>>;
let s: S, pollo: number, queso: number, batido: number, maria: number;
const cash = async () => (await s.admin.read('/cash')).session?.expected;
const balances = async () => Object.fromEntries((await s.admin.read('/cash')).balances.map((b: any) => [b.name, b.balance]));
const sell = (body: object, who = s.admin) => who.post('/sales', { kind: 'normal', payments: [], confirmLowStock: true, ...body });

describe('usuarios', () => {
  it('protege la instalación y las rutas', async () => {
    await reset();
    await request(app).post('/api/auth/setup').send({ code: 'malo', ...people }).expect(403);
    await request(app).post('/api/auth/setup').send({ code: 'prueba-123', ...people, seller: { ...people.seller, password: '123' } }).expect(400);
    await request(app).post('/api/auth/setup').send({ code: 'prueba-123', ...people }).expect(200);
    await request(app).post('/api/auth/setup').send({ code: 'prueba-123', ...people }).expect(409);
    await request(app).get('/api/products').expect(401);
    const c = new Client();
    expect((await c.login('admin', 'mala')).status).toBe(401);
    expect((await c.login('ADMIN', people.admin.password)).status).toBe(200);
    await c.read('/products');
    await request(app).post('/api/auth/logout').set('Cookie', c.cookie).expect(200);
    await c.get('/products').expect(401);
  });
  it('bloquea después de muchos intentos', async () => {
    const c = new Client();
    for (let i = 0; i < 8; i++) await c.login('vende', 'mala');
    expect((await c.login('vende', people.seller.password)).status).toBe(429);
  });
  it('empieza sin movimientos ni precios inventados', async () => {
    for (const t of ['sales', 'purchases', 'cash_movements', 'inventory_movements', 'customers', 'price_history', 'expenses']) {
      expect((await db.one(`SELECT count(*) AS n FROM ${t}`)).n, t).toBe(0);
    }
    expect((await db.one('SELECT count(*) AS n FROM products WHERE price IS NOT NULL')).n).toBe(0);
  });
});

describe('un día del negocio', () => {
  beforeAll(async () => {
    s = await start();
    [pollo, queso, batido] = ['Empanada de pollo', 'Empanada de queso', 'Batido'].map((n) => s.P(n).id);
  });

  it('no vende sin precio ni con la caja cerrada', async () => {
    expect((await sell({ items: [{ productId: pollo, qty: 1 }], expectedTotal: '1' })).body.code).toBe('no_price');
    await s.setPrice('Empanada de pollo', '1.00');
    await s.setPrice('Empanada de queso', '0.75');
    await s.setPrice('Batido', '1.00');
    const r = await sell({ items: [{ productId: pollo, qty: 1 }], expectedTotal: '1.00', payments: [{ methodId: 1, amount: '1.00' }] });
    expect(r.body.code).toBe('cash_closed');
    // Nada quedó a medias
    expect((await db.one('SELECT count(*) AS n FROM sales')).n).toBe(0);
    expect((await s.stock('products', pollo)).stock_qty).toBe('0.0000');
  });

  it('abre la caja una sola vez', async () => {
    await s.admin.ok('/cash/open', { amount: '20.00' });
    await s.admin.post('/cash/open', { amount: '20.00' }).expect(409);
    expect(await cash()).toBe('20.00');
  });

  it('una compra aumenta el inventario, convierte medidas y promedia el costo', async () => {
    // 2 kg de pollo por $6 → $0.003 por gramo
    await s.admin.ok('/purchases', { items: [{ ingredientId: s.I('Pollo'), qty: '2', unitId: s.unit.kg, total: '6.00' }, { ingredientId: s.I('Harina'), qty: '1000', unitId: s.unit.g, total: '1.00' }], payments: [{ methodId: 1, amount: '7.00' }] });
    expect(await cash()).toBe('13.00');
    expect(await s.stock('ingredients', s.I('Pollo'))).toEqual({ stock_qty: '2000.0000', avg_cost: '0.003000' });
    // 1 kg más caro: (2000×0.003 + 1000×0.006)/3000 = 0.004
    const p = await s.admin.ok('/suppliers', { name: 'Avícola' });
    await s.admin.post('/purchases', { items: [{ ingredientId: s.I('Pollo'), qty: '1', unitId: s.unit.kg, total: '6.00' }], payments: [] }).expect(400); // debe sin proveedor
    const buy = await s.admin.ok('/purchases', { supplierId: p.id, items: [{ ingredientId: s.I('Pollo'), qty: '1', unitId: s.unit.kg, total: '6.00' }], payments: [{ methodId: 1, amount: '2.00' }] });
    expect(buy.balance).toBe('4.00');
    expect((await s.stock('ingredients', s.I('Pollo'))).avg_cost).toBe('0.004000');
    expect(await cash()).toBe('11.00');
    await s.admin.post('/purchases', { items: [{ ingredientId: s.I('Pollo'), qty: '1', unitId: s.unit.l, total: '6.00' }], payments: [{ methodId: 1, amount: '6.00' }] }).expect(400);
    // pago parcial al proveedor
    const pay = await s.admin.ok(`/purchases/${buy.id}/pay`, { amount: '1.00', methodId: 1 });
    await s.admin.post(`/purchases/${buy.id}/pay`, { amount: '3.01', methodId: 1 }).expect(400);
    await s.admin.ok('/void', { entity: 'supplier_payment', id: pay.id, reason: 'me equivoqué' });
    expect((await db.one('SELECT balance FROM purchases WHERE id=$1', [buy.id])).balance).toBe('4.00');
    expect(await cash()).toBe('11.00');
  });

  it('prepara 20 empanadas con receta y calcula su costo', async () => {
    await s.admin.ok(`/products/${pollo}/recipe`, { yieldQty: 20, items: [{ ingredientId: s.I('Pollo'), qty: '1', unitId: s.unit.kg }, { ingredientId: s.I('Harina'), qty: '500', unitId: s.unit.g }] });
    const r = await s.admin.ok('/production', { productId: pollo, qty: 20, wasted: { qty: 2, reason: 'burned' } });
    expect(r.total_cost).toBe('4.5000'); // 1000×0.004 + 500×0.001
    expect(await s.stock('products', pollo)).toEqual({ stock_qty: '18.0000', avg_cost: '0.225000' });
    expect((await s.stock('ingredients', s.I('Pollo'))).stock_qty).toBe('2000.0000');
    // cambiar la receta no altera la preparación anterior
    await s.admin.ok(`/products/${pollo}/recipe`, { yieldQty: 10, items: [{ ingredientId: s.I('Pollo'), qty: '1', unitId: s.unit.kg }] });
    const batch = await db.one('SELECT b.total_cost, r.version, r.yield_qty FROM production_batches b JOIN recipes r ON r.id=b.recipe_id');
    expect(batch).toEqual({ total_cost: '4.5000', version: 1, yield_qty: '20.0000' });
  });

  it('avisa si no alcanza y solo sigue si se confirma', async () => {
    const body = { items: [{ productId: queso, qty: 1 }], expectedTotal: '0.75', payments: [{ methodId: 1, amount: '0.75' }], confirmLowStock: false };
    expect((await sell(body)).body.code).toBe('low_stock');
    const lists = { business_name: 'Cafetería Los Chiflitos', business_phone: '' };
    await s.admin.ok('/settings', { ...lists, sell_without_stock: false });
    expect((await sell({ ...body, confirmLowStock: true })).body.code).toBe('no_stock');
    await s.admin.ok('/settings', { ...lists, sell_without_stock: true });
  });

  it('venta con pago mixto: la transferencia no aumenta el efectivo', async () => {
    const r = await sell({ items: [{ productId: pollo, qty: 3 }], expectedTotal: '3.00', payments: [{ methodId: 1, amount: '1.00' }, { methodId: 2, amount: '2.00' }] });
    expect(r.status).toBe(200);
    expect(r.body.cost_total).toBe('0.6750');
    expect(await balances()).toEqual({ Efectivo: '12.00', Transferencia: '2.00' });
    expect((await s.stock('products', pollo)).stock_qty).toBe('15.0000');
  });

  it('rechaza pagos incompletos, pagos de más y precios viejos', async () => {
    const items = [{ productId: pollo, qty: 2 }];
    await sell({ items, expectedTotal: '2.00', payments: [{ methodId: 1, amount: '1.00' }] }).expect(400);
    await sell({ items, expectedTotal: '2.00', payments: [{ methodId: 1, amount: '3.00' }] }).expect(400);
    expect((await sell({ items, expectedTotal: '1.50', payments: [{ methodId: 1, amount: '1.50' }] })).body.code).toBe('price_changed');
  });

  it('no duplica si el formulario se confirma dos veces, ni a la vez', async () => {
    const before = await cash();
    const key = randomUUID();
    const body = { kind: 'normal', items: [{ productId: pollo, qty: 1 }], expectedTotal: '1.00', payments: [{ methodId: 1, amount: '1.00' }], confirmLowStock: true };
    const all = await Promise.all([1, 2, 3, 4].map(() => s.admin.post('/sales', body, key)));
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
    expect(Number(await cash())).toBe(Number(before) + 1);
    await s.admin.post('/sales', { ...body, expectedTotal: '2.00', items: [{ productId: pollo, qty: 2 }] }, key).expect(400);
  });

  it('fiado de María: total $3, paga $1, debe $2, y no cuenta como dinero recibido', async () => {
    maria = (await s.seller.ok('/customers', { name: 'María', phone: '099' })).id;
    const before = await balances();
    await sell({ kind: 'credit', items: [{ productId: pollo, qty: 2 }], expectedTotal: '2.00', payments: [] }).expect(400); // sin cliente
    const r = await sell({ kind: 'credit', customerId: maria, items: [{ productId: pollo, qty: 2 }, { productId: batido, qty: 1 }], expectedTotal: '3.00', payments: [{ methodId: 1, amount: '1.00' }] }, s.seller);
    expect(r.body).toMatchObject({ total: '3.00', paid_at_sale: '1.00', debt: '2.00', payment_status: 'partial', customer_balance: '2.00' });
    expect(r.body.cost_total).toBeUndefined(); // el vendedor no ve costos
    expect((await balances()).Efectivo).toBe((Number(before.Efectivo) + 1).toFixed(2));
    const f = await s.admin.read('/finances');
    expect(f.period.sales).toBe('7.00'); // 3 + 1 + 3
    expect(f.period.received).toBe('5.00');
    expect(f.period.credit_given).toBe('2.00');
    expect(f.now.receivable).toBe('2.00');
    expect(f.period.sales_without_cost).toBe(1); // el batido no tiene receta: se avisa, no se inventa
  });

  it('abonos: reparte del más antiguo, no acepta de más y se pueden reversar', async () => {
    await s.admin.ok('/receivables/old-debt', { customerId: maria, amount: '5.00', notes: 'del cuaderno' });
    const a = await s.seller.ok('/receivables/collect', { customerId: maria, amount: '3.00', methodId: 2 });
    expect(a.balance_after).toBe('4.00');
    let c = await s.admin.read(`/customers/${maria}`);
    expect(c.customer).toMatchObject({ balance: '4.00', total_paid: '3.00', total_charged: '7.00', total_bought: '3.00' });
    expect(c.debts.map((d: any) => [d.original_amount, d.balance, d.status])).toEqual([['5.00', '4.00', 'open'], ['2.00', '0.00', 'paid']]);
    expect(c.movements[0].balance).toBe('4.00');
    await s.seller.post('/receivables/collect', { customerId: maria, amount: '4.01', methodId: 1 }).expect(400);
    const sale = c.debts[1].sale_id;
    expect((await s.admin.post('/void', { entity: 'sale', id: sale, reason: 'prueba de anular' })).body.code).toBe('has_payments');
    await s.admin.ok('/void', { entity: 'receivable_payment', id: a.id, reason: 'monto equivocado' });
    c = await s.admin.read(`/customers/${maria}`);
    expect(c.customer.balance).toBe('7.00');
    expect(c.movements[0].balance).toBe('7.00');
    expect((await db.one('SELECT payment_status FROM sales WHERE id=$1', [sale])).payment_status).toBe('partial');
    expect((await balances()).Transferencia).toBe('2.00');
    await s.seller.ok('/receivables/collect', { customerId: maria, amount: '7.00', methodId: 1 });
    expect((await s.admin.read(`/customers/${maria}`)).debts).toHaveLength(2); // la deuda pagada sigue en el historial
    await s.seller.post('/receivables/collect', { customerId: maria, amount: '1.00', methodId: 1 }).expect(409);
  });

  it('venta pendiente sin cliente registrado', async () => {
    const r = await sell({ kind: 'pending', label: 'Mesa 2', items: [{ productId: pollo, qty: 1 }], expectedTotal: '1.00' });
    expect(r.body).toMatchObject({ payment_status: 'unpaid', debt: '1.00' });
    const list = await s.seller.read('/receivables');
    expect(list.pending[0]).toMatchObject({ label: 'Mesa 2', balance: '1.00' });
    const p = await s.seller.ok('/receivables/collect', { receivableId: list.pending[0].id, amount: '1.00', methodId: 1 });
    expect(p.customer_name).toBe('Mesa 2');
  });

  it('anular una venta devuelve inventario y dinero con movimientos inversos, sin borrar', async () => {
    const [stock, money] = [await s.stock('products', pollo), await cash()];
    const v = await sell({ items: [{ productId: pollo, qty: 5 }], expectedTotal: '5.00', payments: [{ methodId: 1, amount: '5.00' }] });
    await s.seller.post('/void', { entity: 'sale', id: v.body.id, reason: 'no debería' }).expect(403);
    await s.admin.ok('/void', { entity: 'sale', id: v.body.id, reason: 'se equivocó' });
    await s.admin.post('/void', { entity: 'sale', id: v.body.id, reason: 'otra vez' }).expect(409);
    expect(await s.stock('products', pollo)).toEqual(stock);
    expect(await cash()).toBe(money);
    expect((await db.rows(`SELECT amount FROM cash_movements WHERE ref_type='sale' AND ref_id=$1 ORDER BY id`, [v.body.id])).map((r) => r.amount)).toEqual(['5.00', '-5.00']);
    const h = await s.admin.read('/history?q=equivoco');
    expect(h.rows[0]).toMatchObject({ type: 'void', status: 'Anulación' });
    const original = (await s.admin.read(`/history?type=sale`)).rows.find((e: any) => e.entity_id === v.body.id);
    expect(original.status).toBe('Anulado');
  });

  it('la base impide borrar o alterar movimientos', async () => {
    for (const q of ['DELETE FROM sales', 'DELETE FROM receivables', 'DELETE FROM audit_logs', 'UPDATE cash_movements SET amount = 1', 'UPDATE audit_logs SET amount = 1', 'DELETE FROM inventory_movements']) {
      await expect(db.rows(q), q).rejects.toThrow(/no se pueden borrar/);
    }
  });

  it('pedido con anticipo: no es venta hasta entregarlo y no se cuenta dos veces', async () => {
    const f0 = await s.admin.read('/finances');
    const c0 = Number(await cash());
    const o = await s.seller.ok('/orders', { customerId: maria, items: [{ productId: pollo, qty: 4 }], deliveryDate: '2099-01-10', deliveryTime: '10:00', advance: [{ methodId: 1, amount: '1.50' }], expectedTotal: '4.00' });
    const f1 = await s.admin.read('/finances');
    expect(f1.period.sales).toBe(f0.period.sales);
    expect(f1.now.advances).toBe('1.50');
    expect(Number(await cash())).toBe(c0 + 1.5);
    await s.seller.ok(`/orders/${o.id}/status`, { status: 'ready' });
    const sale = await s.seller.ok(`/orders/${o.id}/deliver`, { payments: [{ methodId: 1, amount: '1.00' }], confirmLowStock: true });
    expect(sale).toMatchObject({ total: '4.00', paid_at_sale: '2.50', advance_applied: '1.50', debt: '1.50', kind: 'order' });
    const f2 = await s.admin.read('/finances');
    expect(Number(f2.period.sales)).toBe(Number(f0.period.sales) + 4);
    expect(Number(f2.period.received)).toBe(Number(f0.period.received) + 2.5);
    expect(f2.now.advances).toBe('0.00');
    await s.seller.post(`/orders/${o.id}/deliver`, { payments: [] }).expect(409);
    await s.admin.ok('/void', { entity: 'sale', id: sale.id, reason: 'pedido errado' });
    expect(Number(await cash())).toBe(c0); // devuelve también el anticipo
  });

  it('cancelar pedido: devolver o quedarse el anticipo', async () => {
    const c0 = Number(await cash());
    const make = () => s.seller.ok('/orders', { customerId: maria, items: [{ productId: pollo, qty: 2 }], deliveryDate: '2099-01-10', advance: [{ methodId: 1, amount: '1.00' }], expectedTotal: '2.00' });
    const a = await make(), b = await make();
    await s.seller.post(`/orders/${a.id}/cancel`, { reason: 'ya no quiere' }).expect(403);
    await s.admin.ok(`/orders/${a.id}/cancel`, { reason: 'ya no quiere', refund: true });
    expect(Number(await cash())).toBe(c0 + 1);
    await s.admin.ok(`/orders/${b.id}/cancel`, { reason: 'no llegó', refund: false });
    expect(Number(await cash())).toBe(c0 + 1);
    expect((await s.admin.read('/finances')).period.other_income).toBe('1.00');
  });

  it('retiros e inversiones bajan el dinero, no la ganancia; los gastos sí', async () => {
    const f0 = await s.admin.read('/finances');
    const cat = (n: string) => s.lists.expenseCategories.find((c: any) => c.name === n).id;
    await s.admin.ok('/withdrawals', { amount: '2.00', methodId: 1, description: 'casa' });
    await s.admin.ok('/expenses', { amount: '1.00', methodId: 1, categoryId: cat('Utensilios y equipos') });
    let f = await s.admin.read('/finances');
    expect(f.period.net).toBe(f0.period.net);
    expect(Number(f.now.cash)).toBeCloseTo(Number(f0.now.cash) - 3);
    await s.admin.ok('/expenses', { amount: '1.25', methodId: 1, categoryId: cat('Transporte') });
    f = await s.admin.read('/finances');
    expect(Number(f.period.net)).toBeCloseTo(Number(f0.period.net) - 1.25);
    expect((await s.admin.post('/withdrawals', { amount: '5000', methodId: 1 })).body.code).toBe('no_funds');
    await s.seller.post('/withdrawals', { amount: '1', methodId: 1 }).expect(403);
  });

  it('la ganancia cuadra: ventas − costo − gastos − desperdicios ± diferencias', async () => {
    const { period: p } = await s.admin.read('/finances');
    const n = (k: string) => Number(p[k]);
    expect(n('net')).toBeCloseTo(n('sales') - n('cost') - n('operating') - n('production') - n('waste') + n('stock_diff') + n('cash_diff') + n('other_income'), 2);
    expect(p.waste).toBe('0.45'); // 2 empanadas quemadas × 0.225
    // El valor de las cosas debe explicar la ganancia: activos − deudas = aportes + ganancia − retiros
    const now = (await s.admin.read('/finances')).now;
    const raw = await db.one(`SELECT (SELECT sum(qty*unit_cost) FROM inventory_movements WHERE unit_cost IS NOT NULL) AS stock, (SELECT sum(amount) FROM expenses WHERE kind='investment' AND status='confirmed') AS inv,
      (SELECT sum(original_amount) FROM receivables WHERE sale_id IS NULL AND status<>'voided') AS old`);
    const assets = Number(now.cash) + Number(now.bank) + Number(raw.stock) + Number(now.receivable) + Number(raw.inv) - Number(now.payable) - Number(now.advances);
    expect(assets).toBeCloseTo(20 + Number(raw.old) + Number(now.profit_total) - Number(now.withdrawn_total), 1);
  });

  it('descuentos solo con permiso y repartidos entre productos', async () => {
    const body = { items: [{ productId: pollo, qty: 1 }, { productId: batido, qty: 2 }], discount: '0.50', expectedTotal: '2.50', payments: [{ methodId: 1, amount: '2.50' }] };
    await sell(body, s.seller).expect(403);
    const r = await sell(body);
    expect(r.body.items.map((i: any) => i.total)).toEqual(['0.83', '1.67']);
  });

  it('conteos y desperdicios ajustan el inventario una sola vez', async () => {
    const before = await s.stock('products', pollo);
    await s.admin.ok('/waste', { kind: 'product', id: pollo, qty: 1, reason: 'unsold' });
    expect(Number((await s.stock('products', pollo)).stock_qty)).toBe(Number(before.stock_qty) - 1);
    await s.admin.post('/waste', { kind: 'product', id: pollo, qty: 999, reason: 'unsold' }).expect(409);
    await s.admin.ok('/inventory/count', { kind: 'product', id: pollo, counted: 3 });
    expect((await s.stock('products', pollo)).stock_qty).toBe('3.0000');
    // Primera carga de un ingrediente: no es ganancia
    const net = (await s.admin.read('/finances')).period.net;
    await s.admin.ok('/inventory/count', { kind: 'ingredient', id: s.I('Queso'), counted: 10, totalCost: '25.00' });
    expect((await s.admin.read('/finances')).period.net).toBe(net);
    expect(Number((await s.admin.read('/ingredients')).find((i: any) => i.name === 'Queso').unit_cost)).toBeCloseTo(2.5, 2);
  });

  it('producto preparado al momento descuenta los ingredientes de su receta', async () => {
    await s.admin.ok(`/products/${batido}/recipe`, { yieldQty: 1, items: [{ ingredientId: s.I('Leche'), qty: '250', unitId: s.unit.ml }] });
    await s.admin.ok('/purchases', { items: [{ ingredientId: s.I('Leche'), qty: 2, unitId: s.unit.l, total: '2.00' }], payments: [{ methodId: 1, amount: '2.00' }] });
    const r = await sell({ items: [{ productId: batido, qty: 2 }], expectedTotal: '2.00', payments: [{ methodId: 1, amount: '2.00' }], confirmLowStock: false });
    expect(r.body.cost_total).toBe('0.5000');
    expect((await s.stock('ingredients', s.I('Leche'))).stock_qty).toBe('1500.0000');
    const buy = await db.one('SELECT max(id) AS id FROM purchases');
    expect((await s.admin.post('/void', { entity: 'purchase', id: buy.id, reason: 'duplicada' })).body.code).toBe('already_used');
  });

  it('cierra la caja, guarda la diferencia y conserva el cierre', async () => {
    const expected = await cash();
    await s.seller.post('/cash/close', { counted: '1' }).expect(403);
    const users = (await s.admin.read('/users')).users;
    const vende = users.find((u: any) => u.username === 'vende');
    await s.admin.put(`/users/${vende.id}`, { name: 'Vende', username: 'vende', role: 'seller', extra: ['cash.operate', 'products.manage'] }).expect(200);
    await s.seller.put(`/products/${pollo}`, {}).expect(403); // un permiso no delegable no se concede
    const counted = (Number(expected) - 0.5).toFixed(2);
    const z = await s.seller.ok('/cash/close', { counted, notes: 'faltó cambio' });
    expect(z).toMatchObject({ expected, counted, difference: '-0.50', digital_received: [{ name: 'Transferencia', amount: '5.00' }] });
    const n = (k: string) => Number(z[k]);
    expect(n('opening') + n('sales') + n('collections') + n('advances') + n('incomes') + n('purchases') + n('expenses') + n('withdrawals') + n('refunds') + n('returns') + n('adjustments') + n('transfers')).toBeCloseTo(n('expected'), 2);
    expect((await balances()).Efectivo).toBe(counted);
    await s.seller.post(`/cash/sessions/${z.id}/correct`, { counted: expected, reason: 'apareció' }).expect(403);
    await s.admin.ok(`/cash/sessions/${z.id}/correct`, { counted: expected, reason: 'apareció la moneda' });
    const d = await s.admin.read(`/cash/sessions/${z.id}`);
    expect(d).toMatchObject({ difference: '0.00', counted: expected });
    expect(d.corrections).toHaveLength(1);
    expect((await balances()).Efectivo).toBe(expected);
    await s.admin.ok('/cash/open', { amount: expected });
    await s.admin.post(`/cash/sessions/${z.id}/correct`, { counted: '1', reason: 'ya es tarde' }).expect(409);
  });

  it('el vendedor solo ve lo suyo', async () => {
    await s.seller.get('/finances').expect(403);
    await s.seller.get('/users').expect(403);
    await s.seller.get('/export/reporte/ganancias.pdf').expect(403);
    const h = await s.seller.read('/history');
    expect(new Set(h.rows.map((r: any) => r.user_name))).toEqual(new Set(['Vende']));
    expect((await s.seller.read('/products'))[0].cost).toBeUndefined();
    expect((await s.seller.read('/dashboard')).numbers).toBeNull();
  });

  it('todos los reportes funcionan y se descargan en PDF y Excel', async () => {
    const list = await s.admin.read('/reports');
    expect(list.length).toBeGreaterThanOrEqual(16);
    const bin = (url: string) => s.admin.get(url).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    for (const r of [...list.map((x: any) => `reporte/${x.key}`), 'historial']) {
      if (r !== 'historial') expect((await s.admin.read(`/reports/${r.slice(8)}`)).columns.length, r).toBeGreaterThan(1);
      const pdf = await bin(`/export/${r}.pdf`);
      expect(pdf.body.subarray(0, 4).toString(), r).toBe('%PDF');
      const xlsx = await bin(`/export/${r}.xlsx`);
      expect(xlsx.body.subarray(0, 2).toString(), r).toBe('PK');
    }
    await s.admin.get('/reports/constructor').expect(404);
  });
});
