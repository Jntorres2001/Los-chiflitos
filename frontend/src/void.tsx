import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useMe, useSend } from './api';
import { Area, Button, Field, Sheet } from './ui';

/** Anular con motivo. La operación queda en el historial. */
export function VoidButton({ entity, id, label = 'Anular', what, onDone }: { entity: string; id: number; label?: string; what: string; onDone?: () => void }) {
  const { can } = useMe();
  const { send, busy } = useSend();
  const [open, setOpen] = useState(false), [reason, setReason] = useState('');
  if (!can('sales.void')) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send('/void', { entity, id, reason }, { done: 'Quedó anulado' })) { setOpen(false); onDone?.(); }
  };
  return (
    <>
      <Button tone="suave" icon={Undo2} className="mt-4 text-tomate" onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Sheet title={`¿Anular ${what}?`} onClose={() => setOpen(false)}>
          <p className="mb-4 text-tinta-2">Se deshacen el dinero y el inventario. No se borra: queda en el historial como anulada.</p>
          <form onSubmit={save}>
            <Field label="¿Por qué la anulas?"><Area value={reason} onChange={setReason} placeholder="Me equivoqué de cantidad…" /></Field>
            <Button type="submit" tone="tomate" busy={busy} disabled={reason.trim().length < 3}>Sí, anular</Button>
          </form>
        </Sheet>
      )}
    </>
  );
}
