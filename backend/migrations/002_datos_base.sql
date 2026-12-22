-- Listas para empezar. No incluye precios, costos, cantidades ni movimientos: eso lo pone el negocio.
INSERT INTO roles (code, name) VALUES ('admin','Administradora'), ('seller','Vendedor');

INSERT INTO permissions (code, description, grantable) VALUES
 ('sales.create','Registrar ventas y fiados',true),
 ('sales.discount','Hacer descuentos',true),
 ('sales.void','Anular operaciones',false),
 ('customers.view','Ver clientes y sus cuentas',true),
 ('customers.manage','Crear y corregir clientes',true),
 ('receivables.collect','Recibir abonos',true),
 ('receivables.manage','Anotar deudas anteriores y acuerdos de pago',true),
 ('orders.manage','Registrar pedidos',true),
 ('products.view','Ver productos y precios',true),
 ('products.manage','Cambiar productos y precios',false),
 ('recipes.manage','Ver costos y cambiar recetas',false),
 ('inventory.view','Ver inventario',true),
 ('inventory.manage','Contar inventario y registrar desperdicios',true),
 ('production.create','Registrar lo que se prepara',true),
 ('purchases.manage','Registrar compras y proveedores',true),
 ('expenses.create','Registrar gastos',true),
 ('cash.operate','Abrir y cerrar la caja',true),
 ('cash.manage','Retiros, ingresos, ajustes y correcciones de caja',false),
 ('history.view_all','Ver el historial de todos',false),
 ('reports.view','Ver ganancias y reportes',false),
 ('settings.manage','Usuarios y ajustes',false);

INSERT INTO role_permissions SELECT r.id, p.code FROM roles r, permissions p WHERE r.code = 'admin';
INSERT INTO role_permissions SELECT r.id, p.code FROM roles r, permissions p
 WHERE r.code = 'seller' AND p.code IN
 ('sales.create','customers.view','customers.manage','receivables.collect','orders.manage','products.view');

INSERT INTO units (code, name, dimension, factor) VALUES
 ('g','gramos','mass',1), ('kg','kilos','mass',1000), ('lb','libras','mass',453.59237), ('oz','onzas','mass',28.349523),
 ('ml','mililitros','volume',1), ('l','litros','volume',1000), ('gal','galones','volume',3785.411784),
 ('u','unidades','count',1), ('doc','docenas','count',12), ('cub','cubetas de 30','count',30);

INSERT INTO payment_methods (name, kind) VALUES ('Efectivo','cash'), ('Transferencia','bank');
INSERT INTO cash_registers (name) VALUES ('Caja principal');

INSERT INTO categories (name) VALUES ('Empanadas'), ('Batidos'), ('Tostadas'), ('Platos'), ('Otros');
INSERT INTO products (name, category_id, stock_mode)
SELECT v.n, c.id, v.m FROM (VALUES
  ('Empanada de pollo','Empanadas','batch'), ('Empanada de queso','Empanadas','batch'),
  ('Batido','Batidos','on_demand'), ('Tostada','Tostadas','on_demand'),
  ('Tonga','Platos','batch'), ('Bollo','Platos','batch')) v(n, c, m)
JOIN categories c ON c.name = v.c;

INSERT INTO ingredients (name, unit_id)
SELECT v.n, u.id FROM (VALUES
  ('Pollo','lb'), ('Queso','lb'), ('Harina','lb'), ('Aceite','l'), ('Huevos','u'), ('Leche','l'), ('Azúcar','lb'),
  ('Frutas','lb'), ('Pan','u'), ('Mantequilla','lb'), ('Condimentos','g'), ('Plátano verde','u'),
  ('Hojas para envolver','u')) v(n, u)
JOIN units u ON u.code = v.u;

INSERT INTO expense_categories (name, kind) VALUES
 ('Gas','production'), ('Empaques','production'), ('Electricidad','operating'), ('Transporte','operating'),
 ('Mantenimiento','operating'), ('Otros gastos','operating'),
 ('Utensilios y equipos','investment'), ('Inversión inicial','investment');

INSERT INTO settings (key, value) VALUES
 ('business_name','"Cafetería Los Chiflitos"'),
 ('business_phone','""'),
 ('sell_without_stock','true');
