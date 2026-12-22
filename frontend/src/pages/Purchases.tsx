import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Pencil, Plus, Truck } from 'lucide-react';
import { useGet, useSend } from '../api';
import { cents, day, fromCents, plain, today, unitName, usd, when } from '../format';
import { IngredientLines, type IngLine } from '../pickers';
import { Button, Card, Choice, cx, DateInput, Empty, Field, Line, List, Load, MethodPicker, Money, Notice, Page, RangePicker, Row, SearchBox, Section, Sheet, Tag, Text, useRange, useUi } from '../ui';
import { VoidButton } from '../void';

type SupplierLite = { id: number; name: string };
export function BuyPage() {
  const go = useNavigate(), ui = useUi();
  const { send, busy } = useSend();
  const [step, setStep] = useState(0), [lines, setLines] = useState<IngLine[]>([]), [supplier, setSupplier] = useState<SupplierLite | null>(null), [picking, setPicking] = useState(false);
  const [how, setHow] = useState<'all' | 'part' | 'none' | null>(null), [paid, setPaid] = useState(''), [method, setMethod] = useState<number | null>(null), [due, setDue] = useState('');
  const total = lines.reduce((a, l) => a + cents(l.total), 0);
  const pay = how === 'all' ? total : how === 'part' ? cents(paid) : 0;
  const ok = how && (how === 'none' || method) && (how === 'all' || supplier) && (how !== 'part' || (pay > 0 && pay < total));
  const leave = async () => { if (!lines.length || (await ui.ask({ title: '¿Salir sin guardar?', text: 'Se borra lo que anotaste.', yes: 'Salir', no: 'Seguir aquí' }))) go('/'); };
  const save = async () => {
    const r = await send('/purchases', {
      supplierId: supplier?.id ?? null, items: lines.map((l) => ({ ingredientId: l.id, qty: l.qty, unitId: l.unitId, total: l.total })),
      payments: pay ? [{ methodId: method, amount: fromCents(pay) }] : [], dueDate: how === 'all' ? null : due || null,
    }, { done: 'Compra guardada. El inventario ya subió.' });
    if (r) go('/compras', { replace: true });
  };
  if (step === 0) return (
    <Page title="¿Qué compraste?" back={leave} footer={<Button disabled={!total} onClick={() => setStep(1)} className="justify-between! text-xl"><span className="cifra">{usd(fromCents(total))}</span><span>Continuar</span></Button>}>
      <IngredientLines lines={lines} onChange={setLines} withCost addLabel={lines.length ? 'Agregar otro' : 'Agregar lo que compraste'} />
      {!lines.length && <p className="mt-4 text-tinta-2">Agrega cada ingrediente con su cantidad y lo que costó. El gas, el transporte y otros van en <Link to="/gasto" className="font-semibold text-hoja underline">Registrar gasto</Link>.</p>}
    </Page>
  );
  return (
    <Page title="¿Cómo pagaste?" back={() => setStep(0)} footer={<Button busy={busy} disabled={!ok} onClick={save}>Guardar compra</Button>}>
      <Card className="mb-5"><Line strong label="Total de la compra" value={usd(fromCents(total))} /></Card>
      <button type="button" onClick={() => setPicking(true)} className="mb-5 flex min-h-16 w-full items-center gap-3 rounded-2xl border-2 border-linea bg-white px-4 text-left"><Truck className="text-hoja" /><span className="flex-1"><b className="block">{supplier?.name ?? 'Elegir proveedor'}</b>{!supplier && <span className="text-tinta-2">Opcional si pagaste todo</span>}</span><Pencil size={20} /></button>
      <Choice cols={3} value={how} onChange={setHow} options={[{ value: 'all', label: 'Pagué todo' }, { value: 'part', label: 'Pagué una parte' }, { value: 'none', label: 'Quedé debiendo' }]} />
      <div className="mt-5">
        {how === 'part' && <Field label="¿Cuánto pagaste?"><Money big value={paid} onChange={setPaid} /></Field>}
        {(how === 'all' || how === 'part') && <MethodPicker value={method} onChange={setMethod} />}
        {how && how !== 'all' && (
          <div className="mt-4">
            {supplier ? <Notice>Le quedas debiendo <b>{usd(fromCents(Math.max(0, total - pay)))}</b> a {supplier.name}.</Notice> : <Notice tone="tomate">Elige el proveedor para saber a quién le debes.</Notice>}
            <div className="mt-4"><Field label="¿Cuándo hay que pagarle? (opcional)"><DateInput value={due} min={today()} onChange={setDue} /></Field></div>
          </div>
        )}
      </div>
      {picking && <Sheet title="Proveedor" onClose={() => setPicking(false)}><SupplierPicker onPick={(s) => { setSupplier(s); setPicking(false); }} /></Sheet>}
    </Page>
  );
}
function SupplierPicker({ onPick, all: showAll }: { onPick: (s: SupplierLite) => void; all?: boolean }) {
  const q = useGet<any[]>('/suppliers');
  const [text, setText] = useState(''), [creating, setCreating] = useState(false);
  return (
    <>
      <SearchBox value={text} onChange={setText} placeholder="Buscar proveedor" />
      <Button tone="maiz" icon={Plus} className="mb-4" onClick={() => setCreating(true)}>{text ? `Crear “${text}”` : 'Proveedor nuevo'}</Button>
      <Load q={q}>{(all) => {
        const rows = all.filter((s) => (showAll || s.active) && plain(`${s.name} ${s.supplies}`).includes(plain(text.trim())));
        if (!rows.length) return <Empty>{text ? 'No hay ninguno con ese nombre.' : 'Todavía no hay proveedores.'}</Empty>;
        return <List>{rows.map((s) => <Row key={s.id} icon={Truck} muted={!s.active} title={s.name} text={s.supplies || (s.last_purchase && `Última compra: ${day(s.last_purchase).toLowerCase()}`)} right={cents(s.debt) ? usd(s.debt) : undefined} sub={cents(s.debt) ? 'le debemos' : undefined} onClick={() => onPick(s)} />)}</List>;
      }}</Load>
      {creating && <SupplierForm name={text} onClose={() => setCreating(false)} onSaved={(s) => { setCreating(false); onPick(s); }} />}
    </>
  );
}
function SupplierForm({ s, name = '', onClose, onSaved }: { s?: any; name?: string; onClose: () => void; onSaved: (s: SupplierLite) => void }) {
  const { send, busy } = useSend();
  const [v, set] = useState({ name: s?.name ?? name, phone: s?.phone ?? '', address: s?.address ?? '', supplies: s?.supplies ?? '', active: s?.active ?? true });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await send(s ? `/suppliers/${s.id}` : '/suppliers', v, { method: s ? 'PUT' : 'POST', done: 'Guardado' });
    if (r) onSaved({ id: s?.id ?? r.id, name: v.name });
  };
  return (
    <Sheet title={s ? 'Datos del proveedor' : 'Proveedor nuevo'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Nombre"><Text value={v.name} onChange={(x) => set({ ...v, name: x })} /></Field>
        <Field label="Teléfono (opcional)"><Text inputMode="tel" value={v.phone} onChange={(x) => set({ ...v, phone: x })} /></Field>
        <Field label="¿Qué te vende? (opcional)"><Text value={v.supplies} onChange={(x) => set({ ...v, supplies: x })} placeholder="Pollo, huevos…" /></Field>
        <Field label="Dirección (opcional)"><Text value={v.address} onChange={(x) => set({ ...v, address: x })} /></Field>
        {s && <div className="mb-4"><Choice value={v.active ? 1 : 0} onChange={(x) => set({ ...v, active: !!x })} options={[{ value: 1, label: 'Le compramos' }, { value: 0, label: 'Ya no le compramos' }]} /></div>}
        <Button type="submit" busy={busy} disabled={!v.name.trim()}>Guardar</Button>
      </form>
    </Sheet>
  );
}
export function Suppliers() {
  const go = useNavigate();
  return <Page title="Proveedores" back="/mas"><SupplierPicker all onPick={(s) => go(`/proveedores/${s.id}`)} /></Page>;
}

const PurchaseRow = ({ p, onClick, who }: { p: any; onClick: () => void; who?: boolean }) => (
  <Row muted={p.status === 'voided'} title={p.items} text={`${who && p.supplier ? `${p.supplier} · ` : ''}${when(p.created_at)}`} right={usd(p.total)} onClick={onClick}
    sub={p.status === 'voided' ? <Tag tone="tomate">Anulada</Tag> : cents(p.balance) ? <Tag tone="papaya">Debemos {usd(p.balance)}</Tag> : <Tag tone="hoja">Pagada</Tag>} />
);
function PurchaseSheet({ p, onClose }: { p: any; onClose: () => void }) {
  const { send, busy } = useSend();
  const [amount, setAmount] = useState(p.balance), [method, setMethod] = useState<number | null>(null);
  const a = cents(amount), left = cents(p.balance), live = p.status !== 'voided';
  const pay = async () => { if (await send(`/purchases/${p.id}/pay`, { amount, methodId: method }, { done: 'Pago guardado' })) onClose(); };
  return (
    <Sheet title={`Compra #${p.id}`} onClose={onClose}>
      <p className="mb-3">{p.items}</p>
      <Card className="mb-4"><Line strong label="Total" value={usd(p.total)} />{left > 0 && live && <Line label="Falta pagar" value={usd(p.balance)} minus />}{p.due_date && <Line label="Pagar hasta" value={day(p.due_date)} />}</Card>
      {live && left > 0 && (
        <>
          <Field label="¿Cuánto le pagas ahora?"><Money big value={amount} onChange={setAmount} /></Field>
          <MethodPicker value={method} onChange={setMethod} />
          <Button className="mt-4" busy={busy} disabled={!a || a > left || !method} onClick={pay}>Pagar {usd(fromCents(a))}</Button>
        </>
      )}
      {live && <VoidButton entity="purchase" id={p.id} what="esta compra" label="Anular compra" onDone={onClose} />}
    </Sheet>
  );
}
export function Purchases() {
  const [range, setRange] = useRange('mes');
  const q = useGet<any[]>(`/purchases?from=${range.from}&to=${range.to}`);
  const [open, setOpen] = useState<any>(null);
  return (
    <Page title="Compras" back="/mas">
      <Link to="/comprar" className="mb-4 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-hoja text-lg font-bold text-white"><Plus />Registrar compra</Link>
      <RangePicker value={range} onChange={setRange} />
      <Load q={q}>{(rows) => rows.length ? (
        <><Card className="mb-4"><Line strong label="Comprado" value={usd(fromCents(rows.filter((r) => r.status !== 'voided').reduce((a, r) => a + cents(r.total), 0)))} /></Card><List>{rows.map((p) => <PurchaseRow key={p.id} p={p} who onClick={() => setOpen(p)} />)}</List></>
      ) : <Empty>No hay compras en estas fechas.</Empty>}</Load>
      {open && <PurchaseSheet p={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}
export function SupplierPage() {
  const q = useGet(`/suppliers/${useParams().id}`);
  const [open, setOpen] = useState<any>(null), [edit, setEdit] = useState(false);
  return (
    <Page title={q.data?.supplier.name ?? 'Proveedor'} back="/proveedores" action={<button type="button" aria-label="Corregir datos" onClick={() => setEdit(true)} className="grid size-12 place-items-center rounded-full border border-linea bg-white"><Pencil size={20} /></button>}>
      <Load q={q}>{({ supplier: s, purchases, prices }) => {
        const debt = purchases.filter((p: any) => p.status !== 'voided').reduce((a: number, p: any) => a + cents(p.balance), 0);
        return (
          <>
            <div className={cx('rounded-3xl p-5', debt ? 'bg-papaya-2' : 'bg-hoja-3')}><span className="block">{debt ? 'Le debemos' : 'No le debemos nada'}</span><span className="cifra font-display text-4xl font-bold">{usd(fromCents(debt))}</span></div>
            {(s.phone || s.address || s.supplies) && <Card className="mt-4">{s.phone && <Line label="Teléfono" value={<a className="underline" href={`tel:${s.phone}`}>{s.phone}</a>} />}{s.supplies && <Line label="Nos vende" value={s.supplies} />}{s.address && <Line label="Dirección" value={s.address} />}</Card>}
            <Section title="Compras">{purchases.length ? <><p className="-mt-1 mb-2 text-tinta-2">Toca una compra para pagarla.</p><List>{purchases.map((p: any) => <PurchaseRow key={p.id} p={p} onClick={() => setOpen(p)} />)}</List></> : <Empty>Todavía no hay compras.</Empty>}</Section>
            {prices.length > 0 && (
              <Section title="Precios que nos ha dado"><List>{prices.map((h: any, i: number) => {
                const up = h.before !== null && Number(h.price) > Number(h.before), down = h.before !== null && Number(h.price) < Number(h.before);
                return <Row key={i} title={h.name} text={`${day(h.created_at)} · por ${unitName(h.unit)}`} right={<span className="inline-flex items-center gap-1">{up && <ArrowUp size={18} className="text-tomate" aria-label="subió" />}{down && <ArrowDown size={18} className="text-hoja-2" aria-label="bajó" />}{usd(h.price)}</span>} sub={up || down ? `antes ${usd(h.before)}` : undefined} />;
              })}</List></Section>
            )}
            {edit && <SupplierForm s={s} onClose={() => setEdit(false)} onSaved={() => setEdit(false)} />}
          </>
        );
      }}</Load>
      {open && <PurchaseSheet p={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}
