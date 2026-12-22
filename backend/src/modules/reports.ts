import type { Db } from '../db.js';
import { Router } from 'express';
import { requirePermission, requireUser } from '../auth.js';
import { snapshot } from '../db.js';
import { bad, notFound } from '../errors.js';
import { Api, dateRange } from '../http.js';
import { D, Decimal, money, sum, type Num } from '../money.js';
import { EVENT_TYPES } from '../services/events.js';
import { VOIDABLE } from '../services/void.js';
import { toPdf, toXlsx } from '../services/export.js';

const api = new Api();
export const reportsRouter = api.router;

export interface Report {
  title: string;
  subtitle?: string;
  note?: string;
  columns: { key: string; label: string; type: 'text' | 'money' | 'qty' | 'date' | 'datetime' | 'percent' }[];
  rows: Record<string, any>[];
  totals?: Record<string, string>;
  /** Columnas que sirven para dibujar barras: etiqueta y valor. */
  chart?: { label: string; value: string };
}
const col = (key: string, label: string, type: Report['columns'][number]['type'] = 'text') => ({ key, label, type });
const total = (rows: any[], ...keys: string[]) => Object.fromEntries(keys.map((k) => [k, sum(rows.map((r) => r[k] ?? 0)).toFixed(2)]));

/**
 * Resultado de un periodo. La ganancia usa ventas (cobradas o no) menos el costo de lo vendido;
 * el dinero recibido se informa aparte. Las compras de ingredientes no se restan aquí: se restan
 * cuando el ingrediente se vende, se pierde o falta en un conteo. Así nada se descuenta dos veces.
 */
export async function profit(db: Db, from: string | null, to: string | null) {
  const w = (c: string) => `($1::date IS NULL OR ${c}::date >= $1) AND ($2::date IS NULL OR ${c}::date <= $2)`;
  const p = [from, to];
  const s = await db.one(`SELECT coalesce(sum(total),0) AS sales, coalesce(sum(cost_total),0) AS cost, count(*) AS n, count(*) FILTER (WHERE NOT cost_complete) AS no_cost,
      coalesce(sum(discount),0) AS discounts FROM sales WHERE status = 'confirmed' AND ${w('created_at')}`, p);
  const credit = await db.one(`SELECT coalesce(sum(r.original_amount),0) AS s FROM receivables r JOIN sales s ON s.id = r.sale_id WHERE s.status = 'confirmed' AND ${w('s.created_at')}`, p);
  const ex = await db.one(`SELECT coalesce(sum(amount) FILTER (WHERE kind='operating'),0) AS operating, coalesce(sum(amount) FILTER (WHERE kind='production'),0) AS production,
      coalesce(sum(amount) FILTER (WHERE kind='investment'),0) AS investment FROM expenses WHERE status = 'confirmed' AND ${w('created_at')}`, p);
  const waste = await db.one(`SELECT coalesce(sum(cost),0) AS s, count(*) FILTER (WHERE cost IS NULL) AS no_cost FROM waste_records WHERE status = 'confirmed' AND ${w('created_at')}`, p);
  const counts = await db.one(`SELECT coalesce(sum(qty * unit_cost),0) AS s FROM inventory_movements WHERE type = 'adjustment' AND ${w('created_at')}`, p);
  const cashDiff = await db.one(`SELECT coalesce(sum(amount),0) AS s FROM cash_movements WHERE category IN ('closing_difference','adjustment') AND ${w('created_at')}`, p);
  const other = await db.one(`SELECT coalesce(sum(amount),0) AS s FROM other_incomes WHERE status = 'confirmed' AND kind = 'other_income' AND ${w('created_at')}`, p);
  const retained = await db.one(`SELECT coalesce(sum(advance_retained),0) AS s FROM orders WHERE status = 'cancelled' AND ${w('closed_at')}`, p);
  const received = await db.rows(`SELECT pm.name, pm.kind, coalesce(sum(m.amount),0) AS amount FROM cash_movements m JOIN payment_methods pm ON pm.id = m.payment_method_id
      WHERE m.category IN ('sale','receivable_payment','order_advance','refund') AND ${w('m.created_at')} GROUP BY pm.id ORDER BY pm.id`, p);
  const collected = await db.one(`SELECT coalesce(sum(amount),0) AS s FROM receivable_payments WHERE status='confirmed' AND ${w('created_at')}`, p);
  const purchases = await db.one(`SELECT coalesce(sum(total),0) AS s FROM purchases WHERE status = 'confirmed' AND ${w('created_at')}`, p);
  const out = await db.one(`SELECT coalesce(sum(amount),0) AS s FROM personal_withdrawals WHERE status = 'confirmed' AND ${w('created_at')}`, p);
  // Se redondea cada línea antes de sumar, para que lo que se ve en pantalla cuadre centavo a centavo.
  s.cost = money(s.cost); waste.s = money(waste.s); counts.s = money(counts.s);
  const gross = D(s.sales).minus(s.cost);
  const otherIncome = D(other.s).plus(retained.s);
  const net = gross.minus(ex.operating).minus(ex.production).minus(waste.s).plus(counts.s).plus(cashDiff.s).plus(otherIncome);
  const f = (v: Num) => D(v).toFixed(2);
  return {
    sales: f(s.sales), sales_count: s.n as number, sales_without_cost: s.no_cost as number, waste_without_cost: waste.no_cost as number, discounts: f(s.discounts), cost: f(s.cost), gross: f(gross),
    operating: f(ex.operating), production: f(ex.production), waste: f(waste.s), stock_diff: f(counts.s), cash_diff: f(cashDiff.s), other_income: f(otherIncome), net: f(net),
    credit_given: f(credit.s), received: f(sum(received.map((r) => r.amount))), received_by: received.map((r) => ({ ...r, amount: f(r.amount) })), debts_collected: f(collected.s),
    purchases: f(purchases.s), investment: f(ex.investment), withdrawals: f(out.s),
  };
}

/** Cómo está el negocio en este momento. */
export async function position(db: Db) {
  const one = async (sql: string) => D((await db.one(sql)).s);
  const accounts = await db.rows(`SELECT pm.name, pm.kind, coalesce(sum(m.amount),0) AS amount FROM payment_methods pm LEFT JOIN cash_movements m ON m.payment_method_id = pm.id GROUP BY pm.id HAVING pm.active OR coalesce(sum(m.amount),0) <> 0 ORDER BY pm.id`);
  const cash = sum(accounts.filter((m) => m.kind === 'cash').map((m) => m.amount));
  const bank = sum(accounts.filter((m) => m.kind !== 'cash').map((m) => m.amount));
  const receivable = await one(`SELECT coalesce(sum(balance),0) AS s FROM receivables WHERE status = 'open'`);
  const payable = await one(`SELECT coalesce(sum(balance),0) AS s FROM purchases WHERE status = 'confirmed'`);
  const advances = await one(`SELECT coalesce(sum(advance_paid),0) AS s FROM orders WHERE status NOT IN ('delivered','cancelled')`);
  const stock = (await one(`SELECT coalesce(sum(greatest(stock_qty,0) * avg_cost),0) AS s FROM ingredients`)).plus(await one(`SELECT coalesce(sum(greatest(stock_qty,0) * avg_cost),0) AS s FROM products`));
  const all = await profit(db, null, null);
  const kept = D(all.net).minus(all.withdrawals);
  const free = cash.plus(bank).minus(payable).minus(advances);
  return {
    money: accounts.map((m) => ({ ...m, amount: D(m.amount).toFixed(2) })), cash: cash.toFixed(2), bank: bank.toFixed(2), available: cash.plus(bank).toFixed(2),
    receivable: receivable.toFixed(2), payable: payable.toFixed(2), advances: advances.toFixed(2), stock: stock.toFixed(2),
    profit_total: all.net, withdrawn_total: all.withdrawals, profit_kept: kept.toFixed(2), free_money: free.toFixed(2),
    can_withdraw: Decimal.max(0, Decimal.min(kept, free)).toFixed(2), sales_without_cost: all.sales_without_cost,
  };
}

// ───────────── Pantalla principal ─────────────
api.get('/dashboard', null, async ({ db, user, can }) => {
  const today = (await db.one('SELECT current_date AS d')).d as string;
  const alerts: { kind: string; text: string; link: string }[] = [];
  const session = await db.one('SELECT opened_at::date < current_date AS old FROM cash_sessions WHERE closed_at IS NULL');
  if (session?.old) alerts.push({ kind: 'warn', text: 'La caja quedó abierta desde otro día. Ciérrala y abre una nueva.', link: '/caja' });
  const orders = can('orders.manage') ? await db.rows(
    `SELECT o.id, o.delivery_date, to_char(o.delivery_time,'HH24:MI') AS delivery_time, o.status, c.name AS customer_name, o.delivery_date < current_date AS late,
       (SELECT string_agg(trim_scale(i.qty) || ' ' || p.name, ', ' ORDER BY i.id) FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = o.id) AS items
     FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.status NOT IN ('delivered','cancelled') ORDER BY o.delivery_date, o.delivery_time NULLS LAST LIMIT 5`) : [];
  if (can('inventory.view')) {
    const low = await db.rows(`SELECT name, stock_qty <= 0 AS out FROM ingredients WHERE active AND ((min_stock > 0 AND stock_qty <= min_stock) OR stock_qty < 0) ORDER BY stock_qty <= 0 DESC, name`);
    if (low.length) alerts.push({ kind: 'warn', text: `Se está acabando: ${low.slice(0, 4).map((l) => l.name).join(', ')}${low.length > 4 ? ` y ${low.length - 4} más` : ''}`, link: '/inventario' });
  }
  if (can('customers.view')) {
    const late = await db.one(`SELECT count(DISTINCT customer_id) AS n FROM receivables WHERE status='open' AND due_date < current_date`);
    if (late.n) alerts.push({ kind: 'info', text: late.n === 1 ? 'Un cliente tiene una deuda con la fecha vencida' : `${late.n} clientes tienen deudas con la fecha vencida`, link: '/cobrar' });
    const deals = await db.one(`SELECT count(*) AS n FROM payment_agreements a JOIN customer_accounts c USING (customer_id) WHERE a.status='active' AND a.next_date <= current_date AND c.balance > 0`);
    if (deals.n) alerts.push({ kind: 'info', text: deals.n === 1 ? 'Hoy toca cobrar un acuerdo de pago' : `Hoy toca cobrar ${deals.n} acuerdos de pago`, link: '/cobrar' });
  }
  if (can('products.manage')) {
    const np = await db.one('SELECT count(*) AS n FROM products WHERE active AND price IS NULL');
    if (np.n) alerts.push({ kind: 'info', text: np.n === 1 ? 'Falta poner precio a un producto' : `Falta poner precio a ${np.n} productos`, link: '/productos' });
  }
  if (can('purchases.manage')) {
    const due = await db.one(`SELECT coalesce(sum(balance),0) AS s FROM purchases WHERE status='confirmed' AND balance > 0 AND due_date <= current_date`);
    if (D(due.s).gt(0)) alerts.push({ kind: 'warn', text: `Toca pagar $${due.s} a proveedores`, link: '/proveedores' });
  }
  let numbers = null;
  if (can('reports.view')) {
    const p = await profit(db, today, today), pos = await position(db);
    if (p.sales_without_cost) alerts.push({ kind: 'info', text: 'Hoy se vendieron productos sin costo registrado. La ganancia real es menor a la que se ve.', link: '/productos' });
    numbers = { sales: p.sales, received: p.received, receivable: pos.receivable, expenses: D(p.operating).plus(p.production).plus(p.investment).toFixed(2), net: p.net, available: pos.available, cash: pos.cash, bank: pos.bank };
  }
  const mine = await db.one(`SELECT coalesce(sum(total),0) AS total, count(*) AS n FROM sales WHERE status='confirmed' AND user_id = $1 AND created_at::date = current_date`, [user.id]);
  return { today, cash_open: !!session, alerts, orders, numbers, mine };
});
api.get('/finances', 'reports.view', async ({ db, query }) => {
  const { from, to } = await dateRange(query, db);
  const days = await db.rows(
    `SELECT d::date AS day, coalesce((SELECT sum(total) FROM sales WHERE status='confirmed' AND created_at::date = d::date),0) AS sales,
       coalesce((SELECT sum(amount) FROM cash_movements WHERE category IN ('sale','receivable_payment','order_advance','refund') AND created_at::date = d::date),0) AS received
     FROM generate_series($1::date, $2::date, '1 day') d LIMIT 92`, [from, to]);
  return { from, to, period: await profit(db, from, to), now: await position(db), days };
});

// ───────────── Historial del negocio ─────────────
const GROUPS: Record<string, string[]> = {
  ventas: ['sale', 'credit_sale', 'order', 'order_status', 'order_advance'],
  fiados: ['credit_sale', 'old_debt', 'receivable_payment', 'agreement'],
  dinero: ['expense', 'withdrawal', 'income', 'transfer', 'cash_adjustment', 'cash_open', 'cash_close', 'cash_correction', 'supplier_payment', 'purchase'],
  inventario: ['purchase', 'production', 'waste', 'stock_count'],
  cambios: ['price_change', 'recipe_change', 'product_created', 'product_updated', 'ingredient_created', 'ingredient_updated', 'customer', 'supplier', 'user', 'settings'],
  anulaciones: ['void'],
};
async function historyRows(db: Db, user: { id: number; permissions: Set<string> }, q: Record<string, string | undefined>, limit: number) {
  const { from, to } = q.from || !q.q ? await dateRange(q, db) : { from: '2000-01-01', to: '2999-12-31' };
  const types = q.type ? [q.type] : q.group ? GROUPS[q.group] ?? [] : null;
  const all = user.permissions.has('history.view_all');
  return {
    from, to,
    rows: (await db.rows(
      `SELECT e.*, u.full_name AS user_name, r.id AS void_event, to_char(e.created_at,'DD/MM/YYYY') AS day, to_char(e.created_at,'HH24:MI') AS hour
       FROM audit_logs e JOIN users u ON u.id = e.user_id LEFT JOIN audit_logs r ON r.reverses_event_id = e.id
       WHERE e.created_at >= $1::date AND e.created_at < $2::date + 1 AND ($3::text[] IS NULL OR e.type = ANY($3)) AND ($4::int IS NULL OR e.user_id = $4)
         AND ($5::text IS NULL OR translate(lower(e.description || ' ' || e.details::text || ' ' || coalesce(e.payment_method,'')),'áéíóú','aeiou') LIKE '%' || translate(lower($5),'áéíóú','aeiou') || '%')
         AND ($6::int IS NULL OR e.id < $6)
       ORDER BY e.id DESC LIMIT ${limit}`,
      [from, to, types, all ? (q.user ? Number(q.user) || 0 : null) : user.id, q.q?.replace(/[\\%_]/g, '\\$&') ?? null, q.before ? Number(q.before) || 0 : null],
    )).map((e) => ({
      ...e, type_name: EVENT_TYPES[e.type as keyof typeof EVENT_TYPES] ?? e.type, status: e.type === 'void' ? 'Anulación' : e.void_event ? 'Anulado' : 'Confirmado',
      voidable: !e.void_event && e.type !== 'void' && (VOIDABLE as string[]).includes(e.entity_type) && user.permissions.has('sales.void'),
    })),
  };
}
api.get('/history', null, async ({ db, user, query, can }) => ({
  ...(await historyRows(db, user, query, 60)),
  users: can('history.view_all') ? await db.rows('SELECT id, full_name AS name FROM users ORDER BY id') : [],
  types: EVENT_TYPES,
}));
api.get('/history/:id', null, async ({ db, id, user, can }) => {
  const e = await db.one('SELECT id, user_id, reverses_event_id FROM audit_logs WHERE id = $1', [id]);
  if (!e || (e.user_id !== user.id && !can('history.view_all'))) throw notFound('esa operación');
  const link = await db.one('SELECT id, description, created_at FROM audit_logs WHERE id = $1 OR reverses_event_id = $2 ORDER BY id LIMIT 1', [e.reverses_event_id, id]);
  return { related: link ?? null };
});

// ───────────── Reportes ─────────────
type Build = (db: Db, from: string, to: string) => Promise<Report>;
const LIVE = { live: true };
const UNIT = `JOIN units u ON u.id = i.unit_id`;
export const REPORTS: Record<string, { name: string; live?: boolean; build: Build }> = {
  'ventas-diarias': { name: 'Ventas por día', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT created_at::date AS day, count(*) AS n, sum(total) AS total, sum(total - coalesce(d.debt,0)) AS paid, sum(coalesce(d.debt,0)) AS credit FROM sales s
      LEFT JOIN (SELECT sale_id, original_amount AS debt FROM receivables) d ON d.sale_id = s.id WHERE status='confirmed' AND created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, [a, b]);
    return { title: 'Ventas por día', columns: [col('day', 'Día', 'date'), col('n', 'Ventas', 'qty'), col('total', 'Total vendido', 'money'), col('paid', 'Pagado al vender', 'money'), col('credit', 'Quedó fiado', 'money')], rows, totals: total(rows, 'total', 'paid', 'credit'), chart: { label: 'day', value: 'total' } };
  } },
  'ventas-mensuales': { name: 'Ventas por mes', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT to_char(created_at,'YYYY-MM') AS month, count(*) AS n, sum(total) AS total, sum(cost_total) AS cost, sum(total - cost_total) AS gross FROM sales WHERE status='confirmed' AND created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, [a, b]);
    return { title: 'Ventas por mes', columns: [col('month', 'Mes'), col('n', 'Ventas', 'qty'), col('total', 'Total vendido', 'money'), col('cost', 'Costo', 'money'), col('gross', 'Ganancia antes de gastos', 'money')], rows, totals: total(rows, 'total', 'cost', 'gross'), chart: { label: 'month', value: 'total' } };
  } },
  ganancias: { name: 'Ganancias', build: async (db, a, b) => {
    const p = await profit(db, a, b);
    const r = (item: string, value: Num) => ({ item, value: D(value).toFixed(2) });
    return {
      title: 'Ganancias', columns: [col('item', 'Concepto'), col('value', 'Valor', 'money')],
      note: p.sales_without_cost ? `${p.sales_without_cost === 1 ? 'Una venta no tiene' : `${p.sales_without_cost} ventas no tienen`} el costo completo. La ganancia real es menor.` : 'Las compras de ingredientes no se restan aquí porque ya están dentro del costo de lo vendido.',
      rows: [r('Ventas', p.sales), r('Costo de lo vendido', D(p.cost).neg()), r('Ganancia antes de gastos', p.gross), r('Gastos del negocio', D(p.operating).neg()), r('Gastos de producción', D(p.production).neg()), r('Desperdicios', D(p.waste).neg()),
        r('Diferencias de inventario', p.stock_diff), r('Diferencias y ajustes de caja', p.cash_diff), r('Otros ingresos', p.other_income), r('GANANCIA ESTIMADA', p.net), r('— Dinero recibido de clientes', p.received), r('— Quedó fiado', p.credit_given), r('— Compras de ingredientes', p.purchases), r('— Inversiones', p.investment), r('— Retiros personales', p.withdrawals)],
    };
  } },
  gastos: { name: 'Gastos', build: (db, a, b) => expenseReport(db, a, b, 'Gastos', ['operating', 'production']) },
  inversiones: { name: 'Inversiones', build: (db, a, b) => expenseReport(db, a, b, 'Inversiones', ['investment']) },
  compras: { name: 'Compras de ingredientes', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT p.created_at, coalesce(s.name,'—') AS supplier, i.name, trim_scale(x.qty) || ' ' || u.name AS qty, x.total FROM purchase_items x JOIN purchases p ON p.id = x.purchase_id JOIN ingredients i ON i.id = x.ingredient_id JOIN units u ON u.id = x.unit_id LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.status='confirmed' AND p.created_at::date BETWEEN $1 AND $2 ORDER BY p.id DESC, x.id`, [a, b]);
    return { title: 'Compras de ingredientes', columns: [col('created_at', 'Fecha', 'datetime'), col('supplier', 'Proveedor'), col('name', 'Ingrediente'), col('qty', 'Cantidad'), col('total', 'Pagado', 'money')], rows, totals: total(rows, 'total') };
  } },
  fiados: { name: 'Fiados', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT r.created_at, coalesce(c.name, nullif(r.label,''), 'Sin nombre') AS customer, r.original_amount, r.original_amount - r.balance AS paid, r.balance, r.due_date FROM receivables r LEFT JOIN customers c ON c.id = r.customer_id WHERE r.status <> 'voided' AND r.created_at::date BETWEEN $1 AND $2 ORDER BY r.id DESC`, [a, b]);
    return { title: 'Fiados', columns: [col('created_at', 'Fecha', 'datetime'), col('customer', 'Cliente'), col('original_amount', 'Fiado', 'money'), col('paid', 'Ya pagó', 'money'), col('balance', 'Debe', 'money'), col('due_date', 'Fecha para pagar', 'date')], rows, totals: total(rows, 'original_amount', 'paid', 'balance') };
  } },
  deudores: { name: 'Clientes que deben', ...LIVE, build: async (db) => {
    const rows = await db.rows(`SELECT coalesce(c.name, nullif(r.label,''), 'Sin nombre') AS customer, coalesce(c.phone,'') AS phone, min(r.created_at)::date AS since, current_date - min(r.created_at)::date AS days, sum(r.balance) AS balance
      FROM receivables r LEFT JOIN customers c ON c.id = r.customer_id WHERE r.status='open' GROUP BY c.id, 1, 2 ORDER BY sum(r.balance) DESC`);
    return { title: 'Cuentas por cobrar', subtitle: 'Al día de hoy', columns: [col('customer', 'Cliente'), col('phone', 'Teléfono'), col('since', 'Debe desde', 'date'), col('days', 'Días', 'qty'), col('balance', 'Debe', 'money')], rows, totals: total(rows, 'balance'), chart: { label: 'customer', value: 'balance' } };
  } },
  abonos: { name: 'Abonos recibidos', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT p.created_at, coalesce(c.name,'Sin nombre') AS customer, m.name AS method, u.full_name AS user_name, p.amount FROM receivable_payments p LEFT JOIN customers c ON c.id = p.customer_id JOIN payment_methods m ON m.id = p.payment_method_id JOIN users u ON u.id = p.user_id WHERE p.status='confirmed' AND p.created_at::date BETWEEN $1 AND $2 ORDER BY p.id DESC`, [a, b]);
    return { title: 'Abonos recibidos', columns: [col('created_at', 'Fecha', 'datetime'), col('customer', 'Cliente'), col('method', 'Forma de pago'), col('user_name', 'Recibió'), col('amount', 'Abono', 'money')], rows, totals: total(rows, 'amount') };
  } },
  proveedores: { name: 'Lo que debemos a proveedores', ...LIVE, build: async (db) => {
    const rows = await db.rows(`SELECT p.created_at::date AS day, s.name AS supplier, s.phone, p.total, p.total - p.balance AS paid, p.balance, p.due_date FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status='confirmed' AND p.balance > 0 ORDER BY p.due_date NULLS LAST, p.id`);
    return { title: 'Deudas a proveedores', subtitle: 'Al día de hoy', columns: [col('day', 'Compra', 'date'), col('supplier', 'Proveedor'), col('phone', 'Teléfono'), col('total', 'Total', 'money'), col('paid', 'Pagado', 'money'), col('balance', 'Debemos', 'money'), col('due_date', 'Pagar hasta', 'date')], rows, totals: total(rows, 'total', 'paid', 'balance') };
  } },
  cierres: { name: 'Cierres de caja', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT s.opened_at, s.closed_at, u.full_name AS closed_by, s.opening_amount, s.expected_cash, s.counted_cash, s.difference, s.notes FROM cash_sessions s JOIN users u ON u.id = s.closed_by WHERE s.closed_at::date BETWEEN $1 AND $2 ORDER BY s.id DESC`, [a, b]);
    return { title: 'Cierres de caja', columns: [col('opened_at', 'Abrió', 'datetime'), col('closed_at', 'Cerró', 'datetime'), col('closed_by', 'Quién cerró'), col('opening_amount', 'Inicial', 'money'), col('expected_cash', 'Debía haber', 'money'), col('counted_cash', 'Se contó', 'money'), col('difference', 'Diferencia', 'money'), col('notes', 'Notas')], rows, totals: total(rows, 'difference') };
  } },
  'mas-vendidos': { name: 'Productos más vendidos', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT p.name, sum(i.qty) AS qty, sum(i.total) AS total FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id WHERE s.status='confirmed' AND s.created_at::date BETWEEN $1 AND $2 GROUP BY p.id ORDER BY sum(i.qty) DESC`, [a, b]);
    return { title: 'Productos más vendidos', columns: [col('name', 'Producto'), col('qty', 'Cantidad', 'qty'), col('total', 'Vendido', 'money')], rows, totals: total(rows, 'total'), chart: { label: 'name', value: 'qty' } };
  } },
  'mas-rentables': { name: 'Productos que dejan más ganancia', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT p.name, sum(i.qty) AS qty, sum(i.total) AS total, sum(i.cost_total) AS cost, sum(i.total - i.cost_total) AS gain, round(sum(i.total - i.cost_total) * 100 / nullif(sum(i.total) FILTER (WHERE i.cost_total IS NOT NULL),0), 1) AS margin, bool_or(i.cost_total IS NULL) AS missing
      FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN products p ON p.id = i.product_id WHERE s.status='confirmed' AND s.created_at::date BETWEEN $1 AND $2 GROUP BY p.id ORDER BY gain DESC NULLS LAST`, [a, b]);
    const missing = rows.filter((r) => r.missing).map((r) => r.name);
    return { title: 'Productos que dejan más ganancia', note: missing.length ? `Hay ventas sin costo registrado de: ${missing.join(', ')}. Esas ventas no se cuentan en la ganancia.` : undefined,
      columns: [col('name', 'Producto'), col('qty', 'Cantidad', 'qty'), col('total', 'Vendido', 'money'), col('cost', 'Costo', 'money'), col('gain', 'Ganancia', 'money'), col('margin', 'Margen', 'percent')], rows, totals: total(rows, 'total', 'cost', 'gain'), chart: { label: 'name', value: 'gain' } };
  } },
  desperdicios: { name: 'Desperdicios', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT w.created_at, coalesce(p.name, i.name) AS item, trim_scale(round(w.qty_base / coalesce(u.factor,1), 3)) || ' ' || coalesce(u.name,'unidades') AS qty,
        CASE w.reason WHEN 'damaged' THEN 'Se dañó' WHEN 'unsold' THEN 'No se vendió' WHEN 'expired' THEN 'Se venció' WHEN 'burned' THEN 'Se quemó' WHEN 'prep_error' THEN 'Error al preparar' ELSE 'Otro motivo' END AS reason, us.full_name AS user_name, w.cost
      FROM waste_records w LEFT JOIN products p ON p.id = w.product_id LEFT JOIN ingredients i ON i.id = w.ingredient_id LEFT JOIN units u ON u.id = i.unit_id JOIN users us ON us.id = w.user_id WHERE w.status='confirmed' AND w.created_at::date BETWEEN $1 AND $2 ORDER BY w.id DESC`, [a, b]);
    return { title: 'Desperdicios y pérdidas', columns: [col('created_at', 'Fecha', 'datetime'), col('item', 'Qué se perdió'), col('qty', 'Cantidad'), col('reason', 'Motivo'), col('user_name', 'Registró'), col('cost', 'Costo', 'money')], rows, totals: total(rows, 'cost') };
  } },
  inventario: { name: 'Inventario', ...LIVE, build: async (db) => {
    const rows = await db.rows(`SELECT 'Ingrediente' AS kind, i.name, trim_scale(round(i.stock_qty / u.factor, 3)) || ' ' || u.name AS stock, i.avg_cost * u.factor AS unit_cost, greatest(i.stock_qty,0) * i.avg_cost AS value FROM ingredients i ${UNIT} WHERE i.active OR i.stock_qty <> 0
      UNION ALL SELECT 'Producto', name, trim_scale(stock_qty) || ' unidades', avg_cost, greatest(stock_qty,0) * avg_cost FROM products WHERE stock_mode='batch' AND (active OR stock_qty <> 0) ORDER BY 1, 2`);
    return { title: 'Inventario', subtitle: 'Al día de hoy', columns: [col('kind', 'Tipo'), col('name', 'Nombre'), col('stock', 'Hay'), col('unit_cost', 'Costo por medida', 'money'), col('value', 'Valor', 'money')], rows, totals: total(rows, 'value') };
  } },
  precios: { name: 'Historial de precios', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT h.created_at, coalesce(p.name, i.name || ' (' || u.name || ')') AS name, CASE WHEN p.id IS NULL THEN 'Costo de compra' ELSE 'Precio de venta' END AS kind, h.old_value * coalesce(u.factor,1) AS before, h.new_value * coalesce(u.factor,1) AS after,
        round((h.new_value - h.old_value) * 100 / nullif(h.old_value,0), 1) AS change FROM price_history h LEFT JOIN products p ON p.id = h.product_id LEFT JOIN ingredients i ON i.id = h.ingredient_id LEFT JOIN units u ON u.id = i.unit_id LEFT JOIN purchases pu ON pu.id = h.purchase_id
      WHERE coalesce(pu.status,'confirmed') = 'confirmed' AND h.created_at::date BETWEEN $1 AND $2 ORDER BY h.id DESC`, [a, b]);
    return { title: 'Historial de precios', columns: [col('created_at', 'Fecha', 'datetime'), col('name', 'Nombre'), col('kind', 'Tipo'), col('before', 'Antes', 'money'), col('after', 'Ahora', 'money'), col('change', 'Cambio', 'percent')], rows };
  } },
  retiros: { name: 'Retiros personales', build: async (db, a, b) => {
    const rows = await db.rows(`SELECT w.created_at, u.full_name AS user_name, w.reason, m.name AS method, w.amount FROM personal_withdrawals w JOIN users u ON u.id = w.user_id JOIN payment_methods m ON m.id = w.payment_method_id WHERE w.status='confirmed' AND w.created_at::date BETWEEN $1 AND $2 ORDER BY w.id DESC`, [a, b]);
    return { title: 'Retiros personales', columns: [col('created_at', 'Fecha', 'datetime'), col('user_name', 'Quién'), col('reason', 'Motivo'), col('method', 'De dónde'), col('amount', 'Valor', 'money')], rows, totals: total(rows, 'amount') };
  } },
};
async function expenseReport(db: Db, a: string, b: string, title: string, kinds: string[]): Promise<Report> {
  const rows = await db.rows(`SELECT e.created_at, c.name AS category, e.description, m.name AS method, u.full_name AS user_name, e.amount FROM expenses e JOIN expense_categories c ON c.id = e.category_id JOIN payment_methods m ON m.id = e.payment_method_id JOIN users u ON u.id = e.user_id
    WHERE e.status='confirmed' AND e.kind = ANY($3) AND e.created_at::date BETWEEN $1 AND $2 ORDER BY e.id DESC`, [a, b, kinds]);
  return { title, columns: [col('created_at', 'Fecha', 'datetime'), col('category', 'En qué'), col('description', 'Detalle'), col('method', 'Forma de pago'), col('user_name', 'Registró'), col('amount', 'Valor', 'money')], rows, totals: total(rows, 'amount') };
}
const dmy = (s: string) => s.split('-').reverse().join('/');
async function runReport(db: Db, key: string, query: Record<string, string | undefined>) {
  const def = Object.hasOwn(REPORTS, key) ? REPORTS[key] : null;
  if (!def) throw notFound('ese reporte');
  const { from, to } = await dateRange(query, db);
  const r = await def.build(db, from, to);
  return { ...r, live: !!def.live, subtitle: r.subtitle ?? (from === to ? dmy(from) : `Del ${dmy(from)} al ${dmy(to)}`) };
}
api.get('/reports', 'reports.view', async () => Object.entries(REPORTS).map(([key, r]) => ({ key, name: r.name, live: !!r.live })));
api.get('/reports/:key', 'reports.view', ({ db, params, query }) => runReport(db, params.key, query));

/** Descargas en PDF y Excel: /api/export/reporte/ventas-diarias.pdf y /api/export/historial.xlsx */
export const exportRouter = Router();
exportRouter.get(['/export/reporte/:key.:format', '/export/historial.:format'], async (req, res) => {
  const user = requireUser(req);
  const { key, format } = req.params as Record<string, string>;
  if (format !== 'pdf' && format !== 'xlsx') throw bad('Ese formato no existe');
  if (key) requirePermission(user, 'reports.view');
  const query = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, typeof v === 'string' && v ? v : undefined]));
  const { report, business } = await snapshot(async (db) => {
    const business = (await db.one(`SELECT value FROM settings WHERE key='business_name'`)).value as string;
    if (key) return { business, report: await runReport(db, key, query) as Report };
    const h = await historyRows(db, user, query, 5000);
    const report: Report = {
      title: 'Historial del negocio', subtitle: h.from.startsWith('2000') ? `Búsqueda: ${query.q}` : `Del ${dmy(h.from)} al ${dmy(h.to)}`,
      note: h.rows.length === 5000 ? 'Solo se incluyen los 5000 movimientos más recientes de estas fechas.' : undefined,
      columns: [col('day', 'Fecha'), col('hour', 'Hora'), col('user_name', 'Usuario'), col('type_name', 'Operación'), col('description', 'Descripción'), col('amount', 'Valor', 'money'), col('payment_method', 'Forma de pago'), col('status', 'Estado'), col('ref', 'Ref.')],
      rows: h.rows.map((r) => ({ ...r, ref: r.reverses_event_id ? `#${r.id} anula #${r.reverses_event_id}` : `#${r.id}` })),
    };
    return { business, report };
  });
  const file = `${key ?? 'historial'}.${format}`;
  res.set('Content-Disposition', `attachment; filename="${file}"`);
  if (format === 'xlsx') res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(await toXlsx(report, business));
  else res.type('application/pdf').send(await toPdf(report, business));
});
