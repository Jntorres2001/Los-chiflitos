import { useState } from 'react';
import { Plus, Trash2, UserPlus } from 'lucide-react';
import { useGet, useLists, useMe, useSend, type Customer, type Ingredient } from './api';
import { cents, plain, qty, unitName, usd } from './format';
import { Button, Choice, Empty, Field, List, Load, Money, Qty, Row, SearchBox, Select, Sheet, Text } from './ui';

export type CustomerLite = Pick<Customer, 'id' | 'name' | 'phone' | 'balance'>;
/** Buscar un cliente por nombre o teléfono; si no existe, crearlo ahí mismo. */
export function CustomerPicker({ onPick }: { onPick: (c: CustomerLite) => void }) {
  const q = useGet<Customer[]>('/customers');
  const { can } = useMe();
  const { send, busy } = useSend();
  const [text, setText] = useState(''), [creating, setCreating] = useState(false), [name, setName] = useState(''), [phone, setPhone] = useState('');
  const start = () => {
    const digits = /^[\d\s+-]+$/.test(text);
    setName(digits ? '' : text); setPhone(digits ? text : ''); setCreating(true);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = await send<CustomerLite>('/customers', { name, phone });
    if (c) { setCreating(false); onPick(c); }
  };
  return (
    <>
      <SearchBox value={text} onChange={setText} placeholder="Buscar por nombre o teléfono" />
      {can('customers.manage') && <Button tone="maiz" icon={UserPlus} onClick={start} className="mb-4">{text ? `Crear a “${text}”` : 'Cliente nuevo'}</Button>}
      <Load q={q}>{(list) => {
        const found = list.filter((c) => c.active && plain(`${c.name} ${c.phone}`).includes(plain(text.trim())));
        if (!found.length) return <Empty>{text ? 'No hay nadie con ese nombre.' : 'Todavía no hay clientes. Crea el primero.'}</Empty>;
        return <List>{found.slice(0, 60).map((c) => <Row key={c.id} title={c.name} text={c.phone} right={cents(c.balance) ? usd(c.balance) : undefined} sub={cents(c.balance) ? 'debe' : undefined} onClick={() => onPick(c)} />)}</List>;
      }}</Load>
      {creating && (
        <Sheet title="Cliente nuevo" onClose={() => setCreating(false)}>
          <form onSubmit={save}>
            <Field label="Nombre"><Text value={name} onChange={setName} autoFocus /></Field>
            <Field label="Teléfono (opcional)"><Text value={phone} onChange={setPhone} inputMode="tel" /></Field>
            <Button type="submit" busy={busy} disabled={!name.trim()}>Guardar cliente</Button>
          </form>
        </Sheet>
      )}
    </>
  );
}

export interface IngLine { id: number; name: string; qty: string; unitId: number; total: string }
/** Lista de ingredientes con cantidad y medida (y cuánto costó, si es una compra). */
export function IngredientLines({ lines, onChange, withCost, addLabel = 'Agregar ingrediente' }: { lines: IngLine[]; onChange: (l: IngLine[]) => void; withCost?: boolean; addLabel?: string }) {
  const units = useLists()?.units ?? [];
  const [edit, setEdit] = useState<number | 'new' | null>(null);
  const unit = (id: number) => units.find((u) => u.id === id)?.name ?? '';
  return (
    <>
      {lines.length > 0 && <div className="mb-3"><List>{lines.map((l, i) => <Row key={l.id} title={l.name} text={`${qty(l.qty)} ${unitName(unit(l.unitId), l.qty)}`} right={withCost ? usd(l.total) : undefined} onClick={() => setEdit(i)} />)}</List></div>}
      <Button tone="maiz" icon={Plus} onClick={() => setEdit('new')}>{addLabel}</Button>
      {edit !== null && (
        <LineSheet line={edit === 'new' ? null : lines[edit]} taken={lines.map((l) => l.id)} withCost={withCost} onClose={() => setEdit(null)}
          onSave={(l) => { onChange(edit === 'new' ? [...lines, l] : lines.map((x, i) => (i === edit ? l : x))); setEdit(null); }}
          onRemove={() => { onChange(lines.filter((_, i) => i !== edit)); setEdit(null); }} />
      )}
    </>
  );
}
function LineSheet({ line, taken, withCost, onClose, onSave, onRemove }: { line: IngLine | null; taken: number[]; withCost?: boolean; onClose: () => void; onSave: (l: IngLine) => void; onRemove: () => void }) {
  const q = useGet<Ingredient[]>('/ingredients');
  const units = useLists()?.units ?? [];
  const { can } = useMe();
  const [l, setL] = useState<IngLine | null>(line), [text, setText] = useState(''), [creating, setCreating] = useState(false);
  const ing = q.data?.find((i) => i.id === l?.id);
  if (creating) return <IngredientForm name={text} onClose={() => setCreating(false)} onSaved={(id, name, unitId) => { setCreating(false); setL({ id, name, qty: '', unitId, total: '' }); }} />;
  if (!l) return (
    <Sheet key="pick" title="¿Qué ingrediente?" onClose={onClose}>
      <SearchBox value={text} onChange={setText} placeholder="Buscar ingrediente" />
      <Load q={q}>{(list) => {
        const found = list.filter((i) => i.active && !taken.includes(i.id) && plain(i.name).includes(plain(text.trim())));
        return (
          <>
            {found.length > 0 && <List>{found.map((i) => <Row key={i.id} title={i.name} onClick={() => setL({ id: i.id, name: i.name, qty: '', unitId: i.unit_id, total: '' })} />)}</List>}
            {can('purchases.manage') && <Button tone="maiz" icon={Plus} className="mt-3" onClick={() => setCreating(true)}>{text ? `Crear “${text}”` : 'Ingrediente nuevo'}</Button>}
          </>
        );
      }}</Load>
    </Sheet>
  );
  const options = units.filter((u) => !ing || u.dimension === ing.dimension);
  const priced = Number(l.qty) > 0 && cents(l.total) > 0;
  return (
    <Sheet key="qty" title={l.name} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onSave(l); }}>
        <div className="grid grid-cols-[1fr_1.4fr] gap-3">
          <Field label="Cantidad"><Qty value={l.qty} onChange={(v) => setL({ ...l, qty: v })} autoFocus /></Field>
          <Field label="Medida"><Select value={l.unitId} onChange={(v) => setL({ ...l, unitId: Number(v) })}>{options.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        </div>
        {withCost && <Field label="¿Cuánto costó todo eso?" hint={priced ? `Sale a ${usd(Number(l.total) / Number(l.qty))} por cada medida` : undefined}><Money value={l.total} onChange={(v) => setL({ ...l, total: v })} /></Field>}
        <Button type="submit" disabled={!(Number(l.qty) > 0) || (withCost && !(cents(l.total) > 0))}>{line ? 'Guardar' : 'Agregar'}</Button>
        {line && <Button tone="suave" icon={Trash2} className="mt-3" onClick={onRemove}>Quitar</Button>}
      </form>
    </Sheet>
  );
}
export function IngredientForm({ ingredient: ing, name: initial = '', onClose, onSaved }: { ingredient?: Ingredient; name?: string; onClose: () => void; onSaved: (id: number, name: string, unitId: number) => void }) {
  const units = useLists()?.units ?? [];
  const { send, busy } = useSend();
  const [name, setName] = useState(ing?.name ?? initial), [unitId, setUnit] = useState<number | null>(ing?.unit_id ?? null);
  const [min, setMin] = useState(ing && Number(ing.min_stock) ? ing.min_stock : ''), [active, setActive] = useState(ing?.active ?? true);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await send<{ id: number }>(ing ? `/ingredients/${ing.id}` : '/ingredients', { name, unitId, minStock: min || '0', active }, { method: ing ? 'PUT' : 'POST', done: 'Guardado' });
    if (r) onSaved(ing?.id ?? r.id, name, unitId!);
  };
  return (
    <Sheet title={ing ? 'Cambiar ingrediente' : 'Ingrediente nuevo'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Nombre"><Text value={name} onChange={setName} /></Field>
        <Field label="¿Cómo lo mides?"><Select value={unitId ?? ''} onChange={(v) => setUnit(Number(v))}><option value="" disabled>Elige la medida</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>
        <Field label="Avísame cuando queden (opcional)" hint="Déjalo vacío si no quieres avisos."><Qty value={min} onChange={setMin} /></Field>
        {ing && <div className="mb-4"><p className="mb-1.5 font-semibold">¿Lo sigues usando?</p><Choice value={active ? 1 : 0} onChange={(v) => setActive(!!v)} options={[{ value: 1, label: 'Sí' }, { value: 0, label: 'Ya no' }]} /></div>}
        <Button type="submit" busy={busy} disabled={!name.trim() || !unitId}>Guardar</Button>
      </form>
    </Sheet>
  );
}
