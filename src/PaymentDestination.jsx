import { useEffect, useState } from 'react';
import { supabase } from './supabase';

const ALIAS_PATTERN = /^[a-z0-9][a-z0-9.-]{4,38}[a-z0-9]$/;

export function usePaymentDestination() {
  const [destination, setDestination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  async function refresh() {
    const result = await supabase.from('payment_destination').select('alias,starts_on,ends_on').eq('id', 1).maybeSingle();
    if (result.error) setError('No se pudo consultar la cuenta de pagos.');
    else {
      setError('');
      setDestination(previous => {
        const next = result.data || null;
        return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
      });
    }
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
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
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
  useEffect(() => {
    setAlias(destination?.alias || '');
    setStartsOn(destination?.starts_on || '');
    setEndsOn(destination?.ends_on || '');
  }, [destination]);

  async function save(event) {
    event.preventDefault();
    const clean = alias.trim().toLowerCase();
    if (!ALIAS_PATTERN.test(clean)) { setMessage('Ingresá un alias válido (6 a 40 caracteres, letras, números, puntos o guiones).'); return; }
    const lastDay = endsOn && new Date(`${endsOn}T12:00:00`).getDate() === new Date(Number(endsOn.slice(0, 4)), Number(endsOn.slice(5, 7)), 0).getDate();
    if (!startsOn || !endsOn || startsOn.slice(-2) !== '01' || !lastDay || startsOn > endsOn) {
      setMessage('Elegí el día 1 del mes de inicio y el último día del mes de cierre. La fecha de cierre debe ser posterior al inicio.'); return;
    }
    if (!window.confirm(`Confirmá el alias ${clean} y el período de cobro del ${startsOn} al ${endsOn}. Verificá el titular en tu banco antes de guardar.`)) return;
    setSaving(true); setMessage('');
    const { error: saveError } = await supabase.from('payment_destination').upsert({ id: 1, alias: clean, starts_on: startsOn, ends_on: endsOn }, { onConflict: 'id' });
    setSaving(false);
    if (saveError) setMessage('No se pudo guardar el alias. Comprobá que ingresaste como administrador general.');
    else { setMessage('✓ Alias y período de cobro guardados.'); await refresh(); }
  }

  if (loading) return <section className="card" role="status">Consultando la cuenta de pagos…</section>;
  if (error) return <section className="card" role="alert">{error}</section>;
  return <>
    {admin && isSuperAdmin && <section className="card payment-destination-config" aria-labelledby="jnn-payment-title">
      <div className="payment-destination-hero">
        <span className="payment-destination-icon" aria-hidden="true">💳</span>
        <div><span className="payment-destination-eyebrow">CONFIGURACIÓN DEL CLUB</span><h2 id="jnn-payment-title">Pagos</h2><p>Definí la cuenta receptora y los meses que se van a cobrar.</p></div>
      </div>
      <div className="payment-destination-intro">Ingresá el alias oficial y elegí el primer y el último mes del período. Antes de guardar, comprobá en tu banco a nombre de quién figura el alias.</div>
      <form onSubmit={save}>
        <div className="payment-destination-field"><label htmlFor="jnn-payment-alias">Alias de la cuenta receptora</label><input id="jnn-payment-alias" value={alias} onChange={e => setAlias(e.target.value)} autoComplete="off" required placeholder="Ej.: junin.voley" /><small>Este es el dato que verán las jugadoras para transferir.</small></div>
        <div className="payment-destination-dates">
          <div className="payment-destination-field"><label htmlFor="jnn-payment-start">Cobrar desde</label><input id="jnn-payment-start" type="date" value={startsOn} onChange={e => setStartsOn(e.target.value)} required /><small>Elegí el día 1 del primer mes.</small></div>
          <div className="payment-destination-field"><label htmlFor="jnn-payment-end">Cobrar hasta</label><input id="jnn-payment-end" type="date" value={endsOn} onChange={e => setEndsOn(e.target.value)} required /><small>Elegí el último día del último mes.</small></div>
        </div>
        <button type="submit" disabled={saving || (alias.trim().toLowerCase() === destination?.alias && startsOn === destination?.starts_on && endsOn === destination?.ends_on)}>{saving ? 'Guardando…' : 'Guardar configuración de pagos'}</button>
      </form>
      {destination?.alias && <div className="payment-destination-active"><span>✓ Configuración actual</span><strong>{destination.alias}</strong>{destination.starts_on && destination.ends_on && <small>Del {destination.starts_on} al {destination.ends_on}</small>}</div>}
      {message && <p className="payment-destination-message" role="status">{message}</p>}
    </section>}
    {destination?.alias && destination.starts_on && destination.ends_on ? children(destination) : <section className="payment-destination-pending" role="status"><span aria-hidden="true">ℹ️</span><div><strong>Pagos aún no habilitados</strong><p>Completá el alias y las fechas para activar el panel de cuotas, comprobantes y resúmenes.</p></div></section>}
  </>;
}
