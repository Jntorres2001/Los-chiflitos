import { Link } from 'react-router-dom';
import { Banknote, Bell, CalendarClock, ChartColumn, ChefHat, ChevronRight, ClipboardList, CookingPot, HandCoins, History, NotebookPen, Package, Receipt, Settings, ShoppingBasket, ShoppingCart, Trash2, TrendingUp, Truck, TriangleAlert, UserRound, Users, UsersRound, Wallet, type LucideIcon } from 'lucide-react';
import { useGet, useMe } from '../api';
import { clock, day, longDay, usd } from '../format';
import { Card, cx, List, Load, Page, Row, Section, Tag } from '../ui';
import { STATUS } from './Orders';

const TONE = { hoja: 'bg-hoja text-white', papaya: 'bg-papaya text-white', maiz: 'bg-maiz text-tinta', hojaS: 'bg-hoja-3 text-hoja', papayaS: 'bg-papaya-2 text-papaya', maizS: 'bg-maiz-2 text-tinta', moraS: 'bg-mora-2 text-mora' };
const Tile = ({ to, icon: Icon, label, tone, wide }: { to: string; icon: LucideIcon; label: string; tone: keyof typeof TONE; wide?: boolean }) => (
  <Link to={to} className={cx('flex rounded-3xl p-4 font-display text-xl leading-tight font-bold transition active:scale-[.98]', TONE[tone], wide ? 'col-span-2 min-h-24 items-center gap-4 text-2xl' : 'min-h-28 flex-col justify-between gap-3')}><Icon size={wide ? 44 : 34} strokeWidth={1.9} />{label}</Link>
);
const Stat = ({ label, value, hint, to, strong }: { label: string; value: string; hint?: string; to: string; strong?: boolean }) => (
  <Link to={to} className={cx('rounded-3xl border p-4', strong ? 'border-hoja bg-hoja-3' : 'border-linea bg-white')}><span className="block text-[.95rem] leading-tight text-tinta-2">{label}</span><span className={cx('cifra mt-1 block font-display text-2xl font-bold', value.startsWith('−') && 'text-tomate')}>{value}</span>{hint && <span className="block text-sm text-tinta-2">{hint}</span>}</Link>
);
export function Home() {
  const me = useMe();
  const q = useGet('/dashboard');
  const tiles = ([
    ['sales.create', <Tile key="v" to="/vender" icon={ShoppingBasket} label="Registrar venta" tone="hoja" wide />],
    ['sales.create', <Tile key="f" to="/fiado" icon={NotebookPen} label="Anotar fiado" tone="papaya" />],
    ['receivables.collect', <Tile key="c" to="/cobrar" icon={HandCoins} label="Cobrar deuda" tone="maiz" />],
    ['purchases.manage', <Tile key="b" to="/comprar" icon={ShoppingCart} label="Registrar compra" tone="hojaS" />],
    ['expenses.create', <Tile key="g" to="/gasto" icon={Receipt} label="Registrar gasto" tone="papayaS" />],
    ['production.create', <Tile key="p" to="/preparar" icon={CookingPot} label="Preparar productos" tone="maizS" />],
    ['cash', <Tile key="k" to="/caja" icon={Wallet} label="Ver caja" tone="moraS" />],
    ['orders', <Tile key="o" to="/pedidos/nuevo" icon={CalendarClock} label="Registrar pedido" tone="maizS" />],
    ['all', <Tile key="h" to="/historial" icon={History} label={me.can('history.view_all') ? 'Historial del negocio' : 'Lo que registré'} tone="hojaS" wide />],
  ] as const).filter(([p]) => p === 'all' || (p === 'cash' ? me.can('cash.operate') || me.can('reports.view') : p === 'orders' ? !me.can('reports.view') && me.can('orders.manage') : me.can(p)));
  return (
    <Page title={`Hola, ${me.name.split(' ')[0]}`} action={<img src="/icono.svg" alt="Los Chiflitos" className="size-12" />}>
      <Load q={q}>{(d) => (
        <>
          <p className="-mt-4 mb-4 text-tinta-2 first-letter:uppercase">{longDay(d.today)}</p>
          {!d.cash_open && (me.can('cash.operate')
            ? <Link to="/caja" className="mb-4 flex items-center gap-3 rounded-3xl border-2 border-papaya bg-papaya-2 p-4"><Banknote className="shrink-0 text-papaya" size={32} /><span className="flex-1 leading-snug"><b className="block text-lg">La caja está cerrada</b>Toca aquí para abrirla y empezar el día.</span><ChevronRight /></Link>
            : <div className="mb-4 rounded-3xl bg-papaya-2 p-4 leading-snug"><b className="block text-lg">La caja está cerrada</b>Pide a la administradora que la abra para recibir efectivo.</div>)}
          <div className="grid grid-cols-2 gap-3">{tiles.map(([, el], i) => (tiles.length % 2 && i === tiles.length - 2 ? <div key={el.key} className="col-span-2 grid">{el}</div> : el))}</div>
          {d.alerts.length > 0 && (
            <Section title="Atención">
              <List>{d.alerts.map((a: any, i: number) => <Row key={i} icon={a.kind === 'warn' ? TriangleAlert : Bell} title={a.text} to={a.link} />)}</List>
            </Section>
          )}
          {d.numbers ? (
            <Section title="Así va el día">
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Ventas de hoy" value={usd(d.numbers.sales)} to="/ventas" />
                <Stat label="Dinero recibido hoy" value={usd(d.numbers.received)} to="/ganancias" />
                <Stat label="Nos deben" value={usd(d.numbers.receivable)} to="/cobrar" />
                <Stat label="Gastos de hoy" value={usd(d.numbers.expenses)} to="/gasto" />
                <Stat label="Ganancia estimada hoy" value={usd(d.numbers.net)} to="/ganancias" />
                <Stat label="Dinero disponible" value={usd(d.numbers.available)} to="/caja" strong hint={`Caja ${usd(d.numbers.cash)} · Banco ${usd(d.numbers.bank)}`} />
              </div>
            </Section>
          ) : <Section title="Mis ventas de hoy"><Card><span className="cifra font-display text-3xl font-bold">{usd(d.mine.total)}</span><span className="block text-tinta-2">{d.mine.n === 1 ? '1 venta' : `${d.mine.n} ventas`}</span></Card></Section>}
          {me.can('orders.manage') && d.orders.length > 0 && (
            <Section title="Próximos pedidos">
              <List>{d.orders.map((o: any) => <Row key={o.id} icon={CalendarClock} title={o.customer_name} text={o.items} right={day(o.delivery_date)} sub={o.late ? <Tag tone="tomate">Atrasado</Tag> : o.delivery_time ? clock(o.delivery_time) : STATUS[o.status]} to={`/pedidos/${o.id}`} />)}</List>
            </Section>
          )}
        </>
      )}</Load>
    </Page>
  );
}
export function More() {
  const { can, name } = useMe();
  const groups: [string, [string, LucideIcon, string, string, boolean][]][] = [
    ['Ventas y clientes', [['/ventas', Receipt, 'Ventas', 'Ver ventas y comprobantes', can('sales.create')], ['/pedidos', CalendarClock, 'Pedidos', 'Encargos para otro día', can('orders.manage')], ['/clientes', UsersRound, 'Clientes', 'Datos y cuentas', can('customers.view')]]],
    ['Cocina e inventario', [['/productos', ChefHat, 'Productos y precios', 'Precios, fotos y recetas', can('products.view')], ['/inventario', Package, 'Inventario', 'Cuánto queda de cada cosa', can('inventory.view')], ['/preparar', CookingPot, 'Preparar productos', 'Anotar lo que se cocinó', can('production.create')], ['/desperdicio', Trash2, 'Desperdicios', 'Lo que se dañó o no se vendió', can('inventory.manage')]]],
    ['Compras y dinero', [['/compras', ShoppingCart, 'Compras', 'Lo que se ha comprado', can('purchases.manage')], ['/proveedores', Truck, 'Proveedores', 'A quién compramos y cuánto debemos', can('purchases.manage')], ['/caja/cierres', ClipboardList, 'Cierres de caja', 'Días anteriores', can('cash.operate') || can('reports.view')]]],
    ['Cómo va el negocio', [['/ganancias', TrendingUp, 'Mis ganancias', 'Cuánto se gana y cuánto se puede retirar', can('reports.view')], ['/reportes', ChartColumn, 'Reportes', 'Descargar en PDF o Excel', can('reports.view')], ['/historial', History, can('history.view_all') ? 'Historial del negocio' : 'Lo que registré', 'Todo lo que ha pasado', true]]],
    ['Sistema', [['/usuarios', Users, 'Usuarios', 'Quién puede entrar y qué puede hacer', can('settings.manage')], ['/ajustes', Settings, 'Ajustes', 'Formas de pago, categorías y copia de seguridad', can('settings.manage')], ['/mi-cuenta', UserRound, 'Mi cuenta', `Entraste como ${name}`, true]]],
  ];
  return (
    <Page title="Más opciones">
      {groups.map(([title, items]) => { const on = items.filter((i) => i[4]); return on.length > 0 && <Section key={title} title={title}><List>{on.map(([to, icon, t, text]) => <Row key={to} to={to} icon={icon} title={t} text={text} />)}</List></Section>; })}
    </Page>
  );
}
