import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, HandCoins, MessageCircle, NotebookPen, Pencil } from 'lucide-react';
import { useGet, useLists, useMe, useSend, type Customer } from '../api';
import { cents, day, fromCents, fullDate, plain, today, usd, waPhone, when } from '../format';
import { CustomerPicker } from '../pickers';
import { paymentTicket, TicketView } from '../receipt';
import { Area, Button, Card, Choice, DateInput, Empty, Field, Line, List, Load, MethodPicker, Money, Notice, Page, Row, SearchBox, Section, Select, Sheet, Tag, Text } from '../ui';
import { VoidButton } from '../void';

interface Debt { customerId?: number; receivableId?: number; name: string; balance: string }
/** Recibir un abono: cuánto, cómo y listo. */
function CollectSheet({ d, onClose, onDone }: { d: Debt; onClose: () => void; onDone: (p: any) => void }) {
  const { send, busy } = useSend();
  const [amount, setAmount] = useState(''), [method, setMethod] = useState<number | null>(null);
  const owed = cents(d.balance), a = cents(amount);
  const save = async () => {
    const r = await send('/receivables/collect', { customerId: d.customerId, receivableId: d.receivableId, amount: fromCents(a), methodId: method });
    if (r) onDone(r);
  };
  return (
    <Sheet title={`Cobrar a ${d.name}`} onClose={onClose}>
      <div className="mb-4 rounded-3xl bg-papaya-2 p-4"><Line strong label="Debe" value={usd(d.balance)} /></div>
      <Field label="¿Cuánto paga?"><Money big value={amount} onChange={setAmount} /></Field>
      <Button tone="maiz" className="-mt-1 mb-4" onClick={() => setAmount(fromCents(owed))}>Paga todo: {usd(d.balance)}</Button>
      {a > owed && <div className="mb-4"><Notice tone="tomate">Solo debe {usd(d.balance)}.</Notice></div>}
      <p className="mb-1.5 font-semibold">¿Cómo paga?</p>
      <MethodPicker value={method} onChange={setMethod} />
      {a > 0 && a <= owed && <div className="mt-4 rounded-3xl bg-hoja-3 p-4"><Line strong label={a === owed ? 'Queda sin deuda' : 'Le va a faltar'} value={usd(fromCents(owed - a))} /></div>}
      <Button className="mt-5 text-xl" busy={busy} disabled={!a || a > owed || !method} onClick={save}>Recibir {usd(fromCents(a))}</Button>
    </Sheet>
  );
}
function Paid({ p, onClose }: { p: any; onClose: () => void }) {
  return (
    <Sheet title="¡Abono guardado!" onClose={onClose}>
      <div className="mb-4 flex items-center gap-3 rounded-3xl bg-hoja-3 p-4 text-lg leading-snug font-semibold text-hoja"><CheckCircle2 size={40} className="shrink-0" />{cents(p.balance_after) ? `${p.customer_name} todavía debe ${usd(p.balance_after)}` : `${p.customer_name} ya no debe nada`}</div>
      <TicketView t={paymentTicket(p)} />
      <Button className="mt-4" onClick={onClose}>Listo</Button>
    </Sheet>
  );
}
export function Collect() {
  const q = useGet('/receivables');
  const { can } = useMe();
  const [d, setD] = useState<Debt | null>(null), [paid, setPaid] = useState<any>(null), [text, setText] = useState(''), [order, setOrder] = useState('amount'), [since, setSince] = useState('all');
  const pick = can('receivables.collect') ? setD : undefined;
  return (
    <Page title="Cobrar deudas">
      <Load q={q}>{(r) => {
        const all: any[] = r.customers, total = [...all, ...r.pending].reduce((a, c) => a + cents(c.balance), 0);
        if (!total) return <Empty>Nadie debe nada. ¡Todo cobrado!</Empty>;
        const rows = all
          .filter((c) => plain(`${c.name} ${c.phone}`).includes(plain(text)) && (since === 'all' || (since === 'late' ? c.overdue : c.days >= Number(since))))
          .sort((a, b) => (order === 'amount' ? cents(b.balance) - cents(a.balance) : a.oldest_debt.localeCompare(b.oldest_debt)));
        return (
          <>
            <div className="mb-4 rounded-3xl bg-maiz p-4"><span className="block">Nos deben en total</span><span className="cifra font-display text-4xl font-bold">{usd(fromCents(total))}</span></div>
            {r.pending.length > 0 && (
              <Section title="Pagan más tarde"><List>{r.pending.map((p: any) => <Row key={p.id} title={p.label || 'Sin nombre'} text={<>{p.items}<br />{when(p.created_at)}</>} right={usd(p.balance)} onClick={pick && (() => pick({ receivableId: p.id, name: p.label || 'cliente', balance: p.balance }))} />)}</List></Section>
            )}
            {all.length > 0 && (
              <Section title="Clientes que deben">
                {all.length > 6 && <SearchBox value={text} onChange={setText} placeholder="Buscar por nombre o teléfono" />}
                {all.length > 1 && (
                  <div className="mb-3 grid grid-cols-2 gap-3">
                    <Select aria-label="Orden" value={order} onChange={setOrder}><option value="amount">Deben más</option><option value="old">Más antiguas</option></Select>
                    <Select aria-label="Desde cuándo" value={since} onChange={setSince}><option value="all">Todas</option><option value="late">Fecha vencida</option><option value="8">Más de 7 días</option><option value="31">Más de 30 días</option></Select>
                  </div>
                )}
                {rows.length ? <List>{rows.map((c) => (
                  <div key={c.id} className="p-4">
                    <Link to={`/clientes/${c.id}`} className="flex items-start justify-between gap-3">
                      <span className="min-w-0"><b className="block text-lg leading-snug">{c.name}</b><span className="text-tinta-2">Debe desde {day(c.oldest_debt).toLowerCase()}{c.days > 0 && ` (${c.days} ${c.days === 1 ? 'día' : 'días'})`}</span>{c.overdue && <span className="block"><Tag tone="tomate">Fecha vencida</Tag></span>}</span>
                      <b className="cifra text-2xl">{usd(c.balance)}</b>
                    </Link>
                    <div className="mt-3 grid grid-cols-2 gap-2.5">
                      {pick && <Button icon={HandCoins} className="min-h-12 text-base" onClick={() => pick({ customerId: c.id, name: c.name, balance: c.balance })}>Cobrar</Button>}
                      <Link to={`/clientes/${c.id}`} className="grid min-h-12 place-items-center rounded-2xl border-2 border-linea font-bold">Ver cuenta</Link>
                    </div>
                  </div>
                ))}</List> : <Empty>No hay clientes así.</Empty>}
              </Section>
            )}
          </>
        );
      }}</Load>
      {d && <CollectSheet d={d} onClose={() => setD(null)} onDone={(p) => { setD(null); setPaid(p); }} />}
      {paid && <Paid p={paid} onClose={() => setPaid(null)} />}
    </Page>
  );
}
export function Customers() {
  const go = useNavigate();
  return <Page title="Clientes" back="/mas"><CustomerPicker onPick={(c) => go(`/clientes/${c.id}`)} /></Page>;
}

const FREQ: Record<string, string> = { weekly: 'cada semana', biweekly: 'cada quincena', monthly: 'cada mes', once: 'una sola vez' };
export function CustomerPage() {
  const id = Number(useParams().id);
  const q = useGet(`/customers/${id}`);
  const { can } = useMe();
  const business = useLists()?.settings.business_name;
  const [sheet, setSheet] = useState<'collect' | 'edit' | 'old' | 'deal' | null>(null), [paid, setPaid] = useState<any>(null), [debt, setDebt] = useState<any>(null), [move, setMove] = useState<any>(null);
  const close = () => setSheet(null);
  return (
    <Page title={q.data?.customer.name ?? 'Cliente'} back action={can('customers.manage') && <button type="button" aria-label="Corregir datos" onClick={() => setSheet('edit')} className="grid size-12 place-items-center rounded-full border border-linea bg-white"><Pencil size={20} /></button>}>
      <Load q={q}>{({ customer: c, debts, movements, agreement }) => {
        const owes = cents(c.balance) > 0, wa = waPhone(c.phone), open = debts.filter((d: any) => d.status === 'open');
        const statement = `*${business}*\nHola ${c.name}, este es tu estado de cuenta al ${fullDate(today())}:\n\n${open.map((d: any) => `${day(d.created_at)}: ${d.items}  ${usd(d.balance)}`).join('\n')}\n\n*Total: ${usd(c.balance)}*`;
        return (
          <>
            <div className={`rounded-3xl p-5 ${owes ? 'bg-papaya-2' : 'bg-hoja-3'}`}><span className="block">{owes ? 'Debe' : 'No debe nada'}</span><span className="cifra font-display text-4xl font-bold">{usd(c.balance)}</span></div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {can('receivables.collect') && <Button icon={HandCoins} disabled={!owes} onClick={() => setSheet('collect')}>Cobrar</Button>}
              {can('sales.create') && <Link to={`/fiado?cliente=${id}`} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-papaya px-3 text-center text-lg leading-tight font-bold text-white"><NotebookPen size={24} className="shrink-0" />Anotar fiado</Link>}
              {owes && wa && <a href={`https://wa.me/${wa}?text=${encodeURIComponent(statement)}`} target="_blank" rel="noreferrer" className="col-span-2 flex min-h-14 items-center justify-center gap-2.5 rounded-2xl border-2 border-linea bg-white px-4 text-lg font-bold"><MessageCircle size={24} />Enviar cuenta por WhatsApp</a>}
            </div>
            <Card className="mt-4">
              {c.phone && <Line label="Teléfono" value={<a href={`tel:${c.phone}`} className="underline">{c.phone}</a>} />}
              {c.address && <Line label="Dirección" value={c.address} />}
              <Line label="Total de sus compras" value={usd(c.total_bought)} />
              <Line label="Total que se le ha fiado" value={usd(c.total_charged)} />
              <Line label="Total que ha abonado" value={usd(c.total_paid)} />
              {c.notes && <p className="mt-1 border-t border-linea pt-2 text-tinta-2">{c.notes}</p>}
            </Card>
            {agreement && <div className="mt-4"><Notice tone={agreement.overdue && owes ? 'tomate' : 'maiz'}><b>Acuerdo de pago:</b> {usd(agreement.installment)} {FREQ[agreement.frequency]}. Próximo pago: {day(agreement.next_date).toLowerCase()}. {agreement.notes}</Notice></div>}
            {open.length > 0 && (
              <Section title="Lo que debe"><List>{open.map((d: any) => (
                <Row key={d.id} title={d.items} right={usd(d.balance)} sub={d.balance !== d.original_amount ? `de ${usd(d.original_amount)}` : undefined} onClick={can('receivables.manage') ? () => setDebt(d) : undefined}
                  text={<>{day(d.created_at)}{d.due_date && (d.overdue ? <> <Tag tone="tomate">Vencía {day(d.due_date).toLowerCase()}</Tag></> : ` · paga ${day(d.due_date).toLowerCase()}`)}{d.notes && <><br />{d.notes}</>}</>} />
              ))}</List></Section>
            )}
            {can('receivables.manage') && <div className="mt-4 grid grid-cols-2 gap-3"><Button tone="suave" className="text-base" onClick={() => setSheet('old')}>Deuda del cuaderno</Button><Button tone="suave" className="text-base" onClick={() => setSheet('deal')}>Acuerdo de pago</Button></div>}
            <Section title="Historial de su cuenta">
              {movements.length ? <List>{movements.map((m: any) => {
                const pay = m.kind === 'receivable_payment', sale = m.kind === 'sale', dead = m.status === 'voided';
                const state = dead ? ' · Anulado' : sale && !cents(m.charge) ? ' · Pagado' : '';
                return <Row key={m.kind + m.id} muted={dead} title={pay ? `Abonó (${m.method})` : m.text} text={when(m.created_at) + state} right={<span className={pay ? 'text-hoja-2' : ''}>{pay && '−'}{usd(m.total)}</span>} sub={dead ? undefined : `debe ${usd(m.balance)}`} to={sale ? `/ventas/${m.id}` : undefined} onClick={sale ? undefined : () => setMove(m)} />;
              })}</List> : <Empty>Todavía no tiene compras.</Empty>}
            </Section>
            {sheet === 'collect' && <CollectSheet d={{ customerId: id, name: c.name, balance: c.balance }} onClose={close} onDone={(p) => { close(); setPaid(p); }} />}
            {sheet === 'edit' && <EditCustomer c={c} onClose={close} />}
            {sheet === 'old' && <OldDebt id={id} name={c.name} onClose={close} />}
            {sheet === 'deal' && <Agreement id={id} current={agreement} onClose={close} />}
          </>
        );
      }}</Load>
      {debt && <DebtSheet d={debt} onClose={() => setDebt(null)} />}
      {move && <MoveSheet m={move} onClose={() => setMove(null)} />}
      {paid && <Paid p={paid} onClose={() => setPaid(null)} />}
    </Page>
  );
}
function MoveSheet({ m, onClose }: { m: any; onClose: () => void }) {
  const pay = m.kind === 'receivable_payment';
  const q = useGet(pay ? `/receivable-payments/${m.id}` : null);
  return (
    <Sheet title={pay ? 'Abono' : 'Deuda anterior'} onClose={onClose}>
      {pay ? <Load q={q}>{(p) => <TicketView t={paymentTicket(p)} />}</Load> : <Card><p>{m.text}</p><Line strong label="Valor" value={usd(m.total)} /></Card>}
      {m.status !== 'voided' && <VoidButton entity={m.kind} id={m.id} what={pay ? 'este abono' : 'esta deuda'} onDone={onClose} />}
    </Sheet>
  );
}
function DebtSheet({ d, onClose }: { d: any; onClose: () => void }) {
  const { send, busy } = useSend();
  const [due, setDue] = useState(d.due_date ?? ''), [notes, setNotes] = useState(d.notes);
  const save = async () => { if (await send(`/receivables/${d.id}`, { dueDate: due || null, notes }, { method: 'PUT', done: 'Guardado' })) onClose(); };
  return (
    <Sheet title={`Deuda de ${usd(d.original_amount)}`} onClose={onClose}>
      <p className="mb-4 text-tinta-2">{d.items}</p>
      <Field label="¿Cuándo debe pagar?"><DateInput value={due} onChange={setDue} /></Field>
      <Field label="Nota"><Area value={notes} onChange={setNotes} /></Field>
      <Button busy={busy} onClick={save}>Guardar</Button>
    </Sheet>
  );
}
function EditCustomer({ c, onClose }: { c: Customer & { notes: string }; onClose: () => void }) {
  const { send, busy } = useSend();
  const [v, set] = useState({ name: c.name, phone: c.phone, address: c.address, notes: c.notes, active: c.active });
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (await send(`/customers/${c.id}`, v, { method: 'PUT', done: 'Guardado' })) onClose(); };
  return (
    <Sheet title="Datos del cliente" onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Nombre"><Text value={v.name} onChange={(name) => set({ ...v, name })} /></Field>
        <Field label="Teléfono"><Text inputMode="tel" value={v.phone} onChange={(phone) => set({ ...v, phone })} /></Field>
        <Field label="Dirección (opcional)"><Text value={v.address} onChange={(address) => set({ ...v, address })} /></Field>
        <Field label="Notas (opcional)"><Area value={v.notes} onChange={(notes) => set({ ...v, notes })} /></Field>
        <Button type="submit" busy={busy} disabled={!v.name.trim()}>Guardar</Button>
      </form>
    </Sheet>
  );
}
function OldDebt({ id, name, onClose }: { id: number; name: string; onClose: () => void }) {
  const { send, busy } = useSend();
  const [amount, setAmount] = useState(''), [notes, setNotes] = useState('');
  const save = async () => { if (await send('/receivables/old-debt', { customerId: id, amount, notes }, { done: 'Deuda anotada' })) onClose(); };
  return (
    <Sheet title="Deuda del cuaderno" onClose={onClose}>
      <p className="mb-4 text-tinta-2">Lo que {name} ya debía antes de usar este sistema. No cuenta como venta de hoy.</p>
      <Field label="¿Cuánto debía?"><Money big value={amount} onChange={setAmount} /></Field>
      <Field label="Nota (opcional)"><Area value={notes} onChange={setNotes} /></Field>
      <Button busy={busy} disabled={!cents(amount)} onClick={save}>Anotar deuda</Button>
    </Sheet>
  );
}
function Agreement({ id, current, onClose }: { id: number; current: any; onClose: () => void }) {
  const { send, busy } = useSend();
  const [amount, setAmount] = useState(current?.installment ?? ''), [freq, setFreq] = useState<string>(current?.frequency ?? 'weekly'), [date, setDate] = useState(current?.next_date ?? ''), [notes, setNotes] = useState(current?.notes ?? '');
  const save = async (body: Record<string, unknown> | null, done: string) => { if (await send(`/customers/${id}/agreement`, body, { done })) onClose(); };
  return (
    <Sheet title="Acuerdo de pago" onClose={onClose}>
      <Field label="¿Cuánto va a pagar?"><Money value={amount} onChange={setAmount} /></Field>
      <div className="mb-4"><Choice value={freq} onChange={setFreq} options={[{ value: 'weekly', label: 'Cada semana' }, { value: 'biweekly', label: 'Cada quincena' }, { value: 'monthly', label: 'Cada mes' }, { value: 'once', label: 'Una sola vez' }]} /></div>
      <Field label="Próximo pago"><DateInput value={date} onChange={setDate} /></Field>
      <Field label="Nota (opcional)"><Area value={notes} onChange={setNotes} /></Field>
      <Button busy={busy} disabled={!cents(amount) || !date} onClick={() => save({ installment: amount, frequency: freq, nextDate: date, notes }, 'Acuerdo guardado')}>Guardar acuerdo</Button>
      {current && <Button tone="suave" className="mt-3" onClick={() => save(null, 'Acuerdo terminado')}>Terminar acuerdo</Button>}
    </Sheet>
  );
}
