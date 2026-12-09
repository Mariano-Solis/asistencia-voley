import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createClient } from '@supabase/supabase-js'
import { attendanceCsv, attendanceFilename, legacyTrainingSession, playersCsv, playersFilename } from './exportAttendance.js'
import { brandColors } from './brand.js'
import { PlayerManager } from './PlayerManager.jsx'
import { downloadCategorySummary } from './categoryWorkbook.js'
import QuickTacticalBoard from '../QuickTacticalBoard.jsx'
import { ProfessorCategoryPermissions } from './ProfessorCategoryPermissions.jsx'
import { CategoryManager } from './CategoryManager.jsx'
import { AttendanceHistory } from './AttendanceHistory.jsx'
import { AdvancedAttendance } from './AdvancedAttendance.jsx'
import { CourtTrackFinder } from './CourtTrackFinder.jsx'
import { IdentityEditor } from './IdentityEditor.jsx'
import juninIdentity from './junin-identity.png'
import { JuninStandings } from './JuninStandings.jsx'
import { IsolationProbe } from './IsolationProbe.jsx'
import { authErrorMessage } from './authMessages.js'
import { pilotAuthRedirect } from './authRedirect.js'
import { matchingActiveMembership, unavailableAccountMessage, usableAccountStatus } from './accountAccess.js'
import { categoryPermission } from './categoryAccess.js'
import { licenseCanIssueCode, licenseDisplayStatus } from './licenseDisplay.js'
import { performClubAction } from './actionFlow.js'
import './pilot.css'

// Deliberately independent of src/supabase.js (San Martín redirects and auth overrides).
const url = import.meta.env.VITE_PILOT_SUPABASE_URL
const key = import.meta.env.VITE_PILOT_SUPABASE_ANON_KEY
// Enable only after migrations 012–014 have been applied and checked on the isolated
// commercial project. Existing Preview remains compatible with older schema.
const playerParityEnabled = import.meta.env.VITE_PILOT_PLAYER_PARITY === '1'
// Requires migration 016 plus real permission/isolation checks before Preview.
const advancedAttendanceEnabled = import.meta.env.VITE_PILOT_ADVANCED_ATTENDANCE === '1'
const client = url && key && /^https:\/\//.test(url) ? createClient(url, key) : null
const emailOf = value => String(value || '').trim().toLowerCase()

function Pilot() {
  const [session, setSession] = useState(null)
  const [checking, setChecking] = useState(true)
  const [contextLoading, setContextLoading] = useState(false)
  const [recovery, setRecovery] = useState(false)
  const [accountStatus, setAccountStatus] = useState(null)
  const [membership, setMembership] = useState(null)
  const [institution, setInstitution] = useState(null)
  const [logoSrc, setLogoSrc] = useState('')
  const [isOwner, setIsOwner] = useState(false)
  const [ownerInstitutions, setOwnerInstitutions] = useState([])
  const [ownerLicenses, setOwnerLicenses] = useState([])
  const [ownerEvents, setOwnerEvents] = useState({})
  const [issuedCode, setIssuedCode] = useState('')
  const [categories, setCategories] = useState([])
  const [players, setPlayers] = useState([])
  const [professors, setProfessors] = useState([])
  const [professorPermissions, setProfessorPermissions] = useState([])
  const [sessions, setSessions] = useState([])
  const [attendance, setAttendance] = useState([])
  const [loadedInstitutionId, setLoadedInstitutionId] = useState(null)
  const [dataLoadError, setDataLoadError] = useState(false)
  const [section, setSection] = useState('asistencia')
  const [boardOpen, setBoardOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const actionRunning = useRef(false)
  const dataGeneration = useRef(0)
  const [category, setCategory] = useState('')
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }))

  useEffect(() => {
    if (!client) return
    let active = true
    client.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) showError(error)
      setSession(data?.session || null)
      setChecking(false)
    })
    const { data: { subscription } } = client.auth.onAuthStateChange((event, current) => {
      if (!active) return
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      if (event === 'SIGNED_OUT') setRecovery(false)
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'PASSWORD_RECOVERY') setMessage('')
      setSession(current)
      setChecking(false)
    })
    const onFocus = () => { if (active) client.auth.getSession().then(({ data }) => { if (data?.session) refreshMembership().catch(showError) }) }
    window.addEventListener('focus', onFocus)
    return () => { active = false; subscription.unsubscribe(); window.removeEventListener('focus', onFocus) }
  }, [])
  useEffect(() => {
    dataGeneration.current += 1
    setMembership(null); setInstitution(null); setAccountStatus(null); setIsOwner(false); setIssuedCode(''); setCategories([]); setPlayers([]); setProfessors([]); setProfessorPermissions([]); setSessions([]); setAttendance([]); setLoadedInstitutionId(null); setDataLoadError(false)
    if (session) {
      setContextLoading(true)
      Promise.allSettled([refreshMembership(),refreshOwner()]).then(results => {
        for (const result of results) if (result.status === 'rejected') showError(result.reason)
        setContextLoading(false)
      })
    } else setContextLoading(false)
  }, [session?.access_token])
  useEffect(() => {
    dataGeneration.current += 1
    if (institution) loadInstitutionData().catch(showError)
    return () => { dataGeneration.current += 1 }
  }, [institution?.id])
  useEffect(() => {
    let active = true
    setLogoSrc('')
    if (institution?.logo_path) client.storage.from('pilot-branding').createSignedUrl(institution.logo_path, 3600)
      .then(({ data, error }) => { if (active && !error) setLogoSrc(data.signedUrl) })
      .catch(showError)
    else if (institution?.logo_url?.startsWith('https://cdn.courtrack.com/')) setLogoSrc(institution.logo_url)
    return () => { active = false }
  }, [institution?.logo_path, institution?.logo_url])

  const showError = error => setMessage(authErrorMessage(error))
  async function query(table, fields = '*', filters = []) {
    let request = client.from(table).select(fields)
    for (const [field, value] of filters) request = request.eq(field, value)
    const { data, error } = await request
    if (error) throw error
    return data
  }
  async function refreshMembership() {
    const { data: userData, error: userError } = await client.auth.getUser()
    // A network/Auth outage is not evidence that the password or session is
    // invalid. Leave the session alone; server RLS still gates every query.
    if (userError) throw userError
    if (!userData?.user) throw new Error('No se pudo verificar la sesión. Intentá actualizar.')
    const { data: statuses, error: statusError } = await client.rpc('pilot_account_status')
    if (statusError) throw statusError
    const usable = usableAccountStatus(statuses)
    const status = usable || statuses?.[0] || null
    setAccountStatus(status)
    if (!usable) { setMembership(null); setInstitution(null); return }
    const memberships = await query('institution_memberships', 'institution_id,role,status')
    const first = matchingActiveMembership(usable,memberships)
    if (!first) { setMembership(null); setInstitution(null); return }
    const institutions = await query('institutions', '*', [['id', first.institution_id]])
    if (!institutions[0]) { setMembership(null); setInstitution(null); return }
    setMembership(first); setInstitution(institutions[0])
  }
  async function refreshOwner() {
    const { data, error } = await client.rpc('pilot_is_owner')
    if (error) throw error
    setIsOwner(data === true)
    if (data === true) {
      const [institutions, licenses] = await Promise.all([query('institutions'),query('institution_licenses')])
      setOwnerInstitutions(institutions); setOwnerLicenses(licenses)
      const events = await Promise.all(institutions.map(async institution => {
        const { data: rows, error: auditError } = await client.rpc('pilot_owner_events',{ p_institution:institution.id,p_limit:20 })
        if (auditError) throw auditError
        return [institution.id, rows]
      }))
      setOwnerEvents(Object.fromEntries(events))
    }
  }
  async function refreshData() {
    const id = institution.id
    const generation = dataGeneration.current
    const [cats, members, dates, marks, privateRows, scopeRows] = await Promise.all([
      query('categories', '*', [['institution_id', id]]),
      query('players', '*', [['institution_id', id]]),
      query('training_sessions', '*', [['institution_id', id]]),
      query('attendance', '*', [['institution_id', id]]),
      playerParityEnabled && membership?.role === 'super_admin'
        ? query('player_private_details', '*', [['institution_id', id]]) : Promise.resolve([]),
      membership?.role === 'professor' || playerParityEnabled || advancedAttendanceEnabled
        ? query('professor_category_permissions', '*', [['institution_id', id]]) : Promise.resolve([])
    ])
    const details = new Map(privateRows.map(row => [row.player_id,row]))
    let professorRows = null
    if (membership?.role === 'super_admin') {
      const { data, error } = await client.rpc('pilot_list_professors',{ p_institution: id })
      if (error) throw error
      professorRows = data
    }
    if (generation !== dataGeneration.current) return
    setCategories(cats); setPlayers(members.map(player => ({...player,...(details.get(player.id) || {})}))); setSessions(dates); setAttendance(marks); setProfessorPermissions(scopeRows)
    if (professorRows) setProfessors(professorRows)
    setLoadedInstitutionId(id)
  }
  async function loadInstitutionData() {
    const generation = dataGeneration.current
    setDataLoadError(false)
    try { await refreshData() }
    catch (error) {
      if (generation !== dataGeneration.current) return
      setDataLoadError(true); throw error
    }
  }
  async function refreshAttendance() {
    setAttendance(await query('attendance','*',[['institution_id',institution.id]]))
  }
  async function run(action, { refresh = true } = {}) {
    // A second event can arrive before React paints a disabled submit button.
    if (actionRunning.current) return
    actionRunning.current = true
    setBusy(true); setMessage('')
    try {
      const followUp = refresh === 'owner' ? refreshOwner : refresh && institution ? (refresh === 'attendance' ? refreshAttendance : refreshData) : null
      const result = await performClubAction(action, followUp)
      if (!result.refreshed) setMessage('La operación terminó, pero no se pudieron actualizar los datos. Tocá Actualizar antes de repetirla.')
    }
    catch (error) { showError(error) }
    finally { actionRunning.current = false; setBusy(false) }
  }
  async function insert(table, values) {
    const { error } = await client.from(table).insert(values)
    if (error) throw error
  }
  async function auth(event, mode) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    await run(async () => {
      const email = emailOf(data.get('email')), password = String(data.get('password'))
      // Minimum length applies to new passwords; existing Auth accounts may
      // have been created under a different policy. Let Auth verify logins.
      if (mode === 'signup' && password.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres.')
      const redirectTo = pilotAuthRedirect(location.origin, import.meta.env.VITE_PILOT_BUILD === '1')
      const result = mode === 'magic'
        ? await client.auth.signInWithOtp({ email, options: { emailRedirectTo: redirectTo, shouldCreateUser: false } })
        : mode === 'recover'
        ? await client.auth.resetPasswordForEmail(email, { redirectTo })
        : mode === 'signup'
        ? await client.auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } })
        : await client.auth.signInWithPassword({ email, password })
      if (result.error) throw result.error
      if (mode === 'signup') setMessage('Revisá tu correo y verificá la cuenta antes de iniciar sesión.')
      if (mode === 'magic') setMessage('Revisá tu correo y abrí el enlace para verificar la cuenta e ingresar. El enlace vence; no lo compartas.')
      if (mode === 'recover') setMessage('Si la cuenta existe, recibirás un enlace para recuperar el acceso.')
    })
  }
  const currentSession = legacyTrainingSession(sessions,category,date)
  const ownScopes = professorPermissions.filter(p => p.user_id === session?.user?.id)
  const canManagePlayers = categoryPermission(membership?.role,ownScopes,'edit')
  const canAttendSelected = categoryPermission(membership?.role,ownScopes,'attendance',category)
  const listedPlayers = players.filter(p => p.category_id === category && p.active).sort((a,b) => a.full_name.localeCompare(b.full_name))
  const markFor = player => attendance.find(a => a.session_id === currentSession?.id && a.player_id === player.id)?.status
  async function setMark(player, status) {
    if (!currentSession) throw new Error('Primero creá la jornada.')
    const { error } = await client.from('attendance').upsert({ institution_id: institution.id, session_id: currentSession.id, player_id: player.id, status })
    if (error) throw error
    setMessage(`Asistencia de ${player.full_name}: ${{present:'Presente',late:'Tarde',absent:'Ausente'}[status]}.`)
  }
  function exportCsv({ categoryId = '', date: filterDate = '', playerId = '', activity = '' } = {}) {
    const blob = new Blob([attendanceCsv({ attendance,sessions,categories,players,categoryId,date:filterDate,playerId,activity,includeActivity:advancedAttendanceEnabled })],{ type:'text/csv;charset=utf-8' })
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(blob); anchor.download = attendanceFilename(institution.name,filterDate || 'todas-las-fechas'); anchor.click()
    setTimeout(() => URL.revokeObjectURL(anchor.href),60000)
  }
  function exportPlayers(shown) {
    const blob = new Blob([playersCsv({ players: shown, categories, detailed: playerParityEnabled && membership?.role === 'super_admin' })], { type: 'text/csv;charset=utf-8' })
    const anchor = document.createElement('a')
    anchor.href = URL.createObjectURL(blob); anchor.download = playersFilename(institution.name); anchor.click()
    setTimeout(() => URL.revokeObjectURL(anchor.href),60000)
  }
  function exportCategoryXlsx(shown, categoryId) {
    downloadCategorySummary({institution,categories,players:shown,categoryIds:categoryId ? [categoryId] : null})
    setMessage('Resumen XLSX descargado con los jugadores visibles y los filtros actuales.')
  }

  if (!client) return <main><h1>Piloto Junín JNN</h1><p>Falta conectar una base de prueba separada. Configurá VITE_PILOT_SUPABASE_URL y VITE_PILOT_SUPABASE_ANON_KEY.</p></main>
  return <main className={institution?.slug === 'jnn' ? 'junin-app' : undefined} style={{...brandColors(institution?.slug === 'jnn' && institution?.primary_color === '#194b77' ? '#78a91c' : institution?.primary_color), '--club-secondary':institution?.secondary_color || '#e7eef5', '--club-accent':institution?.accent_color || '#0c765b', '--club-on-accent':brandColors(institution?.accent_color || '#0c765b')['--club-on-primary'], '--club-background':institution?.background_color || '#f1f5fa', '--club-surface':institution?.surface_color || '#ffffff', '--club-on-surface':brandColors(institution?.surface_color || '#ffffff')['--club-on-primary'], '--club-on-background':brandColors(institution?.background_color || '#f1f5fa')['--club-on-primary']}}>
    <header>{logoSrc ? <img className="header-crest" src={logoSrc} alt={`Escudo de ${institution.name}`} onError={event => { event.currentTarget.hidden = true }} /> : institution?.slug === 'jnn' && <span className="junin-crest" style={{backgroundImage:`url(${juninIdentity})`}} role="img" aria-label="Escudo Municipalidad de Junín" />}<div><small>{institution?.slug === 'jnn' ? 'JNN · FMV' : 'VÓLEY'}</small><h1>{institution?.slug === 'jnn' ? 'Municipalidad de Junín - Voley' : institution?.name || 'Una plataforma para tu club'}</h1><p>Gestión deportiva</p></div>
      {session && <div><p>Sesión: {session.user.email}</p><button disabled={busy} onClick={() => run(async () => { const { error } = await client.auth.signOut(); if (error) throw error }, { refresh:false })}>Cerrar sesión</button></div>}</header>
    {message && <p className="notice" role="status">{message}</p>}
    {checking || contextLoading ? <section><p>Comprobando acceso y permisos…</p></section> : recovery ? <section className="auth-card"><h2>Elegí una contraseña nueva</h2><form onSubmit={event => { event.preventDefault(); const form = event.currentTarget, password = String(new FormData(form).get('password')); run(async () => { if (password.length < 8) throw new Error('Usá una contraseña de al menos 8 caracteres.'); const { error } = await client.auth.updateUser({ password }); if (error) throw error; setRecovery(false); form.reset(); setMessage('Contraseña actualizada.') }) }}><label>Nueva contraseña<input name="password" type="password" minLength="8" autoComplete="new-password" required /></label><button disabled={busy}>Guardar contraseña</button></form></section> : !session ? <div className="grid">
      <form onSubmit={event => auth(event,'login')}><h2>Ingresar</h2><label>Correo<input name="email" type="email" required autoComplete="email"/></label><label>Contraseña<input name="password" type="password" required autoComplete="current-password"/></label><button disabled={busy}>Iniciar sesión</button></form>
      <form onSubmit={event => auth(event,'signup')}><h2>Crear cuenta</h2><p>Usá tu propio correo y contraseña. Confirmá el enlace recibido por correo.</p><label>Correo<input name="email" type="email" required autoComplete="email"/></label><label>Contraseña<input name="password" type="password" minLength="8" required autoComplete="new-password"/></label><button disabled={busy}>Registrarme</button></form>
      <form onSubmit={event => auth(event,'magic')}><h2>Acceso por correo</h2><p>Enlace de un solo uso para cuentas ya registradas. Para crear una cuenta nueva, usá «Crear cuenta».</p><label>Correo<input name="email" type="email" required autoComplete="email"/></label><button disabled={busy}>Enviar enlace de acceso</button></form>
      <form onSubmit={event => auth(event,'recover')}><h2>Recuperar acceso</h2><p>Te enviaremos un enlace si el correo está registrado.</p><label>Correo<input name="email" type="email" required autoComplete="email"/></label><button disabled={busy}>Enviar enlace</button></form>
    </div> : isOwner && !institution ? <section><h2>Propietario de plataforma</h2><p>El control de licencias y códigos se ejerce únicamente desde esta cuenta. El código aparecerá una sola vez: entregalo por un canal privado al correo designado.</p><form onSubmit={event => { event.preventDefault(); const form = event.currentTarget, data = new FormData(form); run(async () => { const { error } = await client.rpc('pilot_create_institution',{ p_slug:String(data.get('slug')).trim(),p_name:String(data.get('name')).trim() }); if (error) throw error; form.reset(); setMessage('Institución creada en estado pendiente.') }, { refresh:'owner' }) }}><h3>Agregar institución</h3><label>Identificador<input name="slug" pattern="[a-z0-9-]{2,40}" required placeholder="nuevo-club"/></label><label>Nombre<input name="name" minLength="2" maxLength="100" required/></label><button disabled={busy}>Crear institución pendiente</button></form>{ownerInstitutions.map(item => <div key={item.id}><h3>{item.name}</h3><p>Estado: {item.status} · Licencia: {licenseDisplayStatus(ownerLicenses.find(l => l.institution_id === item.id))} · Vigencia: {ownerLicenses.find(l => l.institution_id === item.id)?.expires_at ? new Date(ownerLicenses.find(l => l.institution_id === item.id).expires_at).toLocaleDateString('es-AR') : '—'}</p><form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); run(async () => { const { error } = await client.rpc('pilot_set_license',{ p_institution: item.id,p_expires: new Date(`${data.get('expires')}T23:59:59-03:00`).toISOString(),p_active: true }); if (error) throw error; setMessage('Licencia activada.') }, { refresh:'owner' }) }}><label>Vigencia hasta<input name="expires" type="date" required/></label><button disabled={busy}>Activar o renovar licencia</button></form><button disabled={busy || item.status !== 'active'} onClick={() => run(async () => { const { error } = await client.rpc('pilot_set_license',{ p_institution: item.id,p_expires: null,p_active: false }); if (error) throw error; setIssuedCode(''); setMessage('Licencia suspendida.') }, { refresh:'owner' })}>Suspender licencia</button><form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); run(async () => { const { data: code,error } = await client.rpc('pilot_issue_code',{ p_institution: item.id,p_email: emailOf(data.get('email')) }); if (error) throw error; setIssuedCode(code) }, { refresh:'owner' }) }}><label>Correo del administrador<input name="email" type="email" required/></label><button disabled={busy || item.status !== 'active' || !licenseCanIssueCode(ownerLicenses.find(l => l.institution_id === item.id))}>Emitir código personal</button></form><details><summary>Historial de operaciones ({ownerEvents[item.id]?.length || 0})</summary><ul>{(ownerEvents[item.id] || []).map((event,index) => <li key={index}>{new Date(event.created_at).toLocaleString('es-AR')} · {event.event} · {event.actor_id?.slice(0,8) || 'sistema'}</li>)}</ul></details><CourtTrackFinder institution={item} client={client} onSaved={refreshOwner} /></div>)}{issuedCode && <p className="notice">Código emitido (se muestra solo ahora): <strong>{issuedCode}</strong> <button onClick={() => setIssuedCode('')}>Ocultar</button></p>}</section>
    : accountStatus && !institution ? <section className="auth-card"><h2>Acceso institucional no disponible</h2><p>{unavailableAccountMessage(accountStatus)}</p><button onClick={() => run(refreshMembership)} disabled={busy}>Comprobar nuevamente</button></section>
    : !institution ? <section><h2>Activación institucional</h2><p>Si sos propietario de la plataforma, tu acceso se habilita mediante verificación administrativa: no necesitás un código. Si sos administrador de una institución, ingresá el código personal que te entregó el propietario. Los profesores deben esperar la habilitación de su administrador.</p><button disabled={busy} onClick={() => run(async () => { await Promise.all([refreshMembership(),refreshOwner()]) })}>Comprobar acceso nuevamente</button><form onSubmit={event => { event.preventDefault(); const code = new FormData(event.currentTarget).get('code'); run(async () => { const { error } = await client.rpc('pilot_redeem_code', { p_code: String(code).trim() }); if (error) throw error; await refreshMembership() }) }}><label>Código de activación<input name="code" required autoComplete="off"/></label><button disabled={busy}>Canjear código</button></form></section>
    : loadedInstitutionId !== institution.id ? <section><h2>Datos del club</h2><p role="status">{dataLoadError ? 'No se pudieron cargar las categorías y los jugadores. Comprobá la conexión y volvé a intentar.' : 'Cargando categorías, jugadores y asistencia…'}</p>{dataLoadError && <button disabled={busy} onClick={() => run(loadInstitutionData, { refresh:false })}>Reintentar carga</button>}</section>
    : <><nav aria-label="Secciones del club">{[['asistencia','📝 Asistencia'],...(canManagePlayers ? [['jugadores','👥 Jugador@s']] : []),['historial','🗂️ Historial'],['categorias','🏷️ Categorías'],...(institution.slug === 'jnn' ? [['posiciones','📊 Posiciones']] : []),...(membership?.role === 'super_admin' ? [['profesores','👥 Profes']] : []),['pizarra','🖍️ Pizarra'],['identidad','⚙️ Identidad'],...(import.meta.env.VITE_PILOT_BUILD === '1' && location.search.includes('qa=1') && membership?.role === 'super_admin' ? [['seguridad','Ensayo de aislamiento']] : [])].map(([id,label]) => <button className={section === id ? 'selected' : ''} aria-label={id === 'pizarra' ? 'Pizarra' : undefined} aria-current={section === id ? 'page' : undefined} key={id} onClick={() => setSection(id)}>{id === 'jugadores' || id === 'profesores' ? <><span aria-hidden="true">{label}</span><span className="visually-hidden">{id === 'jugadores' ? 'Jugadores' : 'Profesores'}</span></> : label}</button>)}<button onClick={() => run(refreshData, { refresh:false })} disabled={busy}>↻ Actualizar</button></nav>
      <p>Institución: {institution.name} · Rol: {membership?.role === 'super_admin' ? 'Administrador' : 'Profesor'}</p>
      {section === 'posiciones' && institution.slug === 'jnn' && <JuninStandings />}
      {section === 'categorias' && <CategoryManager client={client} institution={institution} categories={categories} canEdit={membership?.role === 'super_admin'} busy={busy} run={run} insert={insert} announce={setMessage} parityEnabled={playerParityEnabled} />}
      {section === 'jugadores' && (canManagePlayers ? <PlayerManager client={client} institution={institution} categories={categories} players={players} attendance={attendance} busy={busy} run={run} insert={insert} announce={setMessage} onExport={exportPlayers} onExportXlsx={exportCategoryXlsx} parityEnabled={playerParityEnabled} canEditPhotos={membership?.role === 'super_admin'} editableCategoryIds={membership?.role === 'super_admin' || !playerParityEnabled ? null : ownScopes.filter(p => p.can_edit).map(p => p.category_id)} /> : <section><p>No tenés permiso para editar jugadores.</p></section>)}
      {section === 'pizarra' && <section><h2>Pizarra táctica</h2><p>Dibujá, mové fichas, rotá y guardá formaciones. Los tableros se conservan en este dispositivo para tu cuenta y club.</p><button type="button" onClick={() => setBoardOpen(true)}>Abrir pizarra táctica</button><QuickTacticalBoard key={`${institution.id}:${session.user.id}`} institutionId={institution.id} userId={session.user.id} open={boardOpen} onClose={() => setBoardOpen(false)} /></section>}
      {section === 'profesores' && <section><h2>Profesores</h2>{membership?.role === 'super_admin' ? <><form onSubmit={event => { event.preventDefault(); const form = event.currentTarget, email = new FormData(form).get('email'); run(async () => { const { error } = await client.rpc('pilot_add_professor',{ p_institution: institution.id, p_email: emailOf(email) }); if (error) throw error; setMessage('Profesor habilitado.'); form.reset() }) }}><p>El profesor debe registrarse y verificar su correo antes de habilitarlo.</p><label>Correo<input name="email" type="email" required/></label><button disabled={busy}>Habilitar profesor</button></form><ul>{professors.map(p => <li key={p.user_id}>{p.email} · {p.status === 'active' ? 'Activo' : 'Suspendido'} <button disabled={busy} onClick={() => run(async () => { const { error } = await client.rpc('pilot_set_professor_status',{ p_institution: institution.id,p_user:p.user_id,p_active:p.status !== 'active' }); if (error) throw error })}>{p.status === 'active' ? 'Suspender' : 'Reactivar'}</button></li>)}</ul>{playerParityEnabled && <ProfessorCategoryPermissions client={client} institutionId={institution.id} professors={professors} categories={categories} permissions={professorPermissions} busy={busy} run={run} announce={setMessage} />}</> : <p>Solo el administrador habilita profesores.</p>}</section>}
      {section === 'identidad' && (membership?.role === 'super_admin'
        ? <IdentityEditor institution={institution} client={client} logoUrl={logoSrc} onSaved={refreshMembership} />
        : <section><h2>Identidad institucional</h2><p>La identidad de {institution.name} la configura el administrador del club.</p></section>) }
      {section === 'seguridad' && membership?.role === 'super_admin' && import.meta.env.VITE_PILOT_BUILD === '1' && location.search.includes('qa=1') && <IsolationProbe client={client} institution={institution} />}
      {section === 'historial' && <AttendanceHistory institution={institution} attendance={attendance} sessions={sessions} categories={categories} players={players} onExport={exportCsv} advanced={advancedAttendanceEnabled} /> }
      {section === 'asistencia' && (advancedAttendanceEnabled
        ? <AdvancedAttendance client={client} institution={institution} categories={categories} players={players} sessions={sessions} attendance={attendance} onRefresh={refreshData} canAttend={categoryId => categoryPermission(membership?.role,ownScopes,'attendance',categoryId)} />
        : <section><h2>Asistencia</h2><label>Categoría<select value={category} onChange={event => setCategory(event.target.value)}><option value="">Elegí una categoría</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Fecha<input type="date" value={date} onChange={event => setDate(event.target.value)} required /></label>{category && !canAttendSelected && <p>Podés consultar esta categoría, pero no registrar asistencia.</p>}{category && !currentSession && canAttendSelected && <button disabled={busy || !date} onClick={() => run(() => insert('training_sessions',{ institution_id: institution.id, category_id: category, session_date: date }))}>Crear jornada</button>}{currentSession && <ul>{listedPlayers.map(p => <li key={p.id}><strong>{p.full_name}</strong><div>{[['present','Presente'],['late','Tarde'],['absent','Ausente']].map(([value,label]) => <button key={value} aria-pressed={markFor(p) === value} disabled={busy || !canAttendSelected} onClick={() => run(() => setMark(p,value), { refresh:'attendance' })}>{label}</button>)}</div></li>)}</ul>}</section>)}
    </>}
    <footer>Versión piloto independiente · Los datos de San Martín no se utilizan aquí.</footer>
  </main>
}

createRoot(document.getElementById('pilot-root')).render(<Pilot />)
