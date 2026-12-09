import { useEffect, useState } from 'react';
import { supabase } from './supabase';

const ALIAS_PATTERN = /^[a-z0-9][a-z0-9.-]{4,38}[a-z0-9]$/;

export function usePaymentDestination() {
  const [destination, setDestination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function refresh() {
    const result = await supabase.from('payment_destination').select('alias').eq('id', 1).maybeSingle();
    if (result.error) setError('No se pudo consultar la cuenta de pagos.');
    else { setError(''); setDestination(result.data?.alias || null); }
    setLoading(false);
  }
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => clearInterval(timer);
  }, []);
  return { destination, loading, error, refresh };
}

export function PaymentDestinationGate({ children, admin = false }) {
  const { destination, loading, error, refresh } = usePaymentDestination();
  const [alias, setAlias] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  useEffect(() => {
    if (!admin) return;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data?.user) return;
      const { data: profile } = await supabase.from('profiles').select('role,active,approval_status').eq('id', data.user.id).maybeSingle();
      setIsSuperAdmin(profile?.role === 'super_admin' && profile.active === true && profile.approval_status === 'approved');
    });
  }, [admin]);
  useEffect(() => { setAlias(destination || ''); }, [destination]);

  async function save(event) {
    event.preventDefault();
    const clean = alias.trim().toLowerCase();
    if (!ALIAS_PATTERN.test(clean)) { setMessage('Ingresá un alias válido (6 a 40 caracteres, letras, números, puntos o guiones).'); return; }
    if (!window.confirm(`Confirmá que el dinero debe enviarse a este alias:\n\n${clean}\n\nVerificá el titular en tu banco antes de guardar.`)) return;
    setSaving(true); setMessage('');
    const { error: saveError } = await supabase.from('payment_destination').upsert({ id: 1, alias: clean }, { onConflict: 'id' });
    setSaving(false);
    if (saveError) setMessage('No se pudo guardar el alias. Comprobá que ingresaste como administrador general.');
    else { setMessage('✓ Alias guardado. Los pagos ya están habilitados.'); await refresh(); }
  }

  if (loading) return <section className="card" role="status">Consultando la cuenta de pagos…</section>;
  if (error) return <section className="card" role="alert">{error}</section>;
  return <>
    {admin && isSuperAdmin && <section className="card payment-destination-config">
      <h2>Cuenta de destino de los pagos</h2>
      <p>Ingresá el alias a donde se dirigirá el dinero. Verificá el titular en tu banco antes de guardarlo.</p>
      <form onSubmit={save}>
        <label htmlFor="jnn-payment-alias">Alias de la cuenta receptora</label>
        <input id="jnn-payment-alias" value={alias} onChange={e => setAlias(e.target.value)} autoComplete="off" required placeholder="Ingresá el alias" />
        <button type="submit" disabled={saving || alias.trim().toLowerCase() === destination}>{saving ? 'Guardando…' : destination ? 'Cambiar alias' : 'Guardar y habilitar pagos'}</button>
      </form>
      {destination && <p>Alias activo: <strong>{destination}</strong></p>}
      {message && <p role="status">{message}</p>}
    </section>}
    {destination ? children({ alias: destination }) : <section className="card" role="status">Los pagos se habilitarán cuando el administrador general ingrese el alias de la cuenta receptora.</section>}
  </>;
}
