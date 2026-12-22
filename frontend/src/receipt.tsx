import { Printer, Share2 } from 'lucide-react';
import { useLists } from './api';
import { fullDate, qty, usd, waPhone } from './format';
import { Button, useUi } from './ui';

export interface Ticket { title: string; number?: string; date: string; who?: string | null; phone?: string | null; rows: [string, string][]; totals: [string, string][]; by?: string; voided?: boolean; foot?: string }

export const saleTicket = (s: any): Ticket => {
  const paidLater = s.debt_original ? Number(s.debt_original) - Number(s.debt) : 0;
  return {
    title: 'Comprobante de venta', number: `#${s.id}`, date: s.created_at, who: s.customer_name || s.label || null, phone: s.customer_phone, by: s.user_name, voided: s.status === 'voided',
    rows: s.items.map((i: any) => [`${qty(i.qty)} × ${i.name}`, usd(Number(i.qty) * Number(i.unit_price))]),
    totals: [
      ...(Number(s.discount) > 0 ? [['Descuento', `−${usd(s.discount)}`] as [string, string]] : []),
      ['TOTAL', usd(s.total)],
      ...s.payments.filter((p: any) => p.status === 'confirmed').map((p: any) => [`${p.advance ? 'Anticipo' : 'Pagó'} (${p.method})`, usd(p.amount)] as [string, string]),
      ...(paidLater > 0 ? [['Abonó después', usd(paidLater)] as [string, string]] : []),
      ...(Number(s.debt) > 0 ? [['QUEDA DEBIENDO', usd(s.debt)] as [string, string]] : []),
      ...(s.customer_balance && Number(s.customer_balance) > Number(s.debt ?? 0) ? [['Total de su cuenta', usd(s.customer_balance)] as [string, string]] : []),
    ],
  };
};
export const paymentTicket = (p: any): Ticket => ({
  title: 'Comprobante de abono', number: `#${p.id}`, date: p.created_at, who: p.customer_name, phone: p.customer_phone, by: p.user_name, voided: p.status === 'voided',
  rows: [['Debía', usd(Number(p.balance_after) + Number(p.amount))]], totals: [[`Abonó (${p.method})`, usd(p.amount)], ['LE FALTA', usd(p.balance_after)]], foot: Number(p.balance_after) === 0 ? '¡Cuenta pagada!' : undefined,
});

export function TicketView({ t }: { t: Ticket }) {
  const settings = useLists()?.settings;
  const ui = useUi();
  const name = settings?.business_name ?? 'Cafetería Los Chiflitos';
  const text = [`*${name}*`, `${t.title} ${t.number ?? ''}`.trim(), fullDate(t.date), t.who ? `Cliente: ${t.who}` : '', t.voided ? '*ANULADO*' : '', '', ...t.rows.map(([a, b]) => `${a}  ${b}`), '', ...t.totals.map(([a, b]) => `${a}: ${b}`), t.foot ?? '', '¡Gracias!'].filter((l, i, a) => l || a[i - 1]).join('\n');
  const share = async () => {
    const wa = waPhone(t.phone);
    if (!wa && navigator.share) { await navigator.share({ text }).catch(() => {}); return; }
    if (!window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank')) {
      await navigator.clipboard?.writeText(text).then(() => ui.toast('Comprobante copiado'), () => {});
    }
  };
  return (
    <>
      <div className="recibo mx-auto max-w-sm rounded-3xl border border-linea bg-white p-5">
        <div className="border-b-2 border-dashed border-linea pb-3 text-center">
          <img src="/icono.svg" alt="" className="mx-auto mb-1 size-12" />
          <div className="font-display text-lg font-bold">{name}</div>
          {settings?.business_phone && <div className="text-sm text-tinta-2">{settings.business_phone}</div>}
          <div className="mt-1 font-semibold">{t.title} {t.number}</div>
          <div className="text-sm text-tinta-2">{fullDate(t.date)}</div>
          {t.voided && <div className="mt-1 text-lg font-bold text-tomate">ANULADO</div>}
        </div>
        {t.who && <div className="pt-3">Cliente: <b>{t.who}</b></div>}
        <div className="border-b-2 border-dashed border-linea py-3">{t.rows.map(([a, b], i) => <div key={i} className="flex justify-between gap-3 py-0.5"><span>{a}</span><span className="cifra">{b}</span></div>)}</div>
        <div className="pt-3">{t.totals.map(([a, b], i) => <div key={i} className={`flex justify-between gap-3 py-0.5 ${a === a.toUpperCase() ? 'text-lg font-bold' : ''}`}><span>{a}</span><span className="cifra">{b}</span></div>)}</div>
        {t.foot && <div className="pt-3 text-center font-semibold">{t.foot}</div>}
        {t.by && <div className="pt-3 text-center text-sm text-tinta-2">Atendió: {t.by}</div>}
      </div>
      <div className="no-print mx-auto mt-4 grid max-w-sm grid-cols-2 gap-3">
        <Button tone="suave" icon={Share2} onClick={share}>Compartir</Button>
        <Button tone="suave" icon={Printer} onClick={() => window.print()}>Imprimir</Button>
      </div>
    </>
  );
}
