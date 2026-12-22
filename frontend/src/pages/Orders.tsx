import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarClock, Plus } from 'lucide-react';
import { useGet, useMe, useSend } from '../api';
import { cents, clock, day, fromCents, longDay, qty, usd, when } from '../format';
import { Area, Button, Card, Choice, DateInput, Empty, Field, Line, List, Load, MethodPicker, Money, Notice, Page, Row, Section, Sheet, Tag, Text, useToggle } from '../ui';

export const STATUS: Record<string, string> = { pending: 'Pendiente', confirmed: 'Confirmado', preparing: 'En preparación', ready: 'Listo', delivered: 'Entregado', cancelled: 'Cancelado' };
const TONE: Record<string, 'gris' | 'hoja' | 'maiz' | 'papaya' | 'tomate'> = { pending: 'gris', confirmed: 'maiz', preparing: 'papaya', ready: 'hoja', delivered: 'hoja', cancelled: 'tomate' };
export function Orders() {
  const [closed, toggle] = useToggle();
  const q = useGet<any[]>(`/orders${closed ? '?closed=1' : ''}`);
  return (
    <Page title={closed ? 'Pedidos terminados' : 'Pedidos'} back={closed ? toggle : '/mas'}>
      {!closed && <Link to="/pedidos/nuevo" className="mb-4 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-hoja text-lg font-bold text-white"><Plus />Pedido nuevo</Link>}
      <Load q={q}>{(rows) => rows.length ? (
        <List>{rows.map((o) => <Row key={o.id} icon={CalendarClock} to={`/pedidos/${o.id}`} title={o.customer_name} text={<>{o.items.map((i: any) => `${qty(i.qty)} ${i.name}`).join(', ')}<br /><Tag tone={o.late ? 'tomate' : TONE[o.status]}>{o.late ? 'Atrasado' : STATUS[o.status]}</Tag></>} right={day(o.delivery_date)} sub={o.delivery_time && clock(o.delivery_time)} />)}</List>
      ) : <Empty>{closed ? 'Todavía no hay pedidos terminados.' : 'No hay pedidos pendientes.'}</Empty>}</Load>
      {!closed && <Button tone="plano" className="mt-3" onClick={toggle}>Ver pedidos terminados</Button>}
    </Page>
  );
}
export function OrderPage() {
  const id = Number(useParams().id);
  const q = useGet(`/orders/${id}`);
  const go = useNavigate();
  const { can } = useMe();
  const { send } = useSend();
  const [sheet, setSheet] = useState<'deliver' | 'advance' | 'cancel' | 'edit' | null>(null);
  const close = () => setSheet(null);
  return (
    <Page title={`Pedido #${id}`} back="/pedidos">
      <Load q={q}>{(o) => {
        const open = !['delivered', 'cancelled'].includes(o.status);
        return (
          <>
            <Card>
              <div className="flex items-start justify-between gap-3"><Link to={`/clientes/${o.customer_id}`} className="font-display text-2xl leading-tight font-bold underline decoration-linea underline-offset-4">{o.customer_name}</Link><Tag tone={TONE[o.status]}>{STATUS[o.status]}</Tag></div>
              <p className={`mt-1 text-lg first-letter:uppercase ${o.late ? 'font-bold text-tomate' : ''}`}>{longDay(o.delivery_date)}{o.delivery_time && `, ${clock(o.delivery_time)}`}{o.late && ' (atrasado)'}</p>
              {o.customer_phone && <a href={`tel:${o.customer_phone}`} className="inline-block py-1 text-tinta-2 underline">{o.customer_phone}</a>}
              <div className="mt-2 border-t border-linea pt-2">{o.items.map((i: any) => <Line key={i.product_id} label={`${qty(i.qty)} × ${i.name}`} value={usd(i.total)} />)}</div>
              <div className="mt-1 border-t border-linea pt-1">
                <Line strong label="Total" value={usd(o.total)} />
                {o.payments.map((p: any, i: number) => <Line key={i} label={`Anticipo (${p.method}), ${when(p.created_at)}${p.status === 'refunded' ? ' · devuelto' : ''}`} value={usd(p.amount)} />)}
                {open && <Line strong label="Falta pagar" value={usd(o.balance)} />}
              </div>
              {o.notes && <p className="mt-2 rounded-2xl bg-fondo p-3">{o.notes}</p>}
            </Card>
            {o.sale_id && <Link to={`/ventas/${o.sale_id}`} className="mt-4 block py-2 text-center font-bold text-hoja underline">Ver el comprobante de la venta</Link>}
            {open && (
              <>
                <Section title="¿Cómo va?"><Choice value={o.status} onChange={(status) => send(`/orders/${id}/status`, { status })} options={['pending', 'confirmed', 'preparing', 'ready'].map((v) => ({ value: v, label: STATUS[v] }))} /></Section>
                <Button className="mt-6 text-xl" onClick={() => setSheet('deliver')}>Entregar pedido</Button>
                <div className="mt-3 grid grid-cols-2 gap-3">{cents(o.balance) > 0 && <Button tone="suave" className="text-base" onClick={() => setSheet('advance')}>Recibir anticipo</Button>}<Button tone="suave" className="text-base" onClick={() => setSheet('edit')}>Cambiar fecha</Button></div>
                {(can('sales.void') || !cents(o.advance_paid)) && <Button tone="plano" className="mt-2 text-tomate" onClick={() => setSheet('cancel')}>Cancelar pedido</Button>}
              </>
            )}
            {(sheet === 'deliver' || sheet === 'advance') && <PaySheet o={o} deliver={sheet === 'deliver'} onClose={close} onSale={(s) => go(`/ventas/${s}`)} />}
            {sheet === 'edit' && <EditOrder o={o} onClose={close} />}
            {sheet === 'cancel' && <CancelOrder o={o} onClose={close} />}
          </>
        );
      }}</Load>
    </Page>
  );
}
function PaySheet({ o, deliver, onClose, onSale }: { o: any; deliver: boolean; onClose: () => void; onSale: (id: number) => void }) {
  const { send, busy } = useSend();
  const [left] = useState(cents(o.balance));
  const [amount, setAmount] = useState(deliver ? fromCents(left) : ''), [method, setMethod] = useState<number | null>(null);
  const a = cents(amount);
  const save = async () => {
    const r = await send(`/orders/${o.id}/${deliver ? 'deliver' : 'advance'}`, { payments: a ? [{ methodId: method, amount: fromCents(a) }] : [] }, { done: deliver ? 'Pedido entregado' : 'Anticipo guardado' });
    if (r) { onClose(); if (deliver) onSale(r.id); }
  };
  return (
    <Sheet title={deliver ? 'Entregar pedido' : 'Recibir anticipo'} onClose={onClose}>
      <div className="mb-4 rounded-3xl bg-maiz-2 p-4"><Line strong label="Falta pagar" value={usd(fromCents(left))} /></div>
      {left > 0 && <Field label="¿Cuánto paga ahora?" hint={deliver ? 'Lo que no pague queda anotado en su cuenta.' : undefined}><Money big value={amount} onChange={setAmount} /></Field>}
      {a > 0 && <MethodPicker value={method} onChange={setMethod} />}
      {deliver && a < left && <div className="mt-4"><Notice>{o.customer_name} queda debiendo <b>{usd(fromCents(left - a))}</b>.</Notice></div>}
      <Button className="mt-5" busy={busy} disabled={a > left || (a > 0 && !method) || (!deliver && !a)} onClick={save}>{deliver ? 'Confirmar entrega' : 'Guardar anticipo'}</Button>
    </Sheet>
  );
}
function EditOrder({ o, onClose }: { o: any; onClose: () => void }) {
  const { send, busy } = useSend();
  const [date, setDate] = useState(o.delivery_date), [time, setTime] = useState(o.delivery_time ?? ''), [notes, setNotes] = useState(o.notes);
  const save = async () => { if (await send(`/orders/${o.id}`, { deliveryDate: date, deliveryTime: time || null, notes }, { method: 'PUT', done: 'Guardado' })) onClose(); };
  return (
    <Sheet title="Cambiar entrega" onClose={onClose}>
      <Field label="Fecha"><DateInput value={date} onChange={setDate} /></Field>
      <Field label="Hora (opcional)"><Text type="time" value={time} onChange={setTime} /></Field>
      <Field label="Notas"><Area value={notes} onChange={setNotes} /></Field>
      <Button busy={busy} disabled={!date} onClick={save}>Guardar</Button>
    </Sheet>
  );
}
function CancelOrder({ o, onClose }: { o: any; onClose: () => void }) {
  const { send, busy } = useSend();
  const [reason, setReason] = useState(''), [refund, setRefund] = useState<number | null>(null);
  const has = cents(o.advance_paid) > 0;
  const save = async () => { if (await send(`/orders/${o.id}/cancel`, { reason, refund: refund !== 0 }, { done: 'Pedido cancelado' })) onClose(); };
  return (
    <Sheet title="¿Cancelar el pedido?" onClose={onClose}>
      {has && <div className="mb-4"><p className="mb-1.5 font-semibold">Dejó {usd(o.advance_paid)} de anticipo. ¿Qué hacemos?</p><Choice value={refund} onChange={setRefund} options={[{ value: 1, label: 'Se lo devuelvo' }, { value: 0, label: 'Se queda en el negocio' }]} /></div>}
      <Field label="¿Por qué se cancela?"><Area value={reason} onChange={setReason} /></Field>
      <Button tone="tomate" busy={busy} disabled={reason.trim().length < 3 || (has && refund === null)} onClick={save}>Sí, cancelar</Button>
    </Sheet>
  );
}
