import { useParams } from 'react-router-dom';
import { useGet, useMe } from '../api';
import { cents, fromCents, usd, when } from '../format';
import { saleTicket, TicketView } from '../receipt';
import { Card, Empty, Line, List, Load, Page, RangePicker, Row, Tag, useRange } from '../ui';
import { VoidButton } from '../void';

const PayTag = ({ s }: { s: any }) => s.status === 'voided' ? <Tag tone="tomate">Anulada</Tag> : s.payment_status === 'paid' ? <Tag tone="hoja">Pagada</Tag> : <Tag tone="papaya">Debe {usd(s.debt)}</Tag>;
export function Sales() {
  const [range, setRange] = useRange();
  const { can } = useMe();
  const q = useGet<any[]>(`/sales?from=${range.from}&to=${range.to}`);
  return (
    <Page title={can('history.view_all') ? 'Ventas' : 'Mis ventas'} back="/mas">
      <RangePicker value={range} onChange={setRange} />
      <Load q={q}>{(rows) => {
        const ok = rows.filter((r) => r.status !== 'voided');
        if (!rows.length) return <Empty>No hay ventas en estas fechas.</Empty>;
        return (
          <>
            <Card className="mb-4"><Line strong label={`${ok.length} ${ok.length === 1 ? 'venta' : 'ventas'}`} value={usd(fromCents(ok.reduce((a, r) => a + cents(r.total), 0)))} />{rows.length === 500 && <p className="text-tinta-2">Solo se suman las 500 más recientes. Para el total usa Reportes.</p>}</Card>
            <List>{rows.map((s) => <Row key={s.id} to={`/ventas/${s.id}`} muted={s.status === 'voided'} title={s.customer_name || s.items} text={<>{s.customer_name && <>{s.items}<br /></>}{when(s.created_at)} · {s.user_name}</>} right={usd(s.total)} sub={<PayTag s={s} />} />)}</List>
          </>
        );
      }}</Load>
    </Page>
  );
}
export function SaleView() {
  const { id } = useParams();
  const q = useGet(`/sales/${id}`);
  return (
    <Page title={`Venta #${id}`} back>
      <Load q={q}>{(s) => (
        <>
          <TicketView t={saleTicket(s)} />
          {s.cost_total !== undefined && s.status !== 'voided' && (
            <Card className="mx-auto mt-4 max-w-sm">{s.cost_complete
              ? <><Line label="Costo de prepararlo" value={usd(s.cost_total)} /><Line strong label="Ganancia" value={usd(Number(s.total) - Number(s.cost_total))} /></>
              : <p className="text-tinta-2">No se puede calcular la ganancia: a algún producto le falta la receta o el costo.</p>}</Card>
          )}
          {s.status !== 'voided' && <div className="mx-auto max-w-sm"><VoidButton entity="sale" id={s.id} what="esta venta" label="Anular venta" /></div>}
        </>
      )}</Load>
    </Page>
  );
}
