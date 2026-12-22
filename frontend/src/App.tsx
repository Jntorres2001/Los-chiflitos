import { useEffect, type ReactNode } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { HandCoins, House, LayoutGrid, ShoppingBasket, Wallet, WifiOff } from 'lucide-react';
import { useMe, useStatus } from './api';
import { cx, Empty, Load } from './ui';
import { useOnline } from './online';
import { Login, Setup } from './pages/Enter';
import { Home, More } from './pages/Home';
import { SaleFlow } from './pages/SaleFlow';
import { SaleView, Sales } from './pages/Sales';
import { Collect, CustomerPage, Customers } from './pages/Customers';
import { OrderPage, Orders } from './pages/Orders';
import { BuyPage, Purchases, SupplierPage, Suppliers } from './pages/Purchases';
import { CashPage, CashSession, CashSessions, Expenses } from './pages/Cash';
import { History } from './pages/History';
import { ProductEdit, Products, RecipePage } from './pages/Products';
import { Inventory, ItemMovements, Produce, WastePage } from './pages/Inventory';
import { Finances, ReportPage, Reports } from './pages/Reports';
import { Account, SettingsPage, Users } from './pages/Settings';

export function App() {
  const status = useStatus();
  const online = useOnline();
  return (
    <>
      {!online && <div role="alert" className="flex items-center justify-center gap-2 bg-tomate px-4 py-2 font-semibold text-white"><WifiOff size={20} />Sin internet. No se puede guardar nada por ahora.</div>}
      <Load q={status}>{(s) => (s.needsSetup ? <Setup needsCode={s.needsCode} /> : s.user ? <Main key={s.user.id} /> : <Login name={s.businessName} />)}</Load>
    </>
  );
}
const FULL = ['/vender', '/fiado', '/pedidos/nuevo', '/comprar', '/preparar', '/gasto'];
function Main() {
  const { can } = useMe();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const need = (p: string | string[], el: ReactNode) => ([p].flat().some(can) ? el : <div className="p-6 pt-12"><Empty>No tienes permiso para ver esto. Pídeselo a la administradora.</Empty></div>);
  return (
    <>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/vender" element={need('sales.create', <SaleFlow key="v" mode="venta" />)} />
          <Route path="/fiado" element={need('sales.create', <SaleFlow key="f" mode="fiado" />)} />
          <Route path="/pedidos/nuevo" element={need('orders.manage', <SaleFlow key="p" mode="pedido" />)} />
          <Route path="/ventas" element={need('sales.create', <Sales />)} />
          <Route path="/ventas/:id" element={need('sales.create', <SaleView />)} />
          <Route path="/cobrar" element={need('customers.view', <Collect />)} />
          <Route path="/clientes" element={need('customers.view', <Customers />)} />
          <Route path="/clientes/:id" element={need('customers.view', <CustomerPage />)} />
          <Route path="/pedidos" element={need('orders.manage', <Orders />)} />
          <Route path="/pedidos/:id" element={need('orders.manage', <OrderPage />)} />
          <Route path="/comprar" element={need('purchases.manage', <BuyPage />)} />
          <Route path="/compras" element={need('purchases.manage', <Purchases />)} />
          <Route path="/proveedores" element={need('purchases.manage', <Suppliers />)} />
          <Route path="/proveedores/:id" element={need('purchases.manage', <SupplierPage />)} />
          <Route path="/gasto" element={need('expenses.create', <Expenses />)} />
          <Route path="/caja" element={need(['cash.operate', 'reports.view'], <CashPage />)} />
          <Route path="/caja/cierres" element={need(['cash.operate', 'reports.view'], <CashSessions />)} />
          <Route path="/caja/cierres/:id" element={need(['cash.operate', 'reports.view'], <CashSession />)} />
          <Route path="/historial" element={<History />} />
          <Route path="/productos" element={need('products.view', <Products />)} />
          <Route path="/productos/nuevo" element={need('products.manage', <ProductEdit />)} />
          <Route path="/productos/:id" element={need('products.manage', <ProductEdit />)} />
          <Route path="/productos/:id/receta" element={need('recipes.manage', <RecipePage />)} />
          <Route path="/preparar" element={need('production.create', <Produce />)} />
          <Route path="/inventario" element={need('inventory.view', <Inventory />)} />
          <Route path="/inventario/:kind/:id" element={need('inventory.view', <ItemMovements />)} />
          <Route path="/desperdicio" element={need('inventory.manage', <WastePage />)} />
          <Route path="/ganancias" element={need('reports.view', <Finances />)} />
          <Route path="/reportes" element={need('reports.view', <Reports />)} />
          <Route path="/reportes/:key" element={need('reports.view', <ReportPage />)} />
          <Route path="/usuarios" element={need('settings.manage', <Users />)} />
          <Route path="/ajustes" element={need('settings.manage', <SettingsPage />)} />
          <Route path="/mi-cuenta" element={<Account />} />
          <Route path="/mas" element={<More />} />
          <Route path="*" element={<div className="p-6 pt-12"><Empty>Esta página no existe.</Empty></div>} />
        </Routes>
      </main>
      {!FULL.includes(pathname) && (
        <nav aria-label="Principal" className="no-print fixed inset-x-0 bottom-0 z-10 border-t border-linea bg-white pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex max-w-2xl">
            {([['/', 'Inicio', House, true], ['/vender', 'Vender', ShoppingBasket, can('sales.create')], ['/cobrar', 'Cobrar', HandCoins, can('customers.view')], ['/caja', 'Caja', Wallet, can('cash.operate') || can('reports.view')], ['/mas', 'Más', LayoutGrid, true]] as const).filter((x) => x[3]).map(([to, label, Icon]) => (
              <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => cx('flex min-h-16 flex-1 flex-col items-center justify-center gap-0.5 text-sm font-semibold', isActive ? 'text-hoja' : 'text-tinta-2')}>
                {({ isActive }) => <><span className={cx('rounded-full px-4 py-0.5', isActive && 'bg-maiz')}><Icon size={25} /></span>{label}</>}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </>
  );
}
