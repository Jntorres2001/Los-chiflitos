import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Camera, CookingPot, Plus, Zap } from 'lucide-react';
import { useGet, useLists, useMe, useSend, type Ingredient, type Product } from '../api';
import { cents, plain, qty, usd, when } from '../format';
import { IngredientLines, type IngLine } from '../pickers';
import { Area, Button, Card, Choice, Empty, Field, Line, List, Load, Money, Notice, Page, Qty, Row, SearchBox, Section, Select, Sheet, Tag, Text, Toggle, useUi } from '../ui';
import { ProductPhoto } from './SaleFlow';

export function Products() {
  const q = useGet<Product[]>('/products');
  const edit = useMe().can('products.manage');
  const [text, setText] = useState('');
  return (
    <Page title="Productos y precios" back="/mas">
      {edit && <Link to="/productos/nuevo" className="mb-4 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-hoja text-lg font-bold text-white"><Plus />Producto nuevo</Link>}
      <Load q={q}>{(all) => (
        <>
          {all.length > 8 && <SearchBox value={text} onChange={setText} placeholder="Buscar producto" />}
          <List>{all.filter((p) => plain(`${p.name} ${p.category}`).includes(plain(text))).map((p) => <ProductRow key={p.id} p={p} edit={edit} />)}</List>
        </>
      )}</Load>
    </Page>
  );
}
function ProductRow({ p, edit }: { p: Product; edit: boolean }) {
  const inner = (
    <>
      <ProductPhoto p={p} className="size-14 shrink-0 rounded-2xl text-xl" />
      <span className="min-w-0 flex-1 leading-snug">
        <b className="block">{p.name}</b>
        <span className="text-tinta-2">{!p.active ? 'Ya no se vende' : p.stock_mode === 'batch' ? `Quedan ${qty(p.stock_qty)}` : 'Se prepara al momento'}</span>
        {p.cost && p.price && <span className="block text-sm text-tinta-2">Cuesta {usd(p.cost)} · deja {usd(Number(p.price) - Number(p.cost))}</span>}
      </span>
      {p.price ? <b className="cifra text-xl">{usd(p.price)}</b> : <Tag tone="papaya">Falta precio</Tag>}
    </>
  );
  const cls = `flex items-center gap-3 p-3 ${p.active ? '' : 'opacity-55'}`;
  return edit ? <Link to={`/productos/${p.id}`} className={cls}>{inner}</Link> : <div className={cls}>{inner}</div>;
}
/** Reduce la foto en el teléfono para que cargue rápido. */
async function shrink(file: File) {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 640 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
export function ProductEdit() {
  const { id } = useParams();
  const q = useGet<Product[]>('/products');
  if (!id) return <ProductForm key="new" />;
  return <Load q={q}>{(all) => { const p = all.find((x) => x.id === Number(id)); return p ? <ProductForm key={p.id} p={p} /> : <Page title="Producto" back><Empty>No existe ese producto.</Empty></Page>; }}</Load>;
}
function ProductForm({ p }: { p?: Product }) {
  const go = useNavigate(), ui = useUi();
  const lists = useLists();
  const { send, busy } = useSend();
  const [v, set] = useState({ name: p?.name ?? '', categoryId: p?.category_id ?? 0, price: p?.price ?? '', description: p?.description ?? '', stockMode: (p?.stock_mode ?? null) as Product['stock_mode'] | null, active: p?.active ?? true });
  const [photo, setPhoto] = useState<string | null>(null), [newCat, setNewCat] = useState<string | null>(null);
  const save = async () => {
    const r = await send<{ id: number }>(p ? `/products/${p.id}` : '/products', { ...v, price: cents(v.price) ? v.price : null }, { method: p ? 'PUT' : 'POST', done: 'Producto guardado' });
    if (!r) return;
    const id = p?.id ?? r.id;
    if (photo) await send(`/products/${id}/photo`, { dataUrl: photo });
    go(p ? '/productos' : `/productos/${id}`, { replace: true });
  };
  const pickPhoto = async (f?: File) => { if (f) try { setPhoto(await shrink(f)); } catch { ui.toast('Esa foto no se pudo leer'); } };
  const saveCat = async () => { const r = await send<{ id: number }>('/lists/save', { list: 'categories', name: newCat }); if (r) { set({ ...v, categoryId: r.id }); setNewCat(null); } };
  return (
    <Page title={p ? p.name : 'Producto nuevo'} back="/productos" footer={<Button busy={busy} disabled={!v.name.trim() || !v.categoryId || !v.stockMode} onClick={save}>Guardar producto</Button>}>
      {p && (
        <Link to={`/productos/${p.id}/receta`} className="mb-5 flex items-center gap-3 rounded-3xl bg-maiz-2 p-4"><CookingPot className="shrink-0 text-hoja" size={32} />
          <span className="flex-1 leading-snug"><b className="block text-lg">{p.has_recipe ? 'Ver receta y costo' : 'Crear la receta'}</b>{!p.has_recipe ? 'Así sabrás cuánto cuesta y cuánto ganas' : p.cost ? `Prepararlo cuesta ${usd(p.cost)}` : 'Falta comprar algún ingrediente para saber el costo'}</span></Link>
      )}
      <label className="mb-5 flex cursor-pointer items-center gap-4">
        {photo ? <img src={photo} alt="" className="size-24 rounded-3xl object-cover" /> : p ? <ProductPhoto p={p} className="size-24 rounded-3xl" /> : <span className="grid size-24 place-items-center rounded-3xl bg-maiz-2"><Camera size={32} /></span>}
        <span className="font-semibold text-hoja underline">{photo || p?.photo ? 'Cambiar foto' : 'Poner foto (opcional)'}</span>
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => pickPhoto(e.target.files?.[0])} />
      </label>
      <Field label="Nombre"><Text value={v.name} onChange={(name) => set({ ...v, name })} placeholder="Batido de mora" /></Field>
      <Field label="Precio de venta" hint={p ? undefined : 'Puedes ponerlo después, pero sin precio no se vende.'}><Money big value={v.price} onChange={(price) => set({ ...v, price })} /></Field>
      <Field label="Categoría"><Select value={v.categoryId || ''} onChange={(c) => (c === 'new' ? setNewCat('') : set({ ...v, categoryId: Number(c) }))}><option value="" disabled>Elige una</option>{lists?.categories.filter((c) => c.active || c.id === v.categoryId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="new">+ Categoría nueva</option></Select></Field>
      <p className="mb-1.5 font-semibold">¿Cómo se prepara?</p>
      <div className="mb-4"><Choice cols={1} value={v.stockMode} onChange={(stockMode) => set({ ...v, stockMode })} options={[
        { value: 'batch', label: 'Se prepara antes y se guarda', hint: 'Como las empanadas: anotas cuántas hiciste y se van descontando.', icon: CookingPot },
        { value: 'on_demand', label: 'Se prepara cuando lo piden', hint: 'Como los batidos: al vender se descuentan los ingredientes.', icon: Zap },
      ]} /></div>
      <Field label="Descripción (opcional)"><Area value={v.description} onChange={(description) => set({ ...v, description })} /></Field>
      {p && <Toggle on={v.active} onChange={(active) => set({ ...v, active })} label="Está a la venta" hint="Apágalo si ya no lo vendes. Su historial se conserva." />}
      {newCat !== null && <Sheet title="Categoría nueva" onClose={() => setNewCat(null)}><Field label="Nombre"><Text autoFocus value={newCat} onChange={setNewCat} /></Field><Button busy={busy} disabled={!newCat.trim()} onClick={saveCat}>Guardar</Button></Sheet>}
    </Page>
  );
}
export function RecipePage() {
  const q = useGet(`/products/${Number(useParams().id)}/recipe`);
  return <Load q={q}>{(d) => <RecipeForm key={d.recipe?.id ?? 0} d={d} />}</Load>;
}
function RecipeForm({ d }: { d: any }) {
  const { product: p, recipe: r } = d;
  const { send, busy } = useSend();
  const ing = useGet<Ingredient[]>('/ingredients').data, units = useLists()?.units;
  const [yieldQty, setYield] = useState(r ? qty(r.yield_qty) : p.stock_mode === 'on_demand' ? '1' : ''), [notes, setNotes] = useState(r?.notes ?? ''), [old, setOld] = useState(false);
  const [lines, setLines] = useState<IngLine[]>(r?.items.map((i: any) => ({ id: i.ingredient_id, name: i.name, qty: qty(i.qty), unitId: i.unit_id, total: '' })) ?? []);
  // Costo de lo que se ve en pantalla, según el costo promedio de las compras
  const costs = lines.map((l) => {
    const i = ing?.find((x) => x.id === l.id), u = units?.find((x) => x.id === l.unitId);
    return i?.unit_cost && u ? (Number(l.qty) * Number(u.factor) * Number(i.unit_cost)) / Number(i.factor) : null;
  });
  const missing = lines.filter((_, i) => costs[i] === null).map((l) => l.name), total = costs.reduce<number>((a, c) => a + (c ?? 0), 0);
  const y = Number(yieldQty), unit = y > 0 ? total / y : 0, price = Number(p.price ?? 0), gain = price - unit;
  const save = () => send(`/products/${p.id}/recipe`, { yieldQty, notes, items: lines.map((l) => ({ ingredientId: l.id, qty: l.qty, unitId: l.unitId })) }, { done: 'Receta guardada' });
  return (
    <Page title={`Receta: ${p.name}`} back={`/productos/${p.id}`} footer={<Button busy={busy} disabled={!lines.length || !(y > 0)} onClick={save}>Guardar receta</Button>}>
      <Field label="¿Cuántas salen con esta receta?"><Qty value={yieldQty} onChange={setYield} placeholder="Por ejemplo, 20" /></Field>
      <p className="mb-2 font-semibold">¿Qué lleva?</p>
      <IngredientLines lines={lines} onChange={setLines} />
      {lines.length > 0 && (
        <Section title="Cuánto cuesta y cuánto deja">
          <Card>
            {lines.map((l, i) => <Line key={l.id} label={l.name} value={costs[i] === null ? 'sin costo' : usd(costs[i])} />)}
            <div className="mt-1 border-t border-linea pt-1">
              {missing.length > 0 ? <Notice>Para saber el costo, registra una compra de: {missing.join(', ')}.</Notice> : y > 0 && (
                <>
                  <Line label="Costo de toda la receta" value={usd(total)} /><Line strong label="Costo por unidad" value={usd(unit)} />
                  {price > 0 ? <><Line label="Precio de venta" value={usd(price)} /><Line strong label="Ganancia por unidad" value={usd(gain)} minus={gain < 0} /><Line label="Margen de ganancia" value={`${Math.round((gain / price) * 100)}%`} minus={gain < 0} /></> : <p className="text-tinta-2">Pon el precio para ver la ganancia.</p>}
                </>
              )}
            </div>
          </Card>
          <p className="mt-2 text-tinta-2">No incluye gas, luz ni empaques. Esos se restan como gastos en Mis ganancias.</p>
        </Section>
      )}
      <div className="mt-5"><Field label="Notas de preparación (opcional)"><Area value={notes} onChange={setNotes} /></Field></div>
      {d.versions.length > 1 && (old
        ? <Section title="Recetas anteriores"><List>{d.versions.filter((x: any) => !x.active).map((x: any) => <Row key={x.version} title={`Para ${qty(x.yield_qty)}: ${x.items}`} text={`${when(x.created_at)} · ${x.user_name}`} />)}</List></Section>
        : <Button tone="plano" onClick={() => setOld(true)}>Ver recetas anteriores</Button>)}
    </Page>
  );
}
