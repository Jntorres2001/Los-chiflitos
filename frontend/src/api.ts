import { useCallback, useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useUi } from './ui';

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public details?: any) { super(message); }
}
async function call(method: string, path: string, body?: unknown, key?: string) {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
    });
  } catch { throw new ApiError('No hay internet. Revisa la conexión e intenta otra vez.', 0, 'offline'); }
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    if (res.status === 401 && data?.code === 'no_session') client.invalidateQueries({ queryKey: ['/auth/status'] });
    throw new ApiError(data?.error ?? 'El sistema no responde. Intenta otra vez en un momento.', res.status, data?.code ?? 'error', data?.details);
  }
  return data;
}
export const client = new QueryClient({
  defaultOptions: { queries: { queryFn: ({ queryKey }) => call('GET', String(queryKey[0])), staleTime: 5_000, retry: (n, e) => n < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) } },
});
export const useGet = <T = any>(path: string | null) => useQuery<T, ApiError>({ queryKey: [path], enabled: path !== null });
export const authPost = (path: string, body: unknown) => call('POST', `/auth${path}`, body);

const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

/**
 * Envía una operación. Si se va la señal y la persona vuelve a intentar con los mismos datos,
 * usa la misma clave, y el servidor no la registra dos veces.
 * Devuelve la respuesta, o null si no se guardó (el aviso ya se mostró).
 */
export function useSend() {
  const ui = useUi(), go = useNavigate();
  const [busy, setBusy] = useState(false);
  const state = useRef<{ running: boolean; sig: string; key: string }>({ running: false, sig: '', key: '' });
  const send = useCallback(async <T = any>(path: string, body: Record<string, unknown> | null, o: { method?: 'POST' | 'PUT'; done?: string } = {}): Promise<T | null> => {
    const s = state.current;
    if (s.running) return null;
    s.running = true;
    setBusy(true);
    const attempt = async (payload: Record<string, unknown> | null): Promise<T | null> => {
      const sig = `${path}${JSON.stringify(payload)}`;
      if (s.sig !== sig) { s.sig = sig; s.key = uuid(); }
      try {
        const r = await call(o.method ?? 'POST', path, payload, s.key);
        s.sig = '';
        await client.invalidateQueries();
        if (o.done) ui.toast(o.done);
        return r;
      } catch (e) {
        const err = e as ApiError;
        if (err.code === 'low_stock') {
          const yes = await ui.ask({ title: 'Parece que no alcanza', text: `${err.details.missing.join('. ')}. Si lo tienes a la mano, puedes seguir y corregir el inventario después.`, yes: 'Seguir igual', no: 'Volver' });
          return yes ? attempt({ ...payload, confirmLowStock: true }) : null;
        }
        if (err.code === 'cash_closed') {
          if (await ui.ask({ title: 'La caja está cerrada', text: 'Para recibir o sacar efectivo hay que abrir la caja del día.', yes: 'Ir a abrir la caja', no: 'Volver' })) go('/caja');
          return null;
        }
        if (err.code === 'price_changed') client.invalidateQueries();
        await ui.ask({ title: err.code === 'offline' ? 'Sin internet' : 'No se guardó', text: err.message, yes: 'Entendido', no: null });
        return null;
      }
    };
    try { return await attempt(body); } finally { s.running = false; setBusy(false); }
  }, [ui, go]);
  return { send, busy };
}

export interface Me { id: number; username: string; name: string; role: 'admin' | 'seller'; permissions: string[] }
export interface Status { needsSetup: boolean; needsCode: boolean; businessName: string; user: Me | null }
export const useStatus = () => useGet<Status>('/auth/status');
export function useMe() {
  const me = useStatus().data!.user!;
  return { ...me, can: (p: string) => me.permissions.includes(p) };
}
export interface Unit { id: number; code: string; name: string; dimension: string; factor: string }
export interface Method { id: number; name: string; kind: 'cash' | 'bank' | 'other'; active: boolean }
export interface Named { id: number; name: string; active: boolean; kind?: string }
export interface Lists { units: Unit[]; methods: Method[]; categories: Named[]; expenseCategories: Named[]; settings: { business_name: string; business_phone: string; sell_without_stock: boolean } }
export const useLists = () => useGet<Lists>('/lists').data;
export interface Product { id: number; name: string; category_id: number; category: string; price: string | null; description: string; stock_mode: 'batch' | 'on_demand'; stock_qty: string; active: boolean; photo: number | null; has_recipe: boolean; cost?: string | null }
export interface Ingredient { id: number; name: string; unit_id: number; unit: string; dimension: string; factor: string; active: boolean; stock: string; min_stock: string; unit_cost?: string | null; low: boolean; started: boolean }
export interface Customer { id: number; name: string; phone: string; address: string; active: boolean; balance: string; oldest_debt: string | null; due_date: string | null }
