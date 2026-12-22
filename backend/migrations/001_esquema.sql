-- Cafetería Los Chiflitos: esquema inicial.
-- Dinero: NUMERIC(12,2). Costos unitarios: NUMERIC(16,6). Cantidades: NUMERIC(14,4) en unidad base (g, ml, u).

-- ───────────── Usuarios y permisos ─────────────
CREATE TABLE roles (
  id    int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code  text NOT NULL UNIQUE,
  name  text NOT NULL
);
CREATE TABLE permissions (
  code        text PRIMARY KEY,
  description text NOT NULL,
  grantable   boolean NOT NULL DEFAULT true
);
CREATE TABLE role_permissions (
  role_id         int  NOT NULL REFERENCES roles,
  permission_code text NOT NULL REFERENCES permissions,
  PRIMARY KEY (role_id, permission_code)
);
CREATE TABLE users (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      text NOT NULL CHECK (username = lower(username)),
  full_name     text NOT NULL,
  password_hash text NOT NULL,
  role_id       int  NOT NULL REFERENCES roles,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (username)
);
-- Permisos adicionales concedidos a una persona (por ejemplo, abrir y cerrar caja).
CREATE TABLE user_permissions (
  user_id         int  NOT NULL REFERENCES users,
  permission_code text NOT NULL REFERENCES permissions,
  PRIMARY KEY (user_id, permission_code)
);
CREATE TABLE user_sessions (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      int  NOT NULL REFERENCES users,
  token_hash   text NOT NULL UNIQUE,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE TABLE login_attempts (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username   text NOT NULL,
  ok         boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON login_attempts (username, created_at);
CREATE TABLE settings (
  key   text PRIMARY KEY,
  value jsonb NOT NULL
);
-- Protege contra registrar dos veces la misma operación.
CREATE TABLE idempotency_keys (
  key          text PRIMARY KEY,
  user_id      int  NOT NULL REFERENCES users,
  request_hash text NOT NULL,
  status       int  NOT NULL,
  response     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Catálogo ─────────────
CREATE TABLE units (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code      text NOT NULL UNIQUE,
  name      text NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('mass','volume','count')),
  factor    numeric(16,6) NOT NULL CHECK (factor > 0)
);
CREATE TABLE payment_methods (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name   text NOT NULL UNIQUE,
  kind   text NOT NULL CHECK (kind IN ('cash','bank','other')),
  active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX one_cash_method ON payment_methods (kind) WHERE kind = 'cash';

CREATE TABLE categories (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name   text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE products (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  category_id int NOT NULL REFERENCES categories,
  price       numeric(12,2) CHECK (price > 0),       -- NULL: todavía sin precio
  description text NOT NULL DEFAULT '',
  -- batch: se prepara por tandas y se guarda; on_demand: se prepara al momento de vender
  stock_mode  text NOT NULL DEFAULT 'batch' CHECK (stock_mode IN ('batch','on_demand')),
  stock_qty   numeric(14,4) NOT NULL DEFAULT 0,
  avg_cost    numeric(16,6) CHECK (avg_cost >= 0),   -- NULL: costo aún desconocido
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON products (lower(name));
CREATE TABLE product_photos (
  product_id int PRIMARY KEY REFERENCES products,
  mime       text NOT NULL,
  data       bytea NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ingredients (
  id        int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      text NOT NULL,
  unit_id   int NOT NULL REFERENCES units,           -- unidad en la que se muestra
  stock_qty numeric(14,4) NOT NULL DEFAULT 0,        -- en unidad base
  min_stock numeric(14,4) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  avg_cost  numeric(16,6) CHECK (avg_cost >= 0),     -- por unidad base; NULL: sin costo
  active    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON ingredients (lower(name));

CREATE TABLE inventory_movements (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ingredient_id int REFERENCES ingredients,
  product_id    int REFERENCES products,
  type          text NOT NULL CHECK (type IN ('initial','purchase','production_in','production_out','sale','waste','adjustment')),
  qty           numeric(14,4) NOT NULL,              -- positivo entra, negativo sale
  unit_cost     numeric(16,6),
  stock_after   numeric(14,4) NOT NULL,
  ref_type      text NOT NULL,
  ref_id        int  NOT NULL,
  reversal_of   int UNIQUE REFERENCES inventory_movements,
  note          text NOT NULL DEFAULT '',
  user_id       int NOT NULL REFERENCES users,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ingredient_id, product_id) = 1)
);
CREATE INDEX ON inventory_movements (ref_type, ref_id);
CREATE INDEX ON inventory_movements (ingredient_id, created_at);
CREATE INDEX ON inventory_movements (product_id, created_at);
CREATE TABLE stock_counts (                           -- conteos y cargas iniciales
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ingredient_id int REFERENCES ingredients,
  product_id    int REFERENCES products,
  kind          text NOT NULL CHECK (kind IN ('initial','count')),
  qty_before    numeric(14,4) NOT NULL,
  qty_counted   numeric(14,4) NOT NULL CHECK (qty_counted >= 0),
  reason        text NOT NULL DEFAULT '',
  user_id       int NOT NULL REFERENCES users,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ingredient_id, product_id) = 1)
);

-- ───────────── Recetas y producción ─────────────
CREATE TABLE recipes (                                -- cada cambio crea una versión nueva
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id int NOT NULL REFERENCES products,
  version    int NOT NULL,
  yield_qty  numeric(14,4) NOT NULL CHECK (yield_qty > 0),
  notes      text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT true,
  user_id    int NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, version)
);
CREATE UNIQUE INDEX one_active_recipe ON recipes (product_id) WHERE active;
CREATE TABLE recipe_items (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  recipe_id     int NOT NULL REFERENCES recipes,
  ingredient_id int NOT NULL REFERENCES ingredients,
  qty           numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_id       int NOT NULL REFERENCES units,
  qty_base      numeric(14,4) NOT NULL CHECK (qty_base > 0),
  UNIQUE (recipe_id, ingredient_id)
);
CREATE TABLE production_batches (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id  int NOT NULL REFERENCES products,
  recipe_id   int REFERENCES recipes,
  qty         numeric(14,4) NOT NULL CHECK (qty > 0),
  total_cost  numeric(14,4),                          -- NULL: costo desconocido
  notes       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id     int NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE production_batch_items (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id      int NOT NULL REFERENCES production_batches,
  ingredient_id int NOT NULL REFERENCES ingredients,
  qty_base      numeric(14,4) NOT NULL CHECK (qty_base > 0),
  unit_cost     numeric(16,6)
);
CREATE TABLE waste_records (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ingredient_id int REFERENCES ingredients,
  product_id    int REFERENCES products,
  batch_id      int REFERENCES production_batches,
  qty_base      numeric(14,4) NOT NULL CHECK (qty_base > 0),
  reason        text NOT NULL CHECK (reason IN ('damaged','unsold','expired','burned','prep_error','other')),
  notes         text NOT NULL DEFAULT '',
  cost          numeric(14,4),
  status        text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id       int NOT NULL REFERENCES users,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ingredient_id, product_id) = 1)
);

-- ───────────── Clientes ─────────────
CREATE TABLE customers (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  phone      text NOT NULL DEFAULT '',
  address    text NOT NULL DEFAULT '',
  notes      text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON customers (lower(name));
CREATE TABLE customer_accounts (                      -- resumen de la cuenta de cada cliente
  customer_id   int PRIMARY KEY REFERENCES customers,
  total_charged numeric(12,2) NOT NULL DEFAULT 0,
  total_paid    numeric(12,2) NOT NULL DEFAULT 0,
  balance       numeric(12,2) NOT NULL DEFAULT 0 CHECK (balance >= 0)
);

-- ───────────── Caja y dinero ─────────────
CREATE TABLE cash_registers (
  id   int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE
);
CREATE TABLE cash_sessions (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  register_id    int NOT NULL REFERENCES cash_registers,
  opened_by      int NOT NULL REFERENCES users,
  opened_at      timestamptz NOT NULL DEFAULT now(),
  opening_amount numeric(12,2) NOT NULL CHECK (opening_amount >= 0),
  closed_by      int REFERENCES users,
  closed_at      timestamptz,
  expected_cash  numeric(12,2),
  counted_cash   numeric(12,2) CHECK (counted_cash >= 0),
  difference     numeric(12,2),
  summary        jsonb,
  notes          text NOT NULL DEFAULT '',
  CHECK ((closed_at IS NULL) = (counted_cash IS NULL))
);
CREATE UNIQUE INDEX one_open_session ON cash_sessions (register_id) WHERE closed_at IS NULL;
CREATE TABLE cash_session_corrections (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  session_id  int NOT NULL REFERENCES cash_sessions,
  old_counted numeric(12,2) NOT NULL,
  new_counted numeric(12,2) NOT NULL CHECK (new_counted >= 0),
  reason      text NOT NULL,
  user_id     int NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now()
);
-- Libro único de dinero, físico y digital. El saldo de cada medio es la suma de sus movimientos.
CREATE TABLE cash_movements (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_method_id int NOT NULL REFERENCES payment_methods,
  cash_session_id   int REFERENCES cash_sessions,
  category          text NOT NULL CHECK (category IN (
    'sale','receivable_payment','order_advance','purchase','supplier_payment','expense','withdrawal',
    'other_income','capital','refund','void_return','adjustment','transfer',
    'opening_difference','closing_difference')),
  amount            numeric(12,2) NOT NULL CHECK (amount <> 0),
  description       text NOT NULL DEFAULT '',
  ref_type          text NOT NULL,
  ref_id            int  NOT NULL,
  reversal_of       int UNIQUE REFERENCES cash_movements,
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON cash_movements (ref_type, ref_id);
CREATE INDEX ON cash_movements (payment_method_id);
CREATE INDEX ON cash_movements (cash_session_id);
CREATE INDEX ON cash_movements (created_at);

-- ───────────── Pedidos, ventas y fiados ─────────────
CREATE TABLE orders (
  id               int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id      int NOT NULL REFERENCES customers,
  delivery_date    date NOT NULL,
  delivery_time    time,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','preparing','ready','delivered','cancelled')),
  total            numeric(12,2) NOT NULL CHECK (total > 0),
  advance_paid     numeric(12,2) NOT NULL DEFAULT 0 CHECK (advance_paid >= 0),
  advance_retained numeric(12,2) NOT NULL DEFAULT 0 CHECK (advance_retained >= 0),
  notes            text NOT NULL DEFAULT '',
  user_id          int NOT NULL REFERENCES users,
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz,
  CHECK (advance_paid <= total)
);
CREATE INDEX ON orders (delivery_date);
CREATE TABLE order_items (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   int NOT NULL REFERENCES orders,
  product_id int NOT NULL REFERENCES products,
  qty        numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price > 0),
  total      numeric(12,2) NOT NULL
);
CREATE TABLE sales (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('normal','order','pending','credit')),
  payment_status  text NOT NULL CHECK (payment_status IN ('paid','partial','unpaid')),
  status          text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  customer_id     int REFERENCES customers,
  label           text NOT NULL DEFAULT '',           -- a nombre de quién, si no es cliente registrado
  order_id        int UNIQUE REFERENCES orders,
  subtotal        numeric(12,2) NOT NULL CHECK (subtotal > 0),
  discount        numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total           numeric(12,2) NOT NULL CHECK (total > 0),
  paid_at_sale    numeric(12,2) NOT NULL CHECK (paid_at_sale >= 0),  -- incluye anticipos aplicados
  advance_applied numeric(12,2) NOT NULL DEFAULT 0,
  cost_total      numeric(14,4) NOT NULL DEFAULT 0,
  cost_complete   boolean NOT NULL,                   -- false: falta el costo de algún producto
  notes           text NOT NULL DEFAULT '',
  cash_session_id int REFERENCES cash_sessions,
  user_id         int NOT NULL REFERENCES users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (total = subtotal - discount),
  CHECK (paid_at_sale <= total),
  CHECK (kind <> 'credit' OR customer_id IS NOT NULL)
);
CREATE INDEX ON sales (created_at);
CREATE INDEX ON sales (customer_id);
CREATE TABLE sale_items (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id    int NOT NULL REFERENCES sales,
  product_id int NOT NULL REFERENCES products,
  qty        numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL,
  total      numeric(12,2) NOT NULL,                  -- después de repartir el descuento
  cost_total numeric(14,4)                            -- NULL: costo desconocido
);
CREATE INDEX ON sale_items (sale_id);
CREATE INDEX ON sale_items (product_id);
CREATE TABLE receivables (
  id              int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id     int REFERENCES customers,
  label           text NOT NULL DEFAULT '',
  sale_id         int UNIQUE REFERENCES sales,        -- NULL: deuda anterior al sistema
  original_amount numeric(12,2) NOT NULL CHECK (original_amount > 0),
  balance         numeric(12,2) NOT NULL CHECK (balance >= 0),
  due_date        date,
  notes           text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','voided')),
  user_id         int NOT NULL REFERENCES users,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (balance <= original_amount),
  CHECK (customer_id IS NOT NULL OR sale_id IS NOT NULL)
);
CREATE INDEX ON receivables (customer_id);
CREATE TABLE receivable_payments (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id       int REFERENCES customers,
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  payment_method_id int NOT NULL REFERENCES payment_methods,
  balance_after     numeric(12,2) NOT NULL,
  notes             text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE receivable_payment_allocations (         -- a qué deuda se aplicó cada abono
  payment_id    int NOT NULL REFERENCES receivable_payments,
  receivable_id int NOT NULL REFERENCES receivables,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (payment_id, receivable_id)
);
CREATE TABLE payment_agreements (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  customer_id int NOT NULL REFERENCES customers,
  installment numeric(12,2) NOT NULL CHECK (installment > 0),
  frequency   text NOT NULL CHECK (frequency IN ('weekly','biweekly','monthly','once')),
  next_date   date NOT NULL,
  notes       text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active','finished')),
  user_id     int NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_active_agreement ON payment_agreements (customer_id) WHERE status = 'active';
CREATE TABLE payments (                               -- cobros de ventas y anticipos de pedidos
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id           int REFERENCES sales,
  order_id          int REFERENCES orders,
  payment_method_id int NOT NULL REFERENCES payment_methods,
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','refunded')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(sale_id, order_id) = 1)
);
CREATE INDEX ON payments (sale_id);
CREATE INDEX ON payments (order_id);

-- ───────────── Proveedores y compras ─────────────
CREATE TABLE suppliers (
  id         int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text NOT NULL,
  phone      text NOT NULL DEFAULT '',
  address    text NOT NULL DEFAULT '',
  supplies   text NOT NULL DEFAULT '',
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ON suppliers (lower(name));
CREATE TABLE purchases (
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  supplier_id    int REFERENCES suppliers,
  total          numeric(12,2) NOT NULL CHECK (total > 0),
  balance        numeric(12,2) NOT NULL CHECK (balance >= 0),
  payment_status text NOT NULL CHECK (payment_status IN ('paid','partial','unpaid')),
  due_date       date,
  notes          text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id        int NOT NULL REFERENCES users,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (balance <= total),
  CHECK (balance = 0 OR supplier_id IS NOT NULL)      -- solo se queda debiendo a un proveedor conocido
);
CREATE INDEX ON purchases (supplier_id);
CREATE INDEX ON purchases (created_at);
CREATE TABLE purchase_items (
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purchase_id   int NOT NULL REFERENCES purchases,
  ingredient_id int NOT NULL REFERENCES ingredients,
  qty           numeric(14,4) NOT NULL CHECK (qty > 0),
  unit_id       int NOT NULL REFERENCES units,
  qty_base      numeric(14,4) NOT NULL CHECK (qty_base > 0),
  total         numeric(12,2) NOT NULL CHECK (total > 0)
);
CREATE INDEX ON purchase_items (ingredient_id);
CREATE TABLE supplier_payments (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purchase_id       int NOT NULL REFERENCES purchases,
  payment_method_id int NOT NULL REFERENCES payment_methods,
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  at_purchase       boolean NOT NULL,
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE price_history (                          -- precios de venta y costos de compra
  id            int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id    int REFERENCES products,
  ingredient_id int REFERENCES ingredients,
  purchase_id   int REFERENCES purchases,
  old_value     numeric(16,6),
  new_value     numeric(16,6) NOT NULL,               -- producto: precio; ingrediente: costo por unidad base
  user_id       int NOT NULL REFERENCES users,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ingredient_id, product_id) = 1)
);

-- ───────────── Gastos, retiros e ingresos ─────────────
CREATE TABLE expense_categories (
  id     int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name   text NOT NULL UNIQUE,
  kind   text NOT NULL CHECK (kind IN ('operating','production','investment')),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE expenses (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id       int NOT NULL REFERENCES expense_categories,
  kind              text NOT NULL CHECK (kind IN ('operating','production','investment')),
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  payment_method_id int NOT NULL REFERENCES payment_methods,
  description       text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON expenses (created_at);
CREATE TABLE personal_withdrawals (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  payment_method_id int NOT NULL REFERENCES payment_methods,
  reason            text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE other_incomes (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind              text NOT NULL CHECK (kind IN ('capital','other_income')), -- capital: dinero puesto por los dueños
  amount            numeric(12,2) NOT NULL CHECK (amount > 0),
  payment_method_id int NOT NULL REFERENCES payment_methods,
  description       text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id           int NOT NULL REFERENCES users,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE account_transfers (                      -- por ejemplo, depositar efectivo en el banco
  id             int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_method_id int NOT NULL REFERENCES payment_methods,
  to_method_id   int NOT NULL REFERENCES payment_methods,
  amount         numeric(12,2) NOT NULL CHECK (amount > 0),
  notes          text NOT NULL DEFAULT '',
  status         text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','voided')),
  user_id        int NOT NULL REFERENCES users,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (from_method_id <> to_method_id)
);

-- ───────────── Historial del negocio ─────────────
CREATE TABLE audit_logs (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at        timestamptz NOT NULL DEFAULT now(),
  user_id           int NOT NULL REFERENCES users,
  type              text NOT NULL,
  description       text NOT NULL,
  amount            numeric(12,2),
  payment_method    text,
  entity_type       text NOT NULL,
  entity_id         int  NOT NULL,
  reverses_event_id int UNIQUE REFERENCES audit_logs,
  details           jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON audit_logs (created_at);
CREATE INDEX ON audit_logs (entity_type, entity_id);

-- ───────────── Nada confirmado se borra ─────────────
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Los registros de % no se pueden borrar ni alterar', TG_TABLE_NAME;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales','sale_items','payments','receivables','receivable_payments',
    'receivable_payment_allocations','orders','purchases','purchase_items','supplier_payments',
    'expenses','personal_withdrawals','other_incomes','account_transfers','cash_sessions',
    'production_batches','production_batch_items','waste_records','stock_counts','recipes']
  LOOP
    EXECUTE format('CREATE TRIGGER no_delete BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['cash_movements','inventory_movements','audit_logs','price_history',
    'recipe_items','cash_session_corrections']
  LOOP
    EXECUTE format('CREATE TRIGGER no_change BEFORE DELETE OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t);
  END LOOP;
END $$;
