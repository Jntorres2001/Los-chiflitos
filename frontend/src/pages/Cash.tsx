import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDownToLine, ArrowLeftRight, Bus, Flame, Hammer, Lightbulb, Package2, Receipt, Scale, Sprout, UserMinus, Utensils, type LucideIcon } from 'lucide-react';
import { useGet, useLists, useMe, useSend } from '../api';
import { cents, fromCents, time, usd, when } from '../format';
import { TicketView, type Ticket } from '../receipt';
import { Area, Button, Card, Choice, Empty, Field, Line, List, Load, methodIcon, MethodPicker, Money, Notice, Page, RangePicker, Row, Section, Select, Sheet, Tag, Text, useRange } from '../ui';
import { VoidButton } from '../void';

const CATS: Record<string, string> = {
  sale: 'Venta', receivable_payment: 'Cobro de fiado', order_advance: 'Anticipo', purchase: 'Compra', supplier_payment: 'Pago a proveedor', expense: 'Gasto', withdrawal: 'Retiro personal', other_income: 'Otro ingreso',
  capital: 'Dinero de los dueños', refund: 'Devolución', void_return: 'Anulación', adjustment: 'Ajuste', transfer: 'Paso de dinero', opening_difference: 'Al abrir la caja', closing_difference: 'Al cerrar la caja',
};
const signed = (v: string) => (cents(v) > 0 ? `+${usd(v)}` : usd(v));
/** Los renglones de la caja. Los que están en cero solo salen si son de todos los días. */
const sessionRows = (s: any) => ([
  ['Ventas en efectivo', s.sales, true], ['Cobros de fiados', s.collections, true], ['Anticipos de pedidos', s.advances], ['Otros ingresos', s.incomes], ['Compras', s.purchases, true], ['Gastos', s.expenses, true],
  ['Retiros personales', s.withdrawals, true], ['Devoluciones', s.refunds], ['Anulaciones', s.returns], ['Ajustes', s.adjustments], ['Pasado entre cuentas', s.transfers],
] as [string, string, boolean?][]).filter(([, v, always]) => always || cents(v));
const SummaryLines = ({ s }: { s: any }) => <><Line label="Dinero inicial" value={usd(s.opening)} />{sessionRows(s).map(([l, v]) => <Line key={l} label={l} value={signed(v)} minus={cents(v) < 0} />)}</>;

type SheetName = 'close' | 'withdraw' | 'income' | 'transfer' | 'adjust';
const ACTIONS: [SheetName, LucideIcon, string][] = [['withdraw', UserMinus, 'Retiro personal'], ['income', ArrowDownToLine, 'Entró dinero'], ['transfer', ArrowLeftRight, 'Pasar a otra cuenta'], ['adjust', Scale, 'Corregir saldo']];
export function CashPage() {
  const q = useGet('/cash');
  const { can } = useMe();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const close = () => setSheet(null);
  return (
    <Page title="Caja">
      <Load q={q}>{(d) => {
        const s = d.session;
        return (
          <>
            {s ? (
              <Card className="border-2 border-hoja">
                <span className="text-tinta-2">Debe haber en la caja</span>
                <div className="cifra font-display text-5xl font-bold">{usd(s.expected)}</div>
                <p className="mt-1 text-tinta-2">Abierta por {s.opened_by}, {when(s.opened_at).toLowerCase()}</p>
                <div className="mt-3 border-t border-linea pt-2"><SummaryLines s={s} /></div>
                {can('cash.operate') && <Button className="mt-3" onClick={() => setSheet('close')}>Cerrar la caja</Button>}
              </Card>
            ) : can('cash.operate') ? <OpenCash last={d.last} /> : <Notice>La caja está cerrada.</Notice>}
            {can('reports.view') && <Section title="Dónde está el dinero"><List>{d.balances.map((b: any) => <Row key={b.id} icon={methodIcon(b)} title={b.name} text={b.kind === 'cash' ? 'Dinero en la caja' : 'No está en la caja física'} right={usd(b.balance)} />)}</List></Section>}
            {can('cash.manage') && (
              <Section title="Mover dinero"><div className="grid grid-cols-2 gap-3">{ACTIONS.map(([k, Icon, label]) => <button key={k} type="button" onClick={() => setSheet(k)} className="flex min-h-24 flex-col justify-between rounded-3xl border border-linea bg-white p-4 text-left leading-tight font-bold"><Icon className="text-hoja" size={28} />{label}</button>)}</div></Section>
            )}
            {s && (
              <Section title="Movimientos de esta caja">{d.movements.length ? <List>{d.movements.map((m: any) => (
                <Row key={m.id} title={m.description || CATS[m.category]} text={`${CATS[m.category]} · ${m.method} · ${time(m.created_at)}`} right={<span className={cents(m.amount) < 0 ? 'text-tomate' : 'text-hoja-2'}>{signed(m.amount)}</span>} sub={m.user_name} />
              ))}</List> : <Empty>Todavía no hay movimientos.</Empty>}</Section>
            )}
            <Link to="/caja/cierres" className="mt-5 block py-3 text-center font-semibold text-hoja underline">Ver cierres anteriores</Link>
            {sheet === 'close' && s && <CloseCash s={s} onClose={close} />}
            {(sheet === 'withdraw' || sheet === 'income') && <MoneySheet income={sheet === 'income'} onClose={close} />}
            {sheet === 'transfer' && <TransferSheet balances={d.balances} onClose={close} />}
            {sheet === 'adjust' && <AdjustSheet balances={d.balances} onClose={close} />}
          </>
        );
      }}</Load>
    </Page>
  );
}
function OpenCash({ last }: { last: any }) {
  const { send, busy } = useSend();
  const [amount, setAmount] = useState('');
  const value = fromCents(cents(amount));
  return (
    <Card className="border-2 border-papaya">
      <h2 className="mb-1 text-2xl">Abrir la caja</h2>
      <p className="mb-4 text-tinta-2">Cuenta los billetes y monedas que hay ahora.</p>
      <Field label="¿Cuánto dinero hay?" hint={last && `Al último cierre quedaron ${usd(last.counted)}.`}><Money big value={amount} onChange={setAmount} /></Field>
      <Button busy={busy} disabled={amount === ''} onClick={() => send('/cash/open', { amount: value }, { done: 'Caja abierta' })}>Abrir con {usd(value)}</Button>
    </Card>
  );
}
function CloseCash({ s, onClose }: { s: any; onClose: () => void }) {
  const go = useNavigate();
  const { send, busy } = useSend();
  const [counted, setCounted] = useState(''), [notes, setNotes] = useState('');
  const diff = cents(counted) - cents(s.expected);
  const save = async () => {
    const r = await send('/cash/close', { counted: fromCents(cents(counted)), notes }, { done: 'Caja cerrada' });
    if (r) go(`/caja/cierres/${r.id}`);
  };
  return (
    <Sheet title="Cerrar la caja" onClose={onClose}>
      <Card className="mb-4"><SummaryLines s={s} /><div className="mt-1 border-t border-linea pt-1"><Line strong label="Debe haber" value={usd(s.expected)} /></div></Card>
      <Field label="Cuenta el dinero. ¿Cuánto hay?"><Money big value={counted} onChange={setCounted} /></Field>
      {counted !== '' && (
        <div className="mb-4"><Notice tone={diff === 0 ? 'hoja' : diff < 0 ? 'tomate' : 'maiz'}><b className="text-lg">{diff === 0 ? '¡Todo cuadra!' : diff < 0 ? `Faltan ${usd(fromCents(-diff))}` : `Sobran ${usd(fromCents(diff))}`}</b>{diff !== 0 && <span className="block">Vuelve a contar. Si sigue igual, escribe qué pudo pasar.</span>}</Notice></div>
      )}
      <Field label="Observaciones (opcional)"><Area value={notes} onChange={setNotes} /></Field>
      <Button busy={busy} disabled={counted === ''} onClick={save}>Cerrar la caja</Button>
    </Sheet>
  );
}
function MoneySheet({ income, onClose }: { income: boolean; onClose: () => void }) {
  const { send, busy } = useSend();
  const [kind, setKind] = useState<string | null>(null), [amount, setAmount] = useState(''), [method, setMethod] = useState<number | null>(null), [text, setText] = useState('');
  const save = async () => { if (await send(income ? '/incomes' : '/withdrawals', { amount, methodId: method, description: text, ...(income ? { kind } : {}) }, { done: 'Guardado' })) onClose(); };
  return (
    <Sheet title={income ? 'Entró dinero' : 'Retiro personal'} onClose={onClose}>
      <p className="mb-4 text-tinta-2">{income ? 'Dinero que no viene de ventas ni de abonos.' : 'Dinero que sacas para ti o tu familia. No cuenta como gasto del negocio.'}</p>
      {income && <div className="mb-4"><Choice cols={1} value={kind} onChange={setKind} options={[{ value: 'capital', label: 'Lo pusimos nosotros', hint: 'Ahorros o dinero para empezar. No es ganancia.' }, { value: 'other_income', label: 'Otro ingreso', hint: 'Por ejemplo, vender algo usado. Sí es ganancia.' }]} /></div>}
      <Field label="¿Cuánto?"><Money big value={amount} onChange={setAmount} /></Field>
      <p className="mb-1.5 font-semibold">{income ? '¿A dónde entró?' : '¿De dónde lo sacas?'}</p>
      <MethodPicker value={method} onChange={setMethod} />
      <div className="mt-4"><Field label={income ? 'Detalle (opcional)' : '¿Para qué? (opcional)'}><Text value={text} onChange={setText} /></Field></div>
      <Button busy={busy} disabled={!cents(amount) || !method || (income && !kind)} onClick={save}>Guardar</Button>
    </Sheet>
  );
}
function TransferSheet({ balances, onClose }: { balances: any[]; onClose: () => void }) {
  const { send, busy } = useSend();
  const [from, setFrom] = useState(balances[0].id), [to, setTo] = useState(balances[1]?.id ?? 0), [amount, setAmount] = useState('');
  const options = balances.map((b) => <option key={b.id} value={b.id}>{b.name} ({usd(b.balance)})</option>);
  const save = async () => { if (await send('/transfers', { fromId: from, toId: to, amount }, { done: 'Guardado' })) onClose(); };
  return (
    <Sheet title="Pasar dinero" onClose={onClose}>
      <p className="mb-4 text-tinta-2">Por ejemplo, cuando depositas en el banco lo que hay en la caja.</p>
      <Field label="Sale de"><Select value={from} onChange={(v) => setFrom(Number(v))}>{options}</Select></Field>
      <Field label="Entra a"><Select value={to} onChange={(v) => setTo(Number(v))}>{options}</Select></Field>
      <Field label="¿Cuánto?"><Money big value={amount} onChange={setAmount} /></Field>
      <Button busy={busy} disabled={!cents(amount) || from === to || !to} onClick={save}>Pasar {usd(amount)}</Button>
    </Sheet>
  );
}
function AdjustSheet({ balances, onClose }: { balances: any[]; onClose: () => void }) {
  const { send, busy } = useSend();
  const [id, setId] = useState(balances[0].id), [real, setReal] = useState(''), [reason, setReason] = useState('');
  const b = balances.find((x) => x.id === id);
  const save = async () => { if (await send('/cash/adjust', { methodId: id, realBalance: fromCents(cents(real)), reason }, { done: 'Saldo corregido' })) onClose(); };
  return (
    <Sheet title="Corregir saldo" onClose={onClose}>
      <p className="mb-4 text-tinta-2">Úsalo solo si el sistema y el dinero real no coinciden y no sabes por qué. Lo que falte o sobre cuenta en la ganancia.</p>
      <Field label="¿Cuál?"><Select value={id} onChange={(v) => setId(Number(v))}>{balances.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
      <Field label="¿Cuánto hay de verdad?" hint={`El sistema tiene ${usd(b.balance)}.`}><Money big value={real} onChange={setReal} /></Field>
      <Field label="¿Por qué?"><Area value={reason} onChange={setReason} /></Field>
      <Button busy={busy} disabled={real === '' || reason.trim().length < 3} onClick={save}>Corregir</Button>
    </Sheet>
  );
}

const Diff = ({ v }: { v: string }) => { const c = cents(v); return c === 0 ? <Tag tone="hoja">Cuadró</Tag> : c < 0 ? <Tag tone="tomate">Faltó {usd(fromCents(-c))}</Tag> : <Tag tone="maiz">Sobró {usd(v)}</Tag>; };
export function CashSessions() {
  const q = useGet<any[]>('/cash/sessions');
  return <Page title="Cierres de caja" back="/caja"><Load q={q}>{(rows) => rows.length ? <List>{rows.map((s) => <Row key={s.id} to={`/caja/cierres/${s.id}`} title={when(s.closed_at)} text={`Cerró ${s.closed_by}`} right={usd(s.counted_cash)} sub={<Diff v={s.difference} />} />)}</List> : <Empty>Todavía no hay cierres.</Empty>}</Load></Page>;
}
const closingTicket = (s: any): Ticket => ({
  title: 'Cierre de caja', number: `#${s.id}`, date: s.closed_at,
  rows: [['Dinero inicial', usd(s.opening)], ...sessionRows(s).map(([l, v]) => [l, signed(v)] as [string, string])],
  totals: [
    ['DEBÍA HABER', usd(s.expected)], ['SE CONTÓ', usd(s.counted)], [cents(s.difference) < 0 ? 'FALTÓ' : cents(s.difference) > 0 ? 'SOBRÓ' : 'CUADRÓ', usd(Math.abs(Number(s.difference)))],
    ...s.digital_received.map((d: any) => [`Recibido por ${d.name.toLowerCase()}`, usd(d.amount)] as [string, string]), ['Fiado en el día', usd(s.credit_given)], ['Deudas cobradas', usd(s.debts_collected)],
  ],
  foot: `Abrió ${s.opened_by} (${when(s.opened_at)}). Cerró ${s.closed_by}.${s.notes ? ` Nota: ${s.notes}` : ''}`,
});
export function CashSession() {
  const id = Number(useParams().id);
  const q = useGet(`/cash/sessions/${id}`);
  const { send, busy } = useSend();
  const [fix, setFix] = useState(false), [counted, setCounted] = useState(''), [reason, setReason] = useState('');
  const save = async () => { if (await send(`/cash/sessions/${id}/correct`, { counted: fromCents(cents(counted)), reason }, { done: 'Cierre corregido' })) setFix(false); };
  return (
    <Page title="Cierre de caja" back="/caja/cierres">
      <Load q={q}>{(s) => !s.closed_at ? <Empty>Esta caja sigue abierta.</Empty> : (
        <>
          <TicketView t={closingTicket(s)} />
          {s.corrections.length > 0 && <Section title="Correcciones"><List>{s.corrections.map((c: any) => <Row key={c.id} title={`De ${usd(c.old_counted)} a ${usd(c.new_counted)}`} text={`${c.reason} · ${c.user_name}, ${when(c.created_at)}`} />)}</List></Section>}
          {s.correctable && <Button tone="plano" className="mt-4" onClick={() => { setCounted(''); setReason(''); setFix(true); }}>Corregir lo contado</Button>}
          {fix && (
            <Sheet title="Corregir el cierre" onClose={() => setFix(false)}>
              <p className="mb-4 text-tinta-2">La corrección queda registrada con tu nombre.</p>
              <Field label="¿Cuánto había de verdad?" hint={`Se había contado ${usd(s.counted)}.`}><Money big value={counted} onChange={setCounted} /></Field>
              <Field label="¿Qué pasó?"><Area value={reason} onChange={setReason} /></Field>
              <Button busy={busy} disabled={counted === '' || reason.trim().length < 3} onClick={save}>Guardar corrección</Button>
            </Sheet>
          )}
        </>
      )}</Load>
    </Page>
  );
}

const ICONS: Record<string, LucideIcon> = { Gas: Flame, Empaques: Package2, Electricidad: Lightbulb, Transporte: Bus, Mantenimiento: Hammer, 'Utensilios y equipos': Utensils, 'Inversión inicial': Sprout };
export function Expenses() {
  const { send, busy } = useSend();
  const { can } = useMe();
  const go = useNavigate();
  const cats = (useLists()?.expenseCategories ?? []).filter((c) => c.active);
  const [cat, setCat] = useState<number | null>(null), [amount, setAmount] = useState(''), [method, setMethod] = useState<number | null>(null), [text, setText] = useState(''), [open, setOpen] = useState<any>(null);
  const [range, setRange] = useRange();
  const q = useGet<any[]>(`/expenses?from=${range.from}&to=${range.to}`);
  const save = async () => {
    if (await send('/expenses', { categoryId: cat, amount, methodId: method, description: text }, { done: 'Gasto guardado' })) { setCat(null); setAmount(''); setMethod(null); setText(''); }
  };
  const options = (investment: boolean) => cats.filter((c) => (c.kind === 'investment') === investment).map((c) => ({ value: c.id, label: c.name, icon: ICONS[c.name] ?? Receipt }));
  return (
    <Page title="Registrar gasto" back={() => go('/')}>
      <p className="mb-3 text-lg font-semibold">¿En qué gastaste?</p>
      <Choice value={cat} onChange={setCat} options={options(false)} />
      <p className="mt-4 mb-2 text-tinta-2">Cosas que duran (inversión)</p>
      <Choice value={cat} onChange={setCat} options={options(true)} />
      {can('purchases.manage') && <p className="mt-3 text-tinta-2">¿Compraste ingredientes? Usa <Link to="/comprar" className="font-semibold text-hoja underline">Registrar compra</Link>.</p>}
      {cat !== null && (
        <Sheet title={cats.find((c) => c.id === cat)?.name ?? 'Gasto'} onClose={() => setCat(null)}>
          <Field label="¿Cuánto?"><Money big autoFocus value={amount} onChange={setAmount} /></Field>
          <p className="mb-1.5 font-semibold">¿Cómo pagaste?</p>
          <MethodPicker value={method} onChange={setMethod} />
          <div className="mt-4"><Field label="Detalle (opcional)"><Text value={text} onChange={setText} /></Field></div>
          <Button busy={busy} disabled={!cents(amount) || !method} onClick={save}>Guardar gasto</Button>
        </Sheet>
      )}
      <Section title="Gastos anotados">
        <RangePicker value={range} onChange={setRange} />
        <Load q={q}>{(rows) => rows.length ? <List>{rows.map((e) => (
          <Row key={e.id} icon={ICONS[e.category] ?? Receipt} muted={e.status === 'voided'} title={e.category} text={<>{e.description && <>{e.description}<br /></>}{when(e.created_at)} · {e.method}</>} right={usd(e.amount)} sub={e.status === 'voided' ? 'Anulado' : e.kind === 'investment' ? 'Inversión' : undefined} onClick={can('sales.void') && e.status !== 'voided' ? () => setOpen(e) : undefined} />
        ))}</List> : <Empty>No hay gastos en estas fechas.</Empty>}</Load>
      </Section>
      {open && <Sheet title={open.category} onClose={() => setOpen(null)}><Card><Line strong label="Valor" value={usd(open.amount)} /><Line label="Forma de pago" value={open.method} /><Line label="Registró" value={open.user_name} /></Card><VoidButton entity="expense" id={open.id} what="este gasto" onDone={() => setOpen(null)} /></Sheet>}
    </Page>
  );
}
