import { useParams } from 'react-router-dom';
import { ChartColumn } from 'lucide-react';
import { useGet } from '../api';
import { cents, day, fullDate, qty, usd } from '../format';
import { Bars, Card, cx, Empty, Line, List, Load, Notice, Page, RangePicker, Row, Section, useRange } from '../ui';
import { Downloads } from './History';

const neg = (v: string) => usd(cents(v) ? -Number(v) : 0);
const Rule = () => <div className="my-1 border-t border-linea" />;
export function Finances() {
  const [range, setRange] = useRange('mes');
  const q = useGet(`/finances?from=${range.from}&to=${range.to}`);
  return (
    <Page title="Mis ganancias" back="/mas">
      <RangePicker value={range} onChange={setRange} />
      <Load q={q}>{({ period: p, now: n, days }) => {
        const active = days.filter((d: any) => cents(d.sales));
        return (
          <>
            <div className={cx('rounded-3xl p-5', cents(p.net) < 0 ? 'bg-tomate-2' : 'bg-hoja text-white')}><span className="block">{cents(p.net) < 0 ? 'Pérdida en estas fechas' : 'Ganancia estimada en estas fechas'}</span><span className="cifra font-display text-5xl font-bold">{usd(p.net)}</span></div>
            {(p.sales_without_cost > 0 || p.waste_without_cost > 0) && <div className="mt-3"><Notice>{p.sales_without_cost === 0 ? 'Hay desperdicios sin costo' : p.sales_without_cost === 1 ? 'Una venta no tiene el costo completo' : `${p.sales_without_cost} ventas no tienen el costo completo`}, así que la ganancia real es menor. Crea las recetas y registra las compras para que sea exacta.</Notice></div>}
            <Section title="Cómo se calcula">
              <Card>
                <Line label={`Ventas (${p.sales_count})`} value={usd(p.sales)} /><Line label="Lo que costó prepararlo" value={neg(p.cost)} minus={cents(p.cost) > 0} /><Rule />
                <Line strong label="Queda de las ventas" value={usd(p.gross)} />
                <Line label="Gastos del negocio" value={neg(p.operating)} minus={cents(p.operating) > 0} /><Line label="Gastos de producción (gas, empaques)" value={neg(p.production)} minus={cents(p.production) > 0} /><Line label="Desperdicios" value={neg(p.waste)} minus={cents(p.waste) > 0} />
                {cents(p.stock_diff) !== 0 && <Line label="Diferencias al contar inventario" value={usd(p.stock_diff)} minus={cents(p.stock_diff) < 0} />}
                {cents(p.cash_diff) !== 0 && <Line label="Faltantes y sobrantes de caja" value={usd(p.cash_diff)} minus={cents(p.cash_diff) < 0} />}
                {cents(p.other_income) !== 0 && <Line label="Otros ingresos" value={usd(p.other_income)} />}
                <Rule /><Line strong label="Ganancia estimada" value={usd(p.net)} minus={cents(p.net) < 0} />
              </Card>
            </Section>
            <Section title="El dinero que entró y salió">
              <Card>
                <Line strong label="Recibido de clientes" value={usd(p.received)} />{p.received_by.map((r: any) => <Line key={r.name} label={r.name} value={usd(r.amount)} />)}<Rule />
                <Line label="Quedó fiado" value={usd(p.credit_given)} /><Line label="Deudas cobradas" value={usd(p.debts_collected)} /><Line label="Compras de ingredientes" value={usd(p.purchases)} /><Line label="Inversiones" value={usd(p.investment)} /><Line label="Retiros personales" value={usd(p.withdrawals)} />
              </Card>
              <p className="mt-2 text-tinta-2">Las compras se restan de la ganancia solo cuando el ingrediente se vende o se pierde, para no descontarlas dos veces.</p>
            </Section>
            {active.length > 1 && <Section title="Ventas por día"><Card><Bars rows={active.map((d: any) => ({ label: day(d.day), value: Number(d.sales) }))} /></Card></Section>}
            <Section title="Cómo está el negocio hoy">
              <div className="mb-3 rounded-3xl bg-maiz p-5"><span className="block font-semibold">Puedes retirar hasta</span><span className="cifra font-display text-4xl font-bold">{usd(n.can_withdraw)}</span><span className="mt-1 block leading-snug">{cents(n.can_withdraw) ? 'Sin tocar el dinero con el que trabaja el negocio.' : 'Por ahora es mejor dejar el dinero en el negocio.'}</span></div>
              <Card>
                {n.money.map((m: any) => <Line key={m.name} label={m.name} value={usd(m.amount)} />)}<Line strong label="Dinero disponible" value={usd(n.available)} /><Rule />
                <Line label="Nos deben los clientes" value={usd(n.receivable)} /><Line label="Inventario (lo que costó)" value={usd(n.stock)} /><Line label="Debemos a proveedores" value={neg(n.payable)} minus={cents(n.payable) > 0} /><Line label="Anticipos de pedidos sin entregar" value={neg(n.advances)} minus={cents(n.advances) > 0} />
              </Card>
              <Card className="mt-3"><Line label="Ganancia desde el inicio" value={usd(n.profit_total)} /><Line label="Ya retirado" value={neg(n.withdrawn_total)} minus={cents(n.withdrawn_total) > 0} /><Line strong label="Ganancia que queda" value={usd(n.profit_kept)} /></Card>
              <p className="mt-2 text-tinta-2">Lo que puedes retirar es la ganancia que queda, pero nunca más que el dinero disponible después de apartar lo de proveedores y anticipos.{n.sales_without_cost > 0 && ' Como hay ventas sin costo, puede salir más alto de lo real.'}</p>
            </Section>
          </>
        );
      }}</Load>
    </Page>
  );
}
export function Reports() {
  const q = useGet<any[]>('/reports');
  return <Page title="Reportes" back="/mas"><Load q={q}>{(rows) => <List>{rows.map((r) => <Row key={r.key} icon={ChartColumn} title={r.name} to={`/reportes/${r.key}`} />)}</List>}</Load></Page>;
}
const show = (v: any, type: string) => {
  if (v === null || v === undefined || v === '') return '';
  if (type === 'money') return usd(v);
  if (type === 'qty') return qty(v);
  if (type === 'percent') return `${Number(v).toFixed(1)}%`;
  return type === 'date' || type === 'datetime' ? fullDate(v) : String(v);
};
const right = (t: string) => ['money', 'qty', 'percent'].includes(t);
export function ReportPage() {
  const { key } = useParams();
  const [range, setRange] = useRange('mes');
  const params = `from=${range.from}&to=${range.to}`;
  const q = useGet(`/reports/${key}?${params}`);
  return (
    <Page title={q.data?.title ?? 'Reporte'} back="/reportes">
      {!q.data?.live && <RangePicker value={range} onChange={setRange} />}
      <Load q={q}>{(r) => {
        const col = (k: string) => r.columns.find((c: any) => c.key === k);
        const byDay = r.chart?.label === 'day', charted = r.chart ? r.rows.filter((x: any) => x[r.chart.value] !== null) : [], bars = byDay ? charted.slice(-31) : charted.slice(0, 12);
        return (
          <>
            <Downloads path={(f) => `/api/export/reporte/${key}.${f}?${params}`} />
            {r.note && <div className="mt-4"><Notice>{r.note}</Notice></div>}
            {!r.rows.length && <div className="mt-4"><Empty>No hay datos en estas fechas.</Empty></div>}
            {bars.length > 1 && <Card className="mt-4"><h2 className="mb-3 text-lg">{col(r.chart.value).label}</h2><Bars money={col(r.chart.value).type === 'money'} rows={bars.map((x: any) => ({ label: show(x[r.chart.label], col(r.chart.label).type), value: Number(x[r.chart.value]) }))} /></Card>}
            {r.rows.length > 0 && (
              <div className="mt-4 overflow-x-auto rounded-3xl border border-linea bg-white">
                <table className="w-full border-collapse text-[.95rem]">
                  <thead><tr>{r.columns.map((c: any) => <th key={c.key} className={cx('bg-hoja px-3 py-3 font-semibold whitespace-nowrap text-white', right(c.type) ? 'text-right' : 'text-left')}>{c.label}</th>)}</tr></thead>
                  <tbody>{r.rows.map((x: any, i: number) => <tr key={i} className="border-t border-linea">{r.columns.map((c: any) => <td key={c.key} className={cx('px-3 py-2.5 align-top', right(c.type) ? 'cifra text-right whitespace-nowrap' : 'min-w-28')}>{show(x[c.key], c.type)}</td>)}</tr>)}</tbody>
                  {r.totals && <tfoot><tr className="border-t-2 border-tinta bg-maiz-2 font-bold">{r.columns.map((c: any, i: number) => <td key={c.key} className={cx('px-3 py-3', right(c.type) && 'cifra text-right whitespace-nowrap')}>{r.totals[c.key] !== undefined ? show(r.totals[c.key], c.type) : i === 0 ? 'Total' : ''}</td>)}</tr></tfoot>}
                </table>
              </div>
            )}
          </>
        );
      }}</Load>
    </Page>
  );
}
