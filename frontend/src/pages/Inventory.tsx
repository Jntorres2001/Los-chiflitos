import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Plus } from 'lucide-react';
import { useGet, useLists, useMe, useSend, type Ingredient, type Product } from '../api';
import { cents, plain, qty, unitName, usd, when } from '../format';
import { IngredientForm, IngredientLines, type IngLine } from '../pickers';
import { Button, Card, Choice, Empty, Field, Line, List, Load, Money, Notice, Page, Qty, Row, SearchBox, Section, Select, Sheet, Stepper, Tag, Text, useUi } from '../ui';
import { VoidButton } from '../void';
import { ProductPhoto } from './SaleFlow';

interface Item { kind: 'ingredient' | 'product'; id: number; name: string; unit: string; stock: string; started: boolean; ing?: Ingredient }
const fromIng = (i: Ingredient): Item => ({ kind: 'ingredient', id: i.id, name: i.name, unit: i.unit, stock: i.stock ?? '0', started: i.started, ing: i });
const fromProd = (p: Product): Item => ({ kind: 'product', id: p.id, name: p.name, unit: 'unidades', stock: qty(p.stock_qty), started: true });
export function Inventory() {
  const ings = useGet<Ingredient[]>('/ingredients'), prods = useGet<Product[]>('/products');
  const { can } = useMe();
  const go = useNavigate();
  const [tab, setTab] = useState<Item['kind']>('ingredient'), [text, setText] = useState(''), [item, setItem] = useState<Item | null>(null), [creating, setCreating] = useState(false);
  const match = (n: string) => plain(n).includes(plain(text));
  const choose = (p: Item) => (can('inventory.manage') ? setItem(p) : go(`/inventario/${p.kind}/${p.id}`));
  return (
    <Page title="Inventario" back="/mas">
      <div className="mb-4"><Choice value={tab} onChange={setTab} options={[{ value: 'ingredient', label: 'Ingredientes' }, { value: 'product', label: 'Productos listos' }]} /></div>
      <SearchBox value={text} onChange={setText} placeholder="Buscar" />
      {tab === 'ingredient' ? (
        <>
          <Load q={ings}>{(all) => {
            const rows = all.filter((i) => i.active && match(i.name)).sort((a, b) => Number(b.low) - Number(a.low));
            return rows.length ? <List>{rows.map((i) => (
              <Row key={i.id} title={i.name} text={i.unit_cost ? `${usd(i.unit_cost)} por ${unitName(i.unit)}` : 'Sin costo todavía'} right={i.started ? `${i.stock} ${i.unit}` : '—'} sub={Number(i.stock) < 0 ? <Tag tone="tomate">Hay que contar</Tag> : i.low ? <Tag tone="papaya">Se acaba</Tag> : undefined} onClick={() => choose(fromIng(i))} />
            ))}</List> : <Empty>No hay ingredientes así.</Empty>;
          }}</Load>
          {can('purchases.manage') && <Button tone="maiz" icon={Plus} className="mt-4" onClick={() => setCreating(true)}>Ingrediente nuevo</Button>}
        </>
      ) : (
        <Load q={prods}>{(all) => {
          const rows = all.filter((p) => p.active && p.stock_mode === 'batch' && match(p.name));
          return rows.length ? <List>{rows.map((p) => <Row key={p.id} title={p.name} right={qty(p.stock_qty)} sub={Number(p.stock_qty) < 0 ? <Tag tone="tomate">Hay que contar</Tag> : 'quedan'} onClick={() => choose(fromProd(p))} />)}</List> : <Empty>No hay productos que se guarden.</Empty>;
        }}</Load>
      )}
      {creating && <IngredientForm onClose={() => setCreating(false)} onSaved={() => setCreating(false)} />}
      {item && <ItemSheet p={item} onClose={() => setItem(null)} />}
    </Page>
  );
}
function ItemSheet({ p, onClose }: { p: Item; onClose: () => void }) {
  const { send, busy } = useSend();
  const { can } = useMe();
  const [counted, setCounted] = useState(''), [cost, setCost] = useState(''), [reason, setReason] = useState(''), [edit, setEdit] = useState(false);
  if (edit) return <IngredientForm ingredient={p.ing} onClose={() => setEdit(false)} onSaved={onClose} />;
  const diff = Number(counted) - Number(p.stock);
  const save = async () => { if (await send('/inventory/count', { kind: p.kind, id: p.id, counted, totalCost: !p.started && cents(cost) ? cost : null, reason }, { done: 'Inventario actualizado' })) onClose(); };
  const link = 'grid min-h-14 place-items-center rounded-2xl border-2 border-linea font-bold';
  return (
    <Sheet title={p.name} onClose={onClose}>
      {p.started && <Card className="mb-4"><Line strong label="El sistema tiene" value={`${p.stock} ${p.unit}`} /></Card>}
      <Field label={p.started ? `Cuenta lo que hay (en ${p.unit})` : `¿Con cuánto empiezas? (en ${p.unit})`}><Qty value={counted} onChange={setCounted} /></Field>
      {!p.started && Number(counted) > 0 && can('recipes.manage') && <Field label="¿Cuánto te costó todo eso? (opcional)" hint="Sirve para calcular el costo de tus recetas."><Money value={cost} onChange={setCost} /></Field>}
      {p.started && counted !== '' && diff !== 0 && <><div className="mb-4"><Notice tone={diff < 0 ? 'tomate' : 'maiz'}>{diff < 0 ? 'Faltan' : 'Sobran'} {qty(Math.abs(diff))} {p.unit}</Notice></div><Field label="¿Qué pudo pasar? (opcional)"><Text value={reason} onChange={setReason} /></Field></>}
      <Button busy={busy} disabled={counted === ''} onClick={save}>Guardar conteo</Button>
      <div className="mt-3 grid grid-cols-2 gap-3"><Link to={`/inventario/${p.kind}/${p.id}`} className={link}>Movimientos</Link>{p.ing ? <Button tone="suave" className="text-base" onClick={() => setEdit(true)}>Cambiar datos</Button> : <Link to="/desperdicio" className={link}>Desperdicio</Link>}</div>
    </Sheet>
  );
}
export function ItemMovements() {
  const { kind, id } = useParams();
  const q = useGet(`/inventory/movements?kind=${kind}&id=${id}`);
  return (
    <Page title={q.data?.name ?? 'Movimientos'} back="/inventario">
      <Load q={q}>{(d) => (
        <>
          <Card className="mb-4"><Line strong label="Hay ahora" value={`${d.stock} ${d.unit}`} /></Card>
          {d.rows.length ? <List>{d.rows.map((m: any) => <Row key={m.id} title={m.type} text={<>{when(m.created_at)} · {m.user_name}{m.note && <><br />{m.note}</>}</>} right={<span className={Number(m.qty) < 0 ? 'text-tomate' : 'text-hoja-2'}>{Number(m.qty) > 0 && '+'}{m.qty}</span>} sub={`quedó ${m.after}`} />)}</List> : <Empty>Todavía no hay movimientos.</Empty>}
        </>
      )}</Load>
    </Page>
  );
}

const REASONS = [{ value: 'unsold', label: 'No se vendió' }, { value: 'damaged', label: 'Se dañó' }, { value: 'burned', label: 'Se quemó' }, { value: 'expired', label: 'Se venció' }, { value: 'prep_error', label: 'Salió mal' }, { value: 'other', label: 'Otro motivo' }];
export function Produce() {
  const [p, setP] = useState<Product | null>(null);
  return p ? <ProduceForm p={p} onBack={() => setP(null)} /> : <ProducePick onPick={setP} />;
}
function ProducePick({ onPick }: { onPick: (p: Product) => void }) {
  const go = useNavigate();
  const { can } = useMe();
  const prods = useGet<Product[]>('/products'), today = useGet<any[]>('/production');
  const [batch, setBatch] = useState<any>(null);
  return (
    <Page title="¿Qué preparaste?" back={() => go('/')}>
      <Load q={prods}>{(all) => {
        const rows = all.filter((x) => x.active && x.stock_mode === 'batch');
        return rows.length ? <div className="grid grid-cols-2 gap-3">{rows.map((x) => (
          <button key={x.id} type="button" onClick={() => onPick(x)} className="overflow-hidden rounded-3xl border-2 border-linea bg-white text-left"><ProductPhoto p={x} className="h-20 w-full" /><span className="block p-3 leading-snug"><b className="block">{x.name}</b><span className="text-tinta-2">Quedan {qty(x.stock_qty)}</span></span></button>
        ))}</div> : <Empty>No hay productos que se preparen antes.</Empty>;
      }}</Load>
      <p className="mt-4 text-tinta-2">Los que se preparan al momento, como los batidos, se descuentan solos al vender.</p>
      <Load q={today}>{(rows) => rows.length > 0 && (
        <Section title="Preparado hoy"><List>{rows.map((b) => (
          <Row key={b.id} muted={b.status === 'voided'} title={`${qty(b.qty)} ${b.name}`} text={`${when(b.created_at)} · ${b.user_name}${Number(b.wasted) ? ` · salieron mal ${qty(b.wasted)}` : ''}`} right={b.total_cost ? usd(b.total_cost) : undefined} sub={b.status === 'voided' ? 'Anulado' : undefined} onClick={can('sales.void') && b.status !== 'voided' ? () => setBatch(b) : undefined} />
        ))}</List></Section>
      )}</Load>
      {batch && <Sheet title={`${qty(batch.qty)} ${batch.name}`} onClose={() => setBatch(null)}><p>Si lo anotaste mal, anúlalo. Los ingredientes regresan al inventario.</p><VoidButton entity="production" id={batch.id} what="esta preparación" onDone={() => setBatch(null)} /></Sheet>}
    </Page>
  );
}
function ProduceForm({ p, onBack }: { p: Product; onBack: () => void }) {
  const go = useNavigate(), ui = useUi();
  const { can } = useMe();
  const { send, busy } = useSend();
  const units = useLists()?.units ?? [];
  const rec = useGet(`/products/${p.id}/recipe`);
  const [n, setN] = useState(0), [bad, setBad] = useState(0), [why, setWhy] = useState<string | null>(null), [askBad, setAskBad] = useState(false), [custom, setCustom] = useState<IngLine[] | null>(null), [done, setDone] = useState<any>(null);
  const recipe = rec.data?.recipe, k = recipe ? n / Number(recipe.yield_qty) : 0;
  const auto: IngLine[] = recipe?.items.map((i: any) => ({ id: i.ingredient_id, name: i.name, qty: qty(Number(i.qty) * k), unitId: i.unit_id, total: '' })) ?? [];
  const setCount = (x: number) => { setN(x); if (recipe) setCustom(null); };
  const save = async () => {
    if (!recipe && !custom?.length && !(await ui.ask({ title: 'No tiene receta', text: 'Se va a sumar al inventario, pero no se descuentan ingredientes ni se sabe cuánto costó.', yes: 'Guardar igual', no: 'Volver' }))) return;
    const r = await send('/production', { productId: p.id, qty: n, items: custom?.length ? custom.map((l) => ({ ingredientId: l.id, qty: l.qty, unitId: l.unitId })) : null, wasted: bad ? { qty: bad, reason: why } : null });
    if (r) setDone(r);
  };
  if (done) return (
    <Page title="¡Anotado!" footer={<div className="grid grid-cols-2 gap-3"><Button tone="suave" onClick={() => go('/')}>Ir al inicio</Button><Button onClick={onBack}>Preparar otro</Button></div>}>
      <div className="flex items-center gap-4 rounded-3xl bg-hoja-3 p-5 text-xl leading-snug font-semibold text-hoja"><CheckCircle2 size={48} className="shrink-0" /><span>{p.name}: ahora hay {done.stock}</span></div>
      {done.total_cost && <Card className="mt-4"><Line label="Costo de lo que preparaste" value={usd(done.total_cost)} /><Line strong label="Costo por unidad" value={usd(Number(done.total_cost) / n)} /></Card>}
    </Page>
  );
  return (
    <Page title={p.name} back={onBack} footer={<Button busy={busy} disabled={!n || bad > n || (bad > 0 && !why)} onClick={save}>Guardar{n > 0 && ` ${n}`}</Button>}>
      <p className="mb-2 text-lg font-semibold">¿Cuántas preparaste?</p>
      <Stepper value={n} onChange={setCount} label={p.name} />
      <div className="mt-3 grid grid-cols-4 gap-2">{[10, 20, 30, 50].map((x) => <button key={x} type="button" onClick={() => setCount(x)} className="cifra min-h-12 rounded-xl border-2 border-linea bg-white font-bold">{x}</button>)}</div>
      {n > 0 && <Load q={rec}>{() => custom ? <Section title="Lo que usaste"><IngredientLines lines={custom} onChange={setCustom} /></Section>
        : recipe ? <Section title="Se va a descontar" action={<button type="button" onClick={() => setCustom(auto)} className="min-h-11 font-semibold text-hoja underline">Usé otra cantidad</button>}><Card>{auto.map((l) => <Line key={l.id} label={l.name} value={`${l.qty} ${unitName(units.find((u) => u.id === l.unitId)?.name ?? '', l.qty)}`} />)}</Card></Section>
        : <div className="mt-5"><Notice>Este producto no tiene receta, así que no sabremos cuánto costó.{can('recipes.manage') && <Link to={`/productos/${p.id}/receta`} className="mt-1 block py-1 font-bold underline">Crear la receta</Link>}</Notice><Button tone="plano" onClick={() => setCustom([])}>Anotar los ingredientes que usé</Button></div>}</Load>}
      {n > 0 && (askBad
        ? <Section title="¿Cuántas salieron mal?"><Stepper value={bad} onChange={setBad} label="dañadas" />{bad > 0 && <div className="mt-3"><Choice value={why} onChange={setWhy} options={REASONS.filter((r) => ['burned', 'damaged', 'prep_error', 'other'].includes(r.value))} /></div>}</Section>
        : <button type="button" onClick={() => setAskBad(true)} className="mt-4 min-h-12 font-semibold text-hoja underline">Algunas salieron mal</button>)}
    </Page>
  );
}
export function WastePage() {
  const ings = useGet<Ingredient[]>('/ingredients'), prods = useGet<Product[]>('/products');
  const units = useLists()?.units ?? [];
  const { send, busy } = useSend();
  const go = useNavigate();
  const [p, setP] = useState<Item | null>(null), [text, setText] = useState(''), [n, setN] = useState(''), [unit, setUnit] = useState(0), [why, setWhy] = useState<string | null>(null), [notes, setNotes] = useState('');
  const save = async () => { if (await send('/waste', { kind: p!.kind, id: p!.id, qty: n, unitId: p!.ing ? unit : null, reason: why, notes }, { done: 'Desperdicio anotado' })) go('/mas'); };
  if (p) return (
    <Page title={p.name} back={() => setP(null)} footer={<Button busy={busy} disabled={!(Number(n) > 0) || !why} onClick={save}>Anotar desperdicio</Button>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="¿Cuánto se perdió?"><Qty value={n} onChange={setN} /></Field>
        {p.ing ? <Field label="Medida"><Select value={unit} onChange={(v) => setUnit(Number(v))}>{units.filter((u) => u.dimension === p.ing!.dimension).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field> : <p className="self-center pt-3">unidades</p>}
      </div>
      <p className="mb-1.5 font-semibold">¿Qué pasó?</p><Choice value={why} onChange={setWhy} options={REASONS} />
      <div className="mt-4"><Field label="Nota (opcional)"><Text value={notes} onChange={setNotes} /></Field></div>
    </Page>
  );
  const match = (s: string) => plain(s).includes(plain(text));
  return (
    <Page title="¿Qué se perdió?" back="/mas">
      <SearchBox value={text} onChange={setText} placeholder="Buscar producto o ingrediente" />
      <Load q={prods}>{(all) => { const rows = all.filter((x) => x.active && match(x.name)); return rows.length > 0 && <Section title="Productos"><List>{rows.map((x) => <Row key={x.id} title={x.name} right={x.stock_mode === 'batch' ? qty(x.stock_qty) : undefined} onClick={() => setP(fromProd(x))} />)}</List></Section>; }}</Load>
      <Load q={ings}>{(all) => { const rows = all.filter((x) => x.active && match(x.name)); return rows.length > 0 && <Section title="Ingredientes"><List>{rows.map((x) => <Row key={x.id} title={x.name} right={x.stock && `${x.stock} ${x.unit}`} onClick={() => { setP(fromIng(x)); setUnit(x.unit_id); }} />)}</List></Section>; }}</Load>
    </Page>
  );
}
