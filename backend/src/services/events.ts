import type { Db } from '../db.js';
import type { User } from '../auth.js';
import type { Num } from '../money.js';

/** Tipos de operación del Historial del negocio, con el nombre que ve la gente. */
export const EVENT_TYPES = {
  sale: 'Venta', credit_sale: 'Fiado', old_debt: 'Deuda anterior', receivable_payment: 'Abono',
  order: 'Pedido', order_status: 'Cambio de pedido', order_advance: 'Anticipo de pedido',
  purchase: 'Compra', supplier_payment: 'Pago a proveedor', expense: 'Gasto', withdrawal: 'Retiro personal',
  income: 'Ingreso', transfer: 'Paso de dinero', cash_adjustment: 'Ajuste de caja',
  cash_open: 'Apertura de caja', cash_close: 'Cierre de caja', cash_correction: 'Corrección de cierre',
  production: 'Producción', waste: 'Desperdicio', stock_count: 'Ajuste de inventario',
  price_change: 'Cambio de precio', recipe_change: 'Cambio de receta',
  product_created: 'Producto nuevo', product_updated: 'Cambio de producto',
  ingredient_created: 'Ingrediente nuevo', ingredient_updated: 'Cambio de ingrediente',
  customer: 'Cliente', supplier: 'Proveedor', agreement: 'Acuerdo de pago',
  user: 'Usuarios', settings: 'Ajustes', void: 'Anulación',
} as const;
export type EventType = keyof typeof EVENT_TYPES;

export async function logEvent(db: Db, user: Pick<User, 'id'>, e: {
  type: EventType; description: string; entity: [string, number]; amount?: Num | null; method?: string | null;
  reverses?: number | null; details?: Record<string, unknown>;
}) {
  return db.insert<{ id: number }>('audit_logs', {
    user_id: user.id, type: e.type, description: e.description, amount: e.amount == null ? null : String(e.amount),
    payment_method: e.method ?? null, entity_type: e.entity[0], entity_id: e.entity[1],
    reverses_event_id: e.reverses ?? null, details: JSON.stringify(e.details ?? {}),
  });
}
