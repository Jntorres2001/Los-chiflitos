const TZ = 'America/Guayaquil';
/** El dinero se suma en centavos enteros; los cálculos definitivos los hace el servidor. */
export const cents = (v: string | number | null | undefined) => Math.round(Number(String(v ?? 0).replace(',', '.')) * 100) || 0;
export const fromCents = (c: number) => (c / 100).toFixed(2);
export const usd = (v: string | number | null | undefined) => {
  const c = cents(v);
  return `${c < 0 ? '−' : ''}$${Math.abs(c / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
};
/** “libras” → “libra”: para “por libra” y cuando hay exactamente una. */
export const unitName = (name: string, n: string | number = 1) => Number(n) === 1 ? name.replace(/^unidades$/, 'unidad').replace(/^(\w+)s\b/, '$1') : name;
export const qty = (v: string | number | null | undefined) => String(Math.round(Number(v ?? 0) * 1000) / 1000);

const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-EC', { timeZone: TZ, ...o });
const F = { day: f({ day: 'numeric', month: 'short' }), dayYear: f({ day: 'numeric', month: 'short', year: 'numeric' }), time: f({ hour: 'numeric', minute: '2-digit', hour12: true }), long: f({ weekday: 'long', day: 'numeric', month: 'long' }) };
/** Las fechas sin hora se leen al mediodía para que no cambien de día. */
const at = (v: string) => new Date(v.length === 10 ? `${v}T12:00:00-05:00` : v);
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/** Con espacios que no se parten, para que “p. m.” no quede en dos renglones. */
export const time = (v: string) => F.time.format(at(v)).replace(/\s/g, '\u00a0');
export const longDay = (v: string) => F.long.format(at(v));
export const day = (v: string) => {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(at(v)), t = today();
  if (d === t) return 'Hoy';
  if (d === addDays(t, -1)) return 'Ayer';
  if (d === addDays(t, 1)) return 'Mañana';
  return d.slice(0, 4) === t.slice(0, 4) ? F.day.format(at(v)) : F.dayYear.format(at(v));
};
export const when = (v: string) => `${day(v)}, ${time(v)}`;
export const fullDate = (v: string) => `${F.dayYear.format(at(v))}${v.length > 10 ? `, ${time(v)}` : ''}`;
export const clock = (hhmm: string) => time(`2000-01-01T${hhmm}:00-05:00`);
export const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** 0991234567 → 593991234567, como lo pide WhatsApp. */
export const waPhone = (p?: string | null) => { const n = (p ?? '').replace(/\D/g, ''); return n.length === 10 && n[0] === '0' ? `593${n.slice(1)}` : n.length >= 11 ? n : ''; };
