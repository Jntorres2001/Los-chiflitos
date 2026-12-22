import { useState, type FormEvent, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { authPost, client } from '../api';
import { Button, Field, Notice, Text } from '../ui';

const Shell = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => (
  <div className="min-h-dvh bg-hoja px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-10">
    <div className="mx-auto max-w-md">
      <div className="mb-6 text-center text-white"><img src="/icono.svg" alt="" className="mx-auto size-28" /><h1 className="text-3xl leading-tight">{title}</h1>{text && <p className="mt-2 text-lg text-white/85">{text}</p>}</div>
      <div className="rounded-3xl bg-white p-5">{children}</div>
    </div>
  </div>
);
export function Password({ value, onChange, autoComplete }: { value: string; onChange: (v: string) => void; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return <span className="relative block"><Text type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} className="pr-14" /><button type="button" aria-label={show ? 'Ocultar contraseña' : 'Ver contraseña'} onClick={() => setShow(!show)} className="absolute top-1 right-1 grid size-12 place-items-center text-tinta-2">{show ? <EyeOff /> : <Eye />}</button></span>;
}
function useAuth(path: string) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const run = async (body: unknown) => {
    setBusy(true); setError('');
    try { await authPost(path, body); await client.resetQueries(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return { error, busy, run, setError };
}
export function Login({ name }: { name: string }) {
  const [username, setUsername] = useState(() => localStorage.getItem('usuario') ?? ''), [password, setPassword] = useState('');
  const { error, busy, run } = useAuth('/login');
  const submit = (e: FormEvent) => { e.preventDefault(); localStorage.setItem('usuario', username.trim()); run({ username, password }); };
  return (
    <Shell title={name}>
      <form onSubmit={submit}>
        <Field label="Usuario"><Text value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" /></Field>
        <Field label="Contraseña"><Password value={password} onChange={setPassword} autoComplete="current-password" /></Field>
        {error && <div className="mb-4" role="alert"><Notice tone="tomate">{error}</Notice></div>}
        <Button type="submit" busy={busy}>Entrar</Button>
      </form>
    </Shell>
  );
}
export function Setup({ needsCode }: { needsCode: boolean }) {
  const [step, setStep] = useState(0), [code, setCode] = useState('');
  const [admin, setAdmin] = useState({ name: '', username: '', password: '' }), [seller, setSeller] = useState({ name: '', username: '', password: '' });
  const { error, busy, run, setError } = useAuth('/setup');
  const [p, set] = step === 0 ? [admin, setAdmin] as const : [seller, setSeller] as const;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 1) { run({ code, admin, seller }); return; }
    if (!admin.name.trim() || !/^[a-z0-9._-]{3,30}$/i.test(admin.username.trim()) || admin.password.length < 8) { setError('Escribe el nombre, un usuario sin espacios ni tildes y una contraseña de 8 letras o números'); return; }
    setError(''); setStep(1);
  };
  return (
    <Shell title={step === 0 ? '¡Empecemos!' : 'Ahora, quien vende'} text={step === 0 ? 'Crea el usuario de la administradora. Ella puede ver y cambiar todo.' : 'Esta persona registra ventas, fiados y abonos.'}>
      <form onSubmit={submit} key={step}>
        {step === 0 && needsCode && <Field label="Código de instalación" hint="Es el que se puso al instalar el sistema (SETUP_CODE)."><Text value={code} onChange={setCode} autoComplete="off" /></Field>}
        <Field label="Nombre"><Text value={p.name} onChange={(name) => set({ ...p, name })} autoComplete="off" /></Field>
        <Field label="Usuario para entrar" hint="Una sola palabra, sin tildes. Por ejemplo: jennifer"><Text value={p.username} onChange={(username) => set({ ...p, username })} autoCapitalize="none" autoComplete="off" /></Field>
        <Field label="Contraseña" hint="Al menos 8 letras o números."><Password value={p.password} onChange={(password) => set({ ...p, password })} autoComplete="new-password" /></Field>
        {error && <div className="mb-4" role="alert"><Notice tone="tomate">{error}</Notice></div>}
        <Button type="submit" busy={busy}>{step === 0 ? 'Continuar' : 'Crear los usuarios'}</Button>
        {step === 1 && <Button tone="plano" onClick={() => setStep(0)}>Volver</Button>}
      </form>
    </Shell>
  );
}
