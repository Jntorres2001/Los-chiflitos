import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, Coins, Minus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useGet, useLists, useMe, useSend, type Product } from '../api';
import { addDays, cents, fromCents, longDay, plain, qty, today, usd } from '../format';
import { CustomerPicker, type CustomerLite } from '../pickers';
import { saleTicket, TicketView } from '../receipt';
import { Area, Button, Card, Choice, cx, DateInput, Empty, Field, Line, Load, methodIcon, Money, Page, SearchBox, Sheet, Text, useUi } from '../ui';

type Mode = 'venta' | 'fiado' | 'pedido';
type Cart = Record<number, number>;
const TITLES = { venta: 'Registrar venta', fiado: 'Anotar fiado', pedido: 'Pedido nuevo' };

/** Lo que se va armando se guarda en el teléfono por si hay que salir un momento (por ejemplo, a abrir la caja). */
function useDraft<T>(key: string, initial: T) {
  const k = `borrador-${key}`;
  const [v, set] = useState<T>(() => { try { return JSON.parse(sessionStorage.getItem(k) ?? '') as T; } catch { return initial; } });
  useEffect(() => { sessionStorage.setItem(k, JSON.stringify(v)); }, [k, v]);
  return [v, set] as const;
}
const EMPTY = { cart: {} as Cart, customer: null as CustomerLite | null };

export function SaleFlow({ mode }: { mode: Mode }) {
  const go = useNavigate(), ui = useUi();
  const [params, setParams] = useSearchParams();
  const products = useGet<Product[]>('/products');
  const [draft, setDraft] = useDraft(mode, EMPTY);
  const { cart, customer } = draft;
  const [step, setStep] = useState<'customer' | 'products' | 'pay' | 'done'>(mode === 'venta' || customer ? 'products' : 'customer');
  const [sale, setSale] = useState<any>(null);
  const wanted = params.get('cliente');
  const preset = useGet(wanted ? `/customers/${wanted}` : null).data?.customer;
  useEffect(() => {
    if (!preset) return;
    setDraft((d) => ({ ...d, customer: preset }));
    setStep('products');
    setParams({}, { replace: true });
  }, [preset, setDraft, setParams]);

  const lines = useMemo(() => (products.data ?? []).filter((p) => cart[p.id] > 0 && p.price !== null && p.active).map((p) => ({ p, n: cart[p.id], c: cents(p.price) * cart[p.id] })), [products.data, cart]);
  const total = lines.reduce((a, l) => a + l.c, 0);
  const setQty = (id: number, n: number) => setDraft((d) => ({ ...d, cart: { ...d.cart, [id]: n } }));
  const back = async () => {
    if (step === 'pay') { setStep('products'); return; }
    if (step === 'products' && mode !== 'venta') { setStep('customer'); return; }
    if (total && !(await ui.ask({ title: '¿Salir sin guardar?', text: 'Se borra lo que elegiste.', yes: 'Salir', no: 'Seguir aquí' }))) return;
    setDraft(EMPTY);
    go('/');
  };
  const finish = (r: any) => {
    setDraft(EMPTY);
    if (mode === 'pedido') go(`/pedidos/${r.id}`, { replace: true });
    else { setSale(r); setStep('done'); }
  };

  if (step === 'done') {
    const owes = Number(sale.debt) > 0;
    return (
      <Page title={owes ? '¡Anotado!' : '¡Venta guardada!'} footer={
        <div className="grid grid-cols-2 gap-3"><Button tone="suave" onClick={() => go('/')}>Ir al inicio</Button><Button onClick={() => { setSale(null); setStep(mode === 'venta' ? 'products' : 'customer'); }}>{mode === 'venta' ? 'Otra venta' : 'Otro fiado'}</Button></div>}>
        <div className="mb-5 flex items-center gap-4 rounded-3xl bg-hoja-3 p-4 text-hoja"><CheckCircle2 size={48} className="shrink-0" /><span className="text-xl leading-snug font-semibold">{owes ? `${sale.customer_name || sale.label || 'El cliente'} queda debiendo ${usd(sale.debt)}` : `Se cobró ${usd(sale.total)}`}</span></div>
        <TicketView t={saleTicket(sale)} />
      </Page>
    );
  }
  if (step === 'customer') return (
    <Page title={mode === 'fiado' ? '¿A quién le anoto?' : '¿Para quién es el pedido?'} back={back}>
      <CustomerPicker onPick={(c) => { setDraft((d) => ({ ...d, customer: c })); setStep('products'); }} />
    </Page>
  );
  if (step === 'products') return (
    <Page title={TITLES[mode]} back={back} footer={
      <Button disabled={!total} onClick={() => { setStep('pay'); window.scrollTo(0, 0); }} className="justify-between! text-xl"><span className="cifra">{usd(fromCents(total))}</span><span>Continuar</span></Button>}>
      {customer && mode !== 'venta' && (
        <button type="button" onClick={() => setStep('customer')} className="mb-4 flex w-full items-center gap-3 rounded-2xl bg-papaya-2 px-4 py-3 text-left">
          <span className="flex-1 leading-snug"><b className="block text-lg">{customer.name}</b>{cents(customer.balance) > 0 ? `Ya debe ${usd(customer.balance)}` : 'No debe nada'}</span><Pencil size={20} aria-label="Cambiar cliente" />
        </button>
      )}
      <ProductGrid q={products} cart={cart} setQty={setQty} />
    </Page>
  );
  const props = { lines, total, customer, onDone: finish, onEdit: () => setStep('products'), back };
  return mode === 'pedido' ? <OrderStep {...props} /> : <PayStep {...props} mode={mode} pickCustomer={(c) => setDraft((d) => ({ ...d, customer: c }))} />;
}

const HUES = ['bg-maiz-2', 'bg-papaya-2', 'bg-hoja-3', 'bg-mora-2'];
export const ProductPhoto = ({ p, className }: { p: Pick<Product, 'id' | 'name' | 'photo' | 'category_id'>; className?: string }) => p.photo
  ? <img src={`/api/products/${p.id}/photo?v=${p.photo}`} alt="" className={cx('object-cover', className)} loading="lazy" />
  : <span aria-hidden className={cx('grid place-items-center font-display text-3xl font-bold text-tinta/70 capitalize', HUES[p.category_id % HUES.length], className)}>{p.name.replace(/^(Empanada|Batido|Tostada) de /i, '').slice(0, 2)}</span>;

function ProductGrid({ q, cart, setQty }: { q: ReturnType<typeof useGet<Product[]>>; cart: Cart; setQty: (id: number, n: number) => void }) {
  const { can } = useMe();
  const [cat, setCat] = useState<number | null>(null), [text, setText] = useState('');
  return (
    <Load q={q}>{(all) => {
      const active = all.filter((p) => p.active), ready = active.filter((p) => p.price !== null);
      const cats = [...new Map(ready.map((p) => [p.category_id, p.category]))];
      const shown = ready.filter((p) => (cat === null || p.category_id === cat) && plain(p.name).includes(plain(text)));
      if (!ready.length) return <Empty action={can('products.manage') && <Link to="/productos" className="font-bold text-hoja underline">Poner precios</Link>}>Todavía no hay productos con precio.</Empty>;
      return (
        <>
          {ready.length > 12 && <SearchBox value={text} onChange={setText} placeholder="Buscar producto" />}
          {cats.length > 1 && ready.length > 6 && (
            <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4">
              {[[null, 'Todo'] as const, ...cats].map(([id, n]) => <button key={n} type="button" aria-pressed={cat === id} onClick={() => setCat(id)} className={cx('min-h-12 shrink-0 rounded-full border-2 px-4 font-semibold', cat === id ? 'border-hoja bg-hoja text-white' : 'border-linea bg-white')}>{n}</button>)}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{shown.map((p) => <ProductCard key={p.id} p={p} n={cart[p.id] ?? 0} set={(n) => setQty(p.id, n)} />)}</div>
          {!shown.length && <Empty>No hay productos así.</Empty>}
          {ready.length < active.length && can('products.manage') && <Link to="/productos" className="mt-4 block py-2 text-center text-tinta-2 underline">{active.length - ready.length === 1 ? 'Hay un producto sin precio' : `Hay ${active.length - ready.length} productos sin precio`}</Link>}
        </>
      );
    }}</Load>
  );
}
function ProductCard({ p, n, set }: { p: Product; n: number; set: (n: number) => void }) {
  const left = Number(p.stock_qty);
  return (
    <div className={cx('overflow-hidden rounded-3xl border-2 bg-white', n ? 'border-hoja' : 'border-linea')}>
      <button type="button" onClick={() => set(n + 1)} className="block w-full text-left active:bg-maiz-2" aria-label={`Agregar ${p.name}, ${usd(p.price)}`}>
        <ProductPhoto p={p} className="h-20 w-full" />
        <span className="block px-3 pt-2 pb-3">
          <span className="block min-h-11 leading-snug font-semibold">{p.name}</span>
          <span className="flex items-baseline justify-between gap-1"><b className="cifra text-xl">{usd(p.price)}</b>{p.stock_mode === 'batch' && <span className={cx('text-sm', left <= 0 ? 'font-semibold text-tomate' : 'text-tinta-2')}>{left > 0 ? `quedan ${qty(left)}` : 'no quedan'}</span>}</span>
        </span>
      </button>
      {n > 0 && (
        <div className="grid grid-cols-3 items-center bg-hoja text-white">
          <button type="button" aria-label={`Quitar ${p.name}`} onClick={() => set(n - 1)} className="grid h-13 place-items-center">{n === 1 ? <Trash2 size={22} /> : <Minus />}</button>
          <span className="cifra text-center text-2xl font-bold">{n}</span>
          <button type="button" aria-label={`Otro ${p.name}`} onClick={() => set(n + 1)} className="grid h-13 place-items-center"><Plus /></button>
        </div>
      )}
    </div>
  );
}

interface StepProps { lines: { p: Product; n: number; c: number }[]; total: number; customer: CustomerLite | null; onDone: (r: any) => void; onEdit: () => void; back: () => void }
const Summary = ({ lines, onEdit, children }: Pick<StepProps, 'lines' | 'onEdit'> & { children?: ReactNode }) => (
  <Card className="mb-5">
    <div className="flex items-start gap-2">
      <div className="flex-1">{lines.map(({ p, n, c }) => <Line key={p.id} label={`${n} × ${p.name}`} value={usd(fromCents(c))} />)}</div>
      <button type="button" onClick={onEdit} aria-label="Cambiar productos" className="-mt-1 -mr-2 grid size-12 place-items-center"><Pencil size={20} /></button>
    </div>
    <div className="mt-1 border-t border-linea pt-1">{children}</div>
  </Card>
);
const LINK = 'min-h-12 font-semibold text-hoja underline underline-offset-4';

function PayStep({ mode, lines, total, customer, pickCustomer, onDone, onEdit, back }: StepProps & { mode: 'venta' | 'fiado'; pickCustomer: (c: CustomerLite) => void }) {
  const { can } = useMe();
  const { send, busy } = useSend();
  const methods = (useLists()?.methods ?? []).filter((m) => m.active);
  const [discount, setDiscount] = useState(''), [askDiscount, setAskDiscount] = useState(false);
  const final = total - cents(discount);
  // Venta
  const [how, setHow] = useState<string | null>(null), [given, setGiven] = useState(''), [parts, setParts] = useState<Record<number, string>>({});
  const [label, setLabel] = useState(''), [askCustomer, setAskCustomer] = useState(false);
  const cash = methods.find((m) => m.kind === 'cash');
  const mixed = Object.entries(parts).filter(([, v]) => cents(v) > 0).map(([id, v]) => ({ methodId: Number(id), amount: fromCents(cents(v)) }));
  const mixedSum = mixed.reduce((a, p) => a + cents(p.amount), 0);
  const change = cents(given) - final;
  // Fiado
  const [now, setNow] = useState(''), [nowMethod, setNowMethod] = useState<number | null>(null), [due, setDue] = useState(''), [notes, setNotes] = useState(''), [extra, setExtra] = useState(false);
  const paidNow = cents(now), debt = Math.max(0, final - paidNow);

  const save = async () => {
    const base = { items: lines.map((l) => ({ productId: l.p.id, qty: l.n })), expectedTotal: fromCents(final), discount: cents(discount) ? discount : null, customerId: customer?.id ?? null };
    const body = mode === 'fiado' ? { ...base, kind: 'credit', payments: paidNow ? [{ methodId: nowMethod, amount: fromCents(paidNow) }] : [], dueDate: due || null, notes }
      : how === 'later' ? { ...base, customerId: null, kind: 'pending', payments: [], label }
      : { ...base, kind: 'normal', payments: how === 'mixed' ? mixed : [{ methodId: Number(how), amount: fromCents(final) }] };
    const r = await send('/sales', body);
    if (r) { window.scrollTo(0, 0); onDone(r); }
  };
  const ready = mode === 'fiado' ? !!customer && paidNow < final && (!paidNow || !!nowMethod)
    : how === null ? false : how === 'mixed' ? mixedSum === final : how === 'later' ? !!label.trim() : !given || change >= 0;
  const action = mode === 'fiado' ? `Anotar ${usd(fromCents(debt))}` : how === 'later' ? 'Guardar sin cobrar' : `Cobrar ${usd(fromCents(final))}`;
  const methodOptions = methods.map((m) => ({ value: m.id, label: m.name, icon: methodIcon(m) }));
  return (
    <Page title={mode === 'fiado' ? `Fiado a ${customer?.name}` : '¿Cómo paga?'} back={back} footer={<Button tone={mode === 'fiado' ? 'papaya' : 'hoja'} busy={busy} disabled={!ready} onClick={save} className="text-xl">{action}</Button>}>
      <Summary lines={lines} onEdit={onEdit}>
        {cents(discount) > 0 && <Line label="Descuento" value={`−${usd(discount)}`} minus />}
        <Line label="Total" value={usd(fromCents(final))} strong />
        {can('sales.discount') && <button type="button" onClick={() => setAskDiscount(true)} className={LINK}>{cents(discount) ? 'Cambiar descuento' : 'Hacer descuento'}</button>}
      </Summary>
      {mode === 'fiado' ? (
        <>
          <Field label="¿Paga algo ahora?" hint="Si no paga nada, déjalo vacío."><Money big value={now} onChange={setNow} /></Field>
          {paidNow >= final && <p className="mb-4 font-semibold text-tomate" role="alert">Si paga todo, usa “Registrar venta”.</p>}
          {paidNow > 0 && paidNow < final && <div className="mb-4"><p className="mb-1.5 font-semibold">¿Cómo te da esos {usd(now)}?</p><Choice value={nowMethod} onChange={setNowMethod} options={methodOptions} /></div>}
          <div className="rounded-3xl bg-papaya-2 p-4">
            <Line label="Queda debiendo" value={usd(fromCents(debt))} strong />
            {cents(customer?.balance) > 0 && <Line label="Con lo que ya debía, en total" value={usd(fromCents(cents(customer!.balance) + debt))} />}
          </div>
          {extra ? (
            <div className="mt-4"><Field label="¿Cuándo dijo que paga? (opcional)"><DateInput value={due} min={today()} onChange={setDue} /></Field><Field label="Nota (opcional)"><Area value={notes} onChange={setNotes} /></Field></div>
          ) : <button type="button" onClick={() => setExtra(true)} className={cx(LINK, 'mt-2')}>Agregar fecha de pago o nota</button>}
        </>
      ) : (
        <>
          <Choice value={how} onChange={(v) => { setHow(v); setGiven(''); }} options={[
            ...methods.map((m) => ({ value: String(m.id), label: m.name, icon: methodIcon(m) })),
            ...(methods.length > 1 ? [{ value: 'mixed', label: 'Una parte y otra parte', icon: Coins }] : []),
            { value: 'later', label: 'Paga más tarde', icon: Clock },
          ]} />
          <div className="mt-5">
            {how === String(cash?.id) && (
              <>
                <Field label="¿Con cuánto paga? (para el vuelto)" hint="Si paga justo, déjalo vacío."><Money value={given} onChange={setGiven} /></Field>
                <div className="mb-4 grid grid-cols-4 gap-2">{[1, 5, 10, 20].map((b) => <button key={b} type="button" onClick={() => setGiven(String(b))} disabled={b * 100 < final} className="cifra min-h-12 rounded-xl border-2 border-linea bg-white font-bold disabled:opacity-35">${b}</button>)}</div>
                {given && <div className={cx('rounded-3xl p-4', change < 0 ? 'bg-tomate-2' : 'bg-maiz-2')}><Line strong label={change < 0 ? 'Faltan' : 'Vuelto'} value={usd(fromCents(Math.abs(change)))} /></div>}
              </>
            )}
            {how === 'mixed' && (
              <>
                {methods.map((m) => <Field key={m.id} label={`En ${m.name.toLowerCase()}`}><Money value={parts[m.id] ?? ''} onChange={(v) => setParts({ ...parts, [m.id]: v })} /></Field>)}
                <div className={cx('rounded-3xl p-4', mixedSum === final ? 'bg-hoja-3' : 'bg-maiz-2')}><Line strong label={mixedSum === final ? 'Completo' : mixedSum > final ? 'Se pasa por' : 'Falta'} value={usd(fromCents(mixedSum === final ? final : Math.abs(final - mixedSum)))} /></div>
              </>
            )}
            {how === 'later' && <Field label="¿A nombre de quién?" hint="Para quien paga hoy mismo. Aparece en Cobrar. Si es para su cuenta, usa “Anotar fiado”."><Text value={label} onChange={setLabel} placeholder="Mesa 2, Don Luis…" /></Field>}
            {how && how !== 'later' && <button type="button" onClick={() => setAskCustomer(true)} className={cx(LINK, 'mt-2')}>{customer ? `Cliente: ${customer.name}` : 'Poner a nombre de un cliente (opcional)'}</button>}
          </div>
        </>
      )}
      {askDiscount && (
        <Sheet title="Descuento" onClose={() => setAskDiscount(false)}>
          <Field label="¿Cuánto descuentas?"><Money big autoFocus value={discount} onChange={setDiscount} /></Field>
          {cents(discount) >= total && <p className="mb-4 font-semibold text-tomate">El descuento debe ser menor que el total.</p>}
          <Button disabled={cents(discount) >= total} onClick={() => setAskDiscount(false)}>Listo</Button>
        </Sheet>
      )}
      {askCustomer && <Sheet title="¿Qué cliente?" onClose={() => setAskCustomer(false)}><CustomerPicker onPick={(c) => { pickCustomer(c); setAskCustomer(false); }} /></Sheet>}
    </Page>
  );
}

function OrderStep({ lines, total, customer, onDone, onEdit, back }: StepProps) {
  const { send, busy } = useSend();
  const methods = (useLists()?.methods ?? []).filter((m) => m.active);
  const [date, setDate] = useState(''), [time, setTime] = useState(''), [adv, setAdv] = useState(''), [method, setMethod] = useState<number | null>(null), [notes, setNotes] = useState('');
  const t = today(), a = cents(adv);
  const save = async () => {
    const r = await send('/orders', {
      customerId: customer!.id, items: lines.map((l) => ({ productId: l.p.id, qty: l.n })), expectedTotal: fromCents(total),
      deliveryDate: date, deliveryTime: time || null, advance: a ? [{ methodId: method, amount: fromCents(a) }] : [], notes,
    }, { done: 'Pedido guardado' });
    if (r) onDone(r);
  };
  return (
    <Page title={`Pedido de ${customer?.name}`} back={back} footer={<Button busy={busy} disabled={!date || a > total || (a > 0 && !method)} onClick={save}>Guardar pedido</Button>}>
      <Summary lines={lines} onEdit={onEdit}><Line label="Total" value={usd(fromCents(total))} strong /></Summary>
      <p className="mb-1.5 font-semibold">¿Para qué día?</p>
      <Choice cols={3} value={date} onChange={setDate} options={[{ value: t, label: 'Hoy' }, { value: addDays(t, 1), label: 'Mañana' }, { value: addDays(t, 2), label: 'Pasado mañana' }]} />
      <div className="mt-3 grid grid-cols-2 gap-3"><Field label="Otra fecha"><DateInput value={date} min={t} onChange={setDate} /></Field><Field label="Hora (opcional)"><Text type="time" value={time} onChange={setTime} /></Field></div>
      {date && <p className="-mt-1 mb-4 text-tinta-2">Se entrega el {longDay(date)}.</p>}
      <Field label="¿Deja un anticipo? (opcional)"><Money value={adv} onChange={setAdv} /></Field>
      {a > 0 && (
        <div className="mb-4">
          <Choice value={method} onChange={setMethod} options={methods.map((m) => ({ value: m.id, label: m.name, icon: methodIcon(m) }))} />
          <div className="mt-3 rounded-3xl bg-maiz-2 p-4"><Line strong label={a > total ? 'Se pasa del total por' : 'Falta al entregar'} value={usd(fromCents(Math.abs(total - a)))} /></div>
        </div>
      )}
      <Field label="Notas (opcional)"><Area value={notes} onChange={setNotes} placeholder="Para llevar, bien doradas…" /></Field>
    </Page>
  );
}
