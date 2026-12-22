import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, Filter } from 'lucide-react';
import { useGet, useMe, type ApiError } from '../api';
import { day, time, usd, when } from '../format';
import { Button, Card, cx, Empty, Field, Line, List, Load, Page, RangePicker, Row, SearchBox, Select, Sheet, Tag, useRange, useToggle } from '../ui';
import { VoidButton } from '../void';

const GROUPS = [['', 'Todo'], ['ventas', 'Ventas'], ['fiados', 'Fiados y abonos'], ['dinero', 'Dinero'], ['inventario', 'Inventario'], ['cambios', 'Cambios'], ['anulaciones', 'Anulaciones']];
export const Downloads = ({ path }: { path: (f: string) => string }) => (
  <div className="grid grid-cols-2 gap-3">{([['pdf', 'PDF', FileText], ['xlsx', 'Excel', FileSpreadsheet]] as const).map(([f, l, Icon]) => <a key={f} href={path(f)} download className="flex min-h-14 items-center justify-center gap-2 rounded-2xl border-2 border-linea bg-white font-bold"><Icon size={22} />{l}</a>)}</div>
);
export function History() {
  const { can } = useMe();
  const [range, setRange] = useRange(), [text, setText] = useState(''), [group, setGroup] = useState(''), [type, setType] = useState(''), [user, setUser] = useState(''), [filters, toggle] = useToggle(), [open, setOpen] = useState<any>(null);
  const params = new URLSearchParams({ from: range.from, to: range.to, ...(text.trim() && { q: text.trim() }), ...(type ? { type } : group && { group }), ...(user && { user }) }).toString();
  const base = useGet('/history?from=2000-01-01&to=2000-01-01').data;
  const q = useInfiniteQuery<any, ApiError>({
    queryKey: [`/history?${params}`, 'pages'], initialPageParam: 0, placeholderData: (old) => old,
    queryFn: async ({ pageParam, signal }) => {
      const r = await fetch(`/api/history?${params}${pageParam ? `&before=${pageParam}` : ''}`, { signal });
      if (!r.ok) throw new Error('No se pudo cargar el historial. Intenta otra vez.');
      return r.json();
    },
    getNextPageParam: (last) => (last.rows.length === 60 ? last.rows[59].id : undefined),
  });
  return (
    <Page title={can('history.view_all') ? 'Historial del negocio' : 'Lo que registré'}>
      <SearchBox value={text} onChange={setText} placeholder="Buscar: María, pollo, gas…" />
      <RangePicker value={range} onChange={setRange} />
      <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4">{GROUPS.map(([k, l]) => <button key={k} type="button" aria-pressed={!type && group === k} onClick={() => { setGroup(k); setType(''); }} className={cx('min-h-11 shrink-0 rounded-full px-4 font-semibold', !type && group === k ? 'bg-maiz' : 'bg-maiz-2')}>{l}</button>)}</div>
      <button type="button" onClick={toggle} aria-expanded={filters} className="mb-3 flex min-h-11 items-center gap-2 font-semibold text-hoja underline"><Filter size={18} />Más filtros y descargar</button>
      {filters && base && (
        <Card className="mb-4">
          <Field label="Operación"><Select value={type} onChange={setType}><option value="">Todas</option>{Object.entries(base.types).map(([k, v]) => <option key={k} value={k}>{v as string}</option>)}</Select></Field>
          {base.users.length > 0 && <Field label="Quién lo hizo"><Select value={user} onChange={setUser}><option value="">Todos</option>{base.users.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</Select></Field>}
          <p className="mb-2 font-semibold">Descargar lo que ves</p><Downloads path={(f) => `/api/export/historial.${f}?${params}`} />
        </Card>
      )}
      <Load q={q as any}>{(d: any) => {
        const rows = d.pages.flatMap((p: any) => p.rows);
        return rows.length ? <List>{rows.map((e: any) => (
          <Row key={e.id} muted={e.status === 'Anulado'} title={e.description} text={`${e.type_name} · ${day(e.created_at)}, ${time(e.created_at)} · ${e.user_name}`} right={e.amount !== null ? usd(e.amount) : undefined} sub={e.status === 'Anulado' ? <Tag tone="tomate">Anulado</Tag> : e.payment_method ?? undefined} onClick={() => setOpen(e)} />
        ))}</List> : <Empty>No hay movimientos con esos filtros.</Empty>;
      }}</Load>
      {q.hasNextPage && <Button tone="suave" className="mt-4" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Ver más</Button>}
      {open && <Detail e={open} onClose={() => setOpen(null)} />}
    </Page>
  );
}
function Detail({ e, onClose }: { e: any; onClose: () => void }) {
  const related = useGet(`/history/${e.id}`).data?.related;
  return (
    <Sheet title={e.type_name} onClose={onClose}>
      <p className="mb-3 text-lg leading-snug">{e.description}</p>
      {e.details.lines?.length > 0 && <ul className="mb-4 rounded-2xl bg-fondo px-4 py-3">{e.details.lines.map((l: string, i: number) => <li key={i} className="py-0.5">{l}</li>)}</ul>}
      <Card>
        <Line label="Fecha y hora" value={when(e.created_at)} /><Line label="Quién lo hizo" value={e.user_name} />
        {e.amount !== null && <Line label="Valor" value={usd(e.amount)} />}{e.payment_method && <Line label="Forma de pago" value={e.payment_method} />}
        <Line label="Estado" value={e.status} /><Line label="Número" value={`#${e.id}`} />
        {related && <p className="mt-1 border-t border-linea pt-2 text-tinta-2">{e.type === 'void' ? 'Operación original' : 'Se anuló con'} #{related.id}: {related.description}</p>}
      </Card>
      {e.voidable && <VoidButton entity={e.entity_type} id={e.entity_id} what="esta operación" onDone={onClose} />}
    </Sheet>
  );
}
