import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, ChevronRight, Delete, LoaderCircle, Minus, Plus, Search, X, type LucideIcon } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { addDays, today, usd } from './format';
import { useLists, type ApiError, type Method } from './api';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ───────────── Avisos y preguntas ─────────────
interface Ask { title: string; text?: ReactNode; yes: string; no?: string | null; danger?: boolean }
interface Ui { toast: (t: string) => void; ask: (a: Ask) => Promise<boolean> }
const UiContext = createContext<Ui>(null!);
export const useUi = () => useContext(UiContext);
export function UiProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ t: string; n: number } | null>(null);
  const [ask, setAsk] = useState<(Ask & { done: (v: boolean) => void }) | null>(null);
  useEffect(() => { if (!toast) return; const id = setTimeout(() => setToast(null), 3500); return () => clearTimeout(id); }, [toast]);
  const ui = useMemo<Ui>(() => ({
    toast: (t) => setToast({ t, n: Date.now() }),
    ask: (a) => new Promise((resolve) => setAsk({ ...a, done: (v) => { setAsk(null); resolve(v); } })),
  }), []);
  return (
    <UiContext.Provider value={ui}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))]">
        {toast && <div key={toast.n} className="sube flex items-center gap-2 rounded-2xl bg-hoja px-5 py-3 font-semibold text-white shadow-lg"><Check size={22} />{toast.t}</div>}
      </div>
      {ask && (
        <Sheet title={ask.title} onClose={() => ask.done(false)}>
          {ask.text && <p className="mb-5 text-lg text-tinta-2">{ask.text}</p>}
          <div className="grid gap-3">
            <Button tone={ask.danger ? 'tomate' : 'hoja'} onClick={() => ask.done(true)}>{ask.yes}</Button>
            {ask.no !== null && <Button tone="suave" onClick={() => ask.done(false)}>{ask.no ?? 'Cancelar'}</Button>}
          </div>
        </Sheet>
      )}
    </UiContext.Provider>
  );
}
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); close.current(); }} onClick={(e) => { if (e.target === ref.current) close.current(); }}
      className="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center bg-transparent p-0 text-tinta backdrop:bg-tinta/50 sm:items-center">
      <div className="sube max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:rounded-3xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="pt-1.5 text-2xl leading-tight">{title}</h2>
          <button type="button" aria-label="Cerrar" onClick={onClose} className="-mr-1 grid size-12 shrink-0 place-items-center rounded-full bg-fondo"><X /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

// ───────────── Botones y tarjetas ─────────────
const TONES = {
  hoja: 'bg-hoja text-white', papaya: 'bg-papaya text-white', maiz: 'bg-maiz text-tinta', tomate: 'bg-tomate text-white',
  suave: 'bg-white text-tinta border-2 border-linea', plano: 'text-hoja underline underline-offset-4',
};
export function Button({ tone = 'hoja', busy, icon: Icon, className, children, ...p }: { tone?: keyof typeof TONES; busy?: boolean; icon?: LucideIcon } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy}
      className={cx('flex min-h-14 w-full items-center justify-center gap-2.5 rounded-2xl px-5 py-3 text-center text-lg leading-tight font-bold transition active:scale-[.98] disabled:opacity-45', TONES[tone], className)}>
      {busy ? <LoaderCircle className="animate-spin" /> : Icon && <Icon size={24} className="shrink-0" />}{busy ? 'Guardando…' : children}
    </button>
  );
}
export const Card = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('rounded-3xl border border-linea bg-white p-4', className)}>{children}</div>;
export function Page({ title, back, action, children, footer }: { title: string; back?: string | (() => void) | true; action?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const go = useNavigate();
  useEffect(() => { document.title = `${title} · Los Chiflitos`; }, [title]);
  return (
    <div className="mx-auto w-full max-w-2xl px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="mb-4 flex min-h-12 items-center gap-2">
        {back && <button type="button" aria-label="Volver" onClick={() => (typeof back === 'function' ? back() : typeof back === 'string' ? go(back) : history.length > 1 ? go(-1) : go('/'))} className="-ml-2 grid size-12 shrink-0 place-items-center rounded-full"><ArrowLeft size={28} /></button>}
        <h1 className="flex-1 text-[1.65rem] leading-tight">{title}</h1>
        {action}
      </header>
      {children}
      {footer ? (
        <>
          <div className="h-36" />
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-linea bg-white pb-[env(safe-area-inset-bottom)]"><div className="mx-auto max-w-2xl px-4 py-3">{footer}</div></div>
        </>
      ) : <div className="h-28" />}
    </div>
  );
}
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="mt-7"><div className="mb-2 flex items-center justify-between gap-3"><h2 className="text-xl">{title}</h2>{action}</div>{children}</section>;
}
export function Row({ title, text, right, sub, onClick, to, icon: Icon, muted }: { title: ReactNode; text?: ReactNode; right?: ReactNode; sub?: ReactNode; onClick?: () => void; to?: string; icon?: LucideIcon; muted?: boolean }) {
  const inner = (
    <>
      {Icon && <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-maiz-2 text-hoja"><Icon size={24} /></span>}
      <span className={cx('min-w-0 flex-1 text-left', muted && 'opacity-55')}><span className="block leading-snug font-semibold break-words">{title}</span>{text && <span className="block text-[.95rem] leading-snug text-tinta-2">{text}</span>}</span>
      {(right || sub) && <span className={cx('shrink-0 text-right', muted && 'opacity-55')}><span className="cifra block font-bold">{right}</span>{sub && <span className="block text-sm text-tinta-2">{sub}</span>}</span>}
      {(onClick || to) && <ChevronRight size={20} className="shrink-0 text-tinta-2" />}
    </>
  );
  const cls = 'flex min-h-16 w-full items-center gap-3 px-4 py-3';
  return to ? <Link to={to} className={cls}>{inner}</Link> : onClick ? <button type="button" onClick={onClick} className={cls}>{inner}</button> : <div className={cls}>{inner}</div>;
}
export const List = ({ children }: { children: ReactNode }) => <div className="divide-y divide-linea overflow-hidden rounded-3xl border border-linea bg-white">{children}</div>;
export const Tag = ({ tone = 'gris', children }: { tone?: 'gris' | 'hoja' | 'maiz' | 'papaya' | 'tomate'; children: ReactNode }) => (
  <span className={cx('inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap', { gris: 'bg-fondo text-tinta-2', hoja: 'bg-hoja-3 text-hoja', maiz: 'bg-maiz-2 text-tinta', papaya: 'bg-papaya-2 text-papaya', tomate: 'bg-tomate-2 text-tomate' }[tone])}>{children}</span>
);
export const Empty = ({ children, action }: { children: ReactNode; action?: ReactNode }) => <div className="rounded-3xl border-2 border-dashed border-linea px-5 py-8 text-center text-lg text-tinta-2">{children}{action && <div className="mt-4">{action}</div>}</div>;
export const Notice = ({ tone = 'maiz', children }: { tone?: 'maiz' | 'tomate' | 'hoja'; children: ReactNode }) => <div className={cx('rounded-2xl px-4 py-3 leading-snug', { maiz: 'bg-maiz-2', tomate: 'bg-tomate-2 text-tomate', hoja: 'bg-hoja-3 text-hoja' }[tone])}>{children}</div>;
export function Load<T>({ q, children }: { q: UseQueryResult<T, ApiError>; children: (d: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <Empty action={<Button tone="suave" onClick={() => q.refetch()}>Intentar otra vez</Button>}>{q.error.message}</Empty>;
  return <div className="grid place-items-center py-16 text-hoja" aria-label="Cargando"><LoaderCircle size={36} className="animate-spin" /></div>;
}
export const Line = ({ label, value, strong, minus }: { label: ReactNode; value: ReactNode; strong?: boolean; minus?: boolean }) => (
  <div className={cx('flex items-baseline justify-between gap-4 py-1.5', strong && 'text-xl font-bold')}><span className={strong ? '' : 'text-tinta-2'}>{label}</span><span className={cx('cifra shrink-0 font-semibold', minus && 'text-tomate')}>{value}</span></div>
);

// ───────────── Formularios ─────────────
const BOX = 'w-full rounded-2xl border-2 border-linea bg-white px-4 text-lg outline-none focus:border-hoja-2';
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="mb-4 block"><span className="mb-1.5 block font-semibold">{label}</span>{children}{hint && <span className="mt-1 block text-[.95rem] text-tinta-2">{hint}</span>}</label>;
}
type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & { value: string; onChange: (v: string) => void };
export const Text = ({ value, onChange, className, ...p }: InputProps) => <input {...p} value={value} onChange={(e) => onChange(e.target.value)} className={cx(BOX, 'min-h-14', className)} />;
export const Area = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) => <textarea rows={2} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cx(BOX, 'py-3')} />;
const number = (v: string, places: number) => {
  const s = v.replace(',', '.').replace(/[^\d.]/g, '');
  const [a, ...b] = s.split('.');
  return b.length ? `${a || '0'}.${b.join('').slice(0, places)}` : a;
};
/** Al tocar un número ya escrito se marca todo, para reemplazarlo sin borrarlo antes. */
const selectAll = (e: { currentTarget: HTMLInputElement }) => { const el = e.currentTarget; if (el.value) setTimeout(() => el.select(), 0); };
export function Money({ value, onChange, big, ...p }: InputProps & { big?: boolean }) {
  return (
    <span className="relative block">
      <span className={cx('absolute top-1/2 left-4 -translate-y-1/2 font-bold text-tinta-2', big ? 'text-3xl' : 'text-lg')}>$</span>
      <input placeholder="0.00" {...p} inputMode="decimal" autoComplete="off" value={value} onFocus={selectAll} onChange={(e) => onChange(number(e.target.value, 2))} className={cx(BOX, 'cifra', big ? 'min-h-18 pl-11 text-3xl font-bold' : 'min-h-14 pl-9')} />
      {big && value && <button type="button" aria-label="Borrar" onClick={() => onChange('')} className="absolute top-1/2 right-2 grid size-12 -translate-y-1/2 place-items-center text-tinta-2"><Delete /></button>}
    </span>
  );
}
export const Qty = ({ value, onChange, className, ...p }: InputProps) => <input placeholder="0" {...p} inputMode="decimal" autoComplete="off" value={value} onFocus={selectAll} onChange={(e) => onChange(number(e.target.value, 3))} className={cx(BOX, 'cifra min-h-14', className)} />;
export const Select = ({ value, onChange, children, className, ...p }: { value: string | number; onChange: (v: string) => void; children: ReactNode; className?: string; 'aria-label'?: string }) => <select {...p} value={value} onChange={(e) => onChange(e.target.value)} className={cx(BOX, 'min-h-14 pr-2', className)}>{children}</select>;
export const DateInput = ({ value, onChange, min }: { value: string; onChange: (v: string) => void; min?: string }) => <input type="date" value={value} min={min} onChange={(e) => onChange(e.target.value)} className={cx(BOX, 'min-h-14')} />;
export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-14 w-full items-center justify-between gap-4 py-2 text-left">
      <span><span className="block font-semibold">{label}</span>{hint && <span className="block text-[.95rem] text-tinta-2">{hint}</span>}</span>
      <span className={cx('flex h-8 w-14 shrink-0 rounded-full p-1 transition', on ? 'justify-end bg-hoja-2' : 'bg-tinta-2/40')}><span className="size-6 rounded-full bg-white" /></span>
    </button>
  );
}
export function Choice<T extends string | number>({ value, onChange, options, cols = 2 }: { value: T | null; onChange: (v: T) => void; options: { value: T; label: string; hint?: string; icon?: LucideIcon }[]; cols?: 1 | 2 | 3 }) {
  return (
    <div role="group" className={cx('grid gap-2.5', { 1: '', 2: 'grid-cols-2', 3: 'grid-cols-3' }[cols])}>
      {options.map(({ value: v, label, hint, icon: Icon }) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}
          className={cx('flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl border-2 px-2 py-2.5 text-center leading-tight font-semibold', v === value ? 'border-hoja bg-hoja-3 text-hoja' : 'border-linea bg-white')}>
          {Icon && <Icon size={26} />}{label}{hint && <span className="text-sm font-normal text-tinta-2">{hint}</span>}
        </button>
      ))}
    </div>
  );
}
export function Stepper({ value, onChange, min = 0, label }: { value: number; onChange: (n: number) => void; min?: number; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={`Quitar ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)} className="grid size-14 place-items-center rounded-2xl bg-maiz-2 disabled:opacity-40"><Minus /></button>
      <input aria-label={`Cantidad de ${label}`} inputMode="numeric" value={value || ''} placeholder="0" onChange={(e) => onChange(Math.min(9999, Number(e.target.value.replace(/\D/g, ''))))} className={cx(BOX, 'cifra h-14 min-w-0 flex-1 px-1 text-center text-2xl font-bold')} />
      <button type="button" aria-label={`Agregar ${label}`} onClick={() => onChange(value + 1)} className="grid size-14 place-items-center rounded-2xl bg-maiz"><Plus /></button>
    </div>
  );
}
export function SearchBox({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  return <span className="relative mb-3 block"><Search className="absolute top-1/2 left-4 -translate-y-1/2 text-tinta-2" size={22} /><input type="search" autoFocus={autoFocus} aria-label={placeholder} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cx(BOX, 'min-h-14 pl-12')} /></span>;
}
export function MethodPicker({ value, onChange }: { value: number | null; onChange: (id: number) => void }) {
  const methods = (useLists()?.methods ?? []).filter((m) => m.active);
  return <Choice value={value} onChange={onChange} options={methods.map((m) => ({ value: m.id, label: m.name, icon: methodIcon(m) }))} />;
}
import { Banknote, Landmark, Wallet } from 'lucide-react';
export const methodIcon = (m: Pick<Method, 'kind'>) => ({ cash: Banknote, bank: Landmark, other: Wallet })[m.kind];

// ───────────── Fechas de los filtros ─────────────
export interface Range { from: string; to: string }
export function useRange(initial: 'hoy' | 'mes' = 'hoy') { const t = today(); return useState<Range>(initial === 'hoy' ? { from: t, to: t } : { from: `${t.slice(0, 8)}01`, to: t }); }
const showChip = (el: HTMLElement | null) => { const box = el?.parentElement; if (el && box && el.offsetLeft + el.offsetWidth > box.offsetLeft + box.clientWidth) box.scrollLeft = el.offsetLeft - box.offsetLeft - (box.clientWidth - el.offsetWidth) / 2; };
export function RangePicker({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const t = today(), monday = addDays(t, -((new Date(`${t}T12:00:00Z`).getUTCDay() + 6) % 7));
  const lastMonthEnd = addDays(`${t.slice(0, 8)}01`, -1);
  const presets: [string, Range][] = [['Hoy', { from: t, to: t }], ['Ayer', { from: addDays(t, -1), to: addDays(t, -1) }], ['Esta semana', { from: monday, to: t }], ['Este mes', { from: `${t.slice(0, 8)}01`, to: t }], ['Mes pasado', { from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd }]];
  const match = presets.find(([, r]) => r.from === value.from && r.to === value.to)?.[0];
  const [custom, setCustom] = useState(!match);
  const chip = (on: boolean) => cx('min-h-12 shrink-0 rounded-full border-2 px-4 font-semibold whitespace-nowrap', on ? 'border-hoja bg-hoja text-white' : 'border-linea bg-white');
  return (
    <div className="mb-4">
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {presets.map(([n, r]) => <button key={n} type="button" ref={!custom && match === n ? showChip : undefined} aria-pressed={!custom && match === n} onClick={() => { setCustom(false); onChange(r); }} className={chip(!custom && match === n)}>{n}</button>)}
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={chip(custom)}>Elegir fechas</button>
      </div>
      {custom && (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Field label="Desde"><DateInput value={value.from} onChange={(from) => from && onChange({ from, to: from > value.to ? from : value.to })} /></Field>
          <Field label="Hasta"><DateInput value={value.to} min={value.from} onChange={(to) => to && onChange({ from: to < value.from ? to : value.from, to })} /></Field>
        </div>
      )}
    </div>
  );
}
/** Barras horizontales de un solo color, con el valor escrito al lado. */
export function Bars({ rows, money = true }: { rows: { label: string; value: number }[]; money?: boolean }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0.01);
  return (
    <div className="grid gap-2.5">
      {rows.map((r, i) => (
        <div key={i} title={`${r.label}: ${money ? usd(r.value) : r.value}`}>
          <div className="mb-1 flex justify-between gap-3 leading-tight"><span className="min-w-0 truncate">{r.label}</span><span className="cifra shrink-0 font-semibold">{money ? usd(r.value) : r.value}</span></div>
          <div className="h-3 rounded-r bg-fondo"><div className={cx('h-3 rounded-r', r.value < 0 ? 'bg-tomate' : 'bg-hoja-2')} style={{ width: `${Math.max(r.value ? 1.5 : 0, (Math.abs(r.value) / max) * 100)}%` }} /></div>
        </div>
      ))}
    </div>
  );
}
export const useToggle = (v = false) => { const [on, set] = useState(v); return [on, useCallback(() => set((x) => !x), []), set] as const; };
