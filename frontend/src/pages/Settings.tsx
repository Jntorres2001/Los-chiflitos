import { useEffect, useState } from 'react';
import { Download, LogOut, Plus, Smartphone, UserRound } from 'lucide-react';
import { authPost, client, useGet, useLists, useMe, useSend, type Lists, type Named } from '../api';
import { when } from '../format';
import { Button, Card, Choice, Field, List, Load, Notice, Page, Row, Section, Sheet, Text, Toggle, useUi } from '../ui';
import { Password } from './Enter';

export function Users() {
  const q = useGet('/users');
  const [open, setOpen] = useState<any>(null);
  return (
    <Page title="Usuarios" back="/mas">
      <Load q={q}>{(d) => (
        <>
          <List>{d.users.map((u: any) => <Row key={u.id} icon={UserRound} muted={!u.active} title={u.name} text={<>{u.role_name} · entra como <b>{u.username}</b><br />{!u.active ? 'Desactivado' : u.last_seen ? `Última vez: ${when(u.last_seen).toLowerCase()}` : 'No ha entrado todavía'}</>} onClick={() => setOpen(u)} />)}</List>
          <Button tone="maiz" icon={Plus} className="mt-4" onClick={() => setOpen({})}>Usuario nuevo</Button>
          {open && <UserForm u={open} grantable={d.grantable} onClose={() => setOpen(null)} />}
        </>
      )}</Load>
    </Page>
  );
}
function UserForm({ u, grantable, onClose }: { u: any; grantable: { code: string; description: string }[]; onClose: () => void }) {
  const me = useMe();
  const { send, busy } = useSend();
  const [v, set] = useState({ name: u.name ?? '', username: u.username ?? '', role: u.role ?? 'seller', active: u.active ?? true, extra: (u.extra ?? []) as string[] }), [password, setPassword] = useState('');
  const self = u.id === me.id;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send(u.id ? `/users/${u.id}` : '/users', { ...v, password: password || null }, { method: u.id ? 'PUT' : 'POST', done: 'Usuario guardado' })) onClose();
  };
  return (
    <Sheet title={u.id ? u.name : 'Usuario nuevo'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Nombre"><Text value={v.name} onChange={(name) => set({ ...v, name })} /></Field>
        <Field label="Usuario para entrar"><Text value={v.username} autoCapitalize="none" autoComplete="off" onChange={(username) => set({ ...v, username })} /></Field>
        <Field label={u.id ? 'Contraseña nueva (solo si la quieres cambiar)' : 'Contraseña'} hint="Al menos 8 letras o números."><Password value={password} onChange={setPassword} autoComplete="new-password" /></Field>
        {!self && <div className="mb-4"><Choice value={v.role} onChange={(role) => set({ ...v, role })} options={[{ value: 'seller', label: 'Vendedor' }, { value: 'admin', label: 'Administradora' }]} /></div>}
        {v.role === 'seller' ? (
          <>
            <p className="font-semibold">También puede:</p><p className="text-[.95rem] text-tinta-2">Vender, anotar fiados, cobrar y registrar pedidos ya lo puede hacer.</p>
            {grantable.map((g) => <Toggle key={g.code} label={g.description} on={v.extra.includes(g.code)} onChange={(on) => set({ ...v, extra: on ? [...v.extra, g.code] : v.extra.filter((x) => x !== g.code) })} />)}
          </>
        ) : <Notice>Puede ver y cambiar todo, incluidas las ganancias.</Notice>}
        {u.id && !self && <div className="mt-2 border-t border-linea"><Toggle label="Puede entrar" hint="Apágalo si ya no trabaja aquí. Lo que hizo se conserva." on={v.active} onChange={(active) => set({ ...v, active })} /></div>}
        <Button type="submit" className="mt-4" busy={busy} disabled={!v.name.trim() || !v.username.trim() || (!u.id && password.length < 8)}>Guardar usuario</Button>
      </form>
    </Sheet>
  );
}

type ListKey = 'payment_methods' | 'categories' | 'expense_categories';
const KINDS: Record<ListKey, { value: string; label: string; hint?: string }[]> = {
  categories: [],
  payment_methods: [{ value: 'bank', label: 'Banco o app' }, { value: 'other', label: 'Otro' }],
  expense_categories: [{ value: 'operating', label: 'Gasto del negocio', hint: 'Luz, transporte…' }, { value: 'production', label: 'Gasto de producción', hint: 'Gas, empaques…' }, { value: 'investment', label: 'Inversión', hint: 'Cosas que duran. No baja la ganancia del mes.' }],
};
export function SettingsPage() {
  const lists = useLists();
  const { send, busy } = useSend();
  const [v, set] = useState<Lists['settings'] | null>(null), [edit, setEdit] = useState<{ list: ListKey; title: string; item?: Named } | null>(null);
  useEffect(() => { if (lists) set((old) => old ?? lists.settings); }, [lists]);
  if (!lists || !v) return <Page title="Ajustes" back="/mas">{null}</Page>;
  const group = (list: ListKey, title: string, rows: Named[]) => (
    <Section title={title}>
      <List>{rows.map((r) => <Row key={r.id} muted={!r.active} title={r.name} text={r.active ? undefined : 'Oculto'} onClick={() => setEdit({ list, title, item: r })} />)}</List>
      <Button tone="maiz" icon={Plus} className="mt-3" onClick={() => setEdit({ list, title })}>Agregar</Button>
    </Section>
  );
  return (
    <Page title="Ajustes" back="/mas">
      <Card>
        <Field label="Nombre del negocio"><Text value={v.business_name} onChange={(x) => set({ ...v, business_name: x })} /></Field>
        <Field label="Teléfono (sale en los comprobantes)"><Text inputMode="tel" value={v.business_phone} onChange={(x) => set({ ...v, business_phone: x })} /></Field>
        <Toggle label="Vender aunque el inventario no alcance" hint="El sistema avisa y pregunta antes de seguir." on={v.sell_without_stock} onChange={(x) => set({ ...v, sell_without_stock: x })} />
        <Button className="mt-3" busy={busy} disabled={!v.business_name.trim()} onClick={() => send('/settings', { ...v }, { done: 'Ajustes guardados' })}>Guardar</Button>
      </Card>
      {group('payment_methods', 'Formas de pago', lists.methods)}
      {group('categories', 'Categorías de productos', lists.categories)}
      {group('expense_categories', 'Clases de gastos', lists.expenseCategories)}
      <Section title="Copia de seguridad"><Card><p className="mb-3 text-tinta-2">Descarga todos los datos del negocio y guárdalos en un lugar seguro.</p><a href="/api/backup" download className="flex min-h-14 items-center justify-center gap-2 rounded-2xl border-2 border-linea font-bold"><Download />Descargar copia</a></Card></Section>
      {edit && <ListForm {...edit} onClose={() => setEdit(null)} />}
    </Page>
  );
}
function ListForm({ list, title, item, onClose }: { list: ListKey; title: string; item?: Named; onClose: () => void }) {
  const { send, busy } = useSend();
  const [name, setName] = useState(item?.name ?? ''), [active, setActive] = useState(item?.active ?? true), [kind, setKind] = useState<string | null>(null);
  const kinds = item ? [] : KINDS[list];
  const save = async () => { if (await send('/lists/save', { list, id: item?.id ?? null, name, active, kind }, { done: 'Guardado' })) onClose(); };
  return (
    <Sheet title={title} onClose={onClose}>
      <Field label="Nombre"><Text value={name} onChange={setName} /></Field>
      {kinds.length > 0 && <div className="mb-4"><Choice cols={1} value={kind} onChange={setKind} options={kinds} /></div>}
      {item && item.kind !== 'cash' && <Toggle label="Se usa" on={active} onChange={setActive} />}
      <Button className="mt-2" busy={busy} disabled={!name.trim() || (kinds.length > 0 && !kind)} onClick={save}>Guardar</Button>
    </Sheet>
  );
}
export function Account() {
  const me = useMe(), ui = useUi();
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const change = async () => {
    setBusy(true); setError('');
    try { await authPost('/password', { current: cur, password: next }); setCur(''); setNext(''); ui.toast('Contraseña cambiada'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const out = async () => { try { await authPost('/logout', {}); sessionStorage.clear(); client.clear(); location.href = '/'; } catch (e) { setError((e as Error).message); } };
  return (
    <Page title="Mi cuenta" back="/mas">
      <Card><b className="block text-xl">{me.name}</b><span className="text-tinta-2">{me.role === 'admin' ? 'Administradora' : 'Vendedor'} · entra como {me.username}</span></Card>
      <Section title="Tener la app en el celular"><Card className="flex gap-3"><Smartphone className="mt-1 shrink-0 text-hoja" /><p><b>Android:</b> en Chrome toca los tres puntos y “Agregar a pantalla principal”.<br /><b>iPhone:</b> en Safari toca Compartir y “Agregar a inicio”.</p></Card></Section>
      <Section title="Cambiar contraseña">
        <Card>
          <Field label="Contraseña actual"><Password value={cur} onChange={setCur} autoComplete="current-password" /></Field>
          <Field label="Contraseña nueva" hint="Al menos 8 letras o números."><Password value={next} onChange={setNext} autoComplete="new-password" /></Field>
          {error && <div className="mb-4" role="alert"><Notice tone="tomate">{error}</Notice></div>}
          <Button busy={busy} disabled={!cur || next.length < 8} onClick={change}>Cambiar contraseña</Button>
        </Card>
      </Section>
      <Button tone="suave" icon={LogOut} className="mt-6" onClick={out}>Salir</Button>
    </Page>
  );
}
