import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "./supabase";
import { isAuthSession, isLegacySession, readStoredPlayer, removeStoredPlayer, storeLegacyPlayer } from "./sessionSafety";
import { CONFLICT_MESSAGE, attendanceWriteError, attendanceFingerprint, readAttendance } from "./attendanceSafety";
import TrainingSchedule from "./TrainingSchedule";
import ProfessorTrainingHub from "./ProfessorTrainingHub";
import { AdminPaymentPanel, PlayerPaymentPanel, SuperAdminReceiptUpload } from "./PaymentHubStable";
import StandingsHub from "./StandingsHub";
import ProgramacionHub from "./ProgramacionHub";
import PartidosHub from "./PartidosHub";
import PlanningHub from "./PlanningHub";
import QuickTacticalBoard from "./QuickTacticalBoard";
import officialLogo from "../public/jnn-logo.webp";
import { playerPhotoPath, preparePlayerPhoto, savePendingPlayerPhoto } from "./playerPhoto";
import { exportAttendanceWorkbook, exportCategoryWorkbook, exportInstitutionAttendanceWorkbook } from "./xlsxCategoryExport";

const APP_NAME = "Municipalidad de Junín - Voley";
const TAGLINE = "#VamosJunín";
const LOGO = officialLogo;
const PUBLIC_APP_URL = import.meta.env.VITE_JNN_APP_URL || window.location.origin + "/";
const TYPES = { training: ["🏐", "Entrenamiento"], match: ["🏆", "Partido"], tournament: ["🥇", "Torneo"] };
const STATUS = { present: ["✓", "Presente"], late: ["◷", "Tarde"], absent: ["✕", "Ausente"] };
const PROFESSOR_TAB_OPTIONS = ["Asistencia","Jugador@s","Historial","Horarios","Programación","Partidos","Posiciones","Pizarra","Entrenamiento","Planificación","Pagos","Solicitudes","Solapas"];
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Mendoza" });
const clean = v => String(v ?? "").trim();
const gender = v => ["female", "femenino", "femenina", "mujer", "f"].includes(clean(v).toLowerCase()) ? "female" : "male";
const genderText = g => gender(g) === "female" ? "Femenino" : "Masculino";
const plural = g => gender(g) === "female" ? "Jugadoras" : "Jugadores";
const dateText = v => v ? new Date(`${v}T12:00:00`).toLocaleDateString("es-AR") : "—";
const paymentPeriodLabel = value => {
  if (!value) return "—";
  const date = new Date(`${String(value).slice(0,10)}T12:00:00`);
  return new Intl.DateTimeFormat("es-AR", {
    month: "long",
    year: "numeric",
    timeZone: "America/Argentina/Mendoza",
  }).format(date).replace(/^./, letter => letter.toUpperCase());
};
const errorText = e => e?.message || "Ocurrió Un Error.";
const accessCode = () => `${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;

function can(profile, category, permissions, edit = false) {
  if (!profile || !category) return false;
  const p = permissions?.[category.id];
  if (profile.role === "super_admin") return true;
  return edit ? !!p?.can_edit : !!(p?.can_view || p?.can_edit);
}
function canAttend(profile, category, permissions) {
  if (!profile || !category) return false;
  if (profile.role === "super_admin") return true;
  return !!permissions?.[category.id]?.can_attendance;
}
async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const el = document.createElement("textarea"); el.value = text; el.style.position = "fixed"; el.style.opacity = "0";
  document.body.appendChild(el); el.select(); const ok = document.execCommand("copy"); document.body.removeChild(el);
  if (!ok) throw new Error("No Se Pudo Copiar.");
}
async function shareText(title, text) {
  if (navigator.share) { await navigator.share({ title, text }); return; }
  await copyText(text);
}
function ageOf(birth) { if (!birth) return "—"; const b = new Date(`${birth}T12:00:00`), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--; return a; }
function categoryName(categories, id) { return categories.find(c => c.id === id)?.name || "Sin Categoría"; }
function mergeNavigationOrder(items, savedOrder = []) {
  const labels = items.map(([, label]) => label);
  const orderedLabels = [...savedOrder.filter(label => labels.includes(label)), ...labels.filter(label => !savedOrder.includes(label))];
  const byLabel = Object.fromEntries(items.map(item => [item[1], item]));
  const ordered = orderedLabels.map(label => byLabel[label]).filter(Boolean);

  // Solapas queda fija al final; el resto se puede ordenar libremente.
  const tailLabels = ["Solapas"];
  const regular = ordered.filter(([, label]) => !tailLabels.includes(label));
  const tail = tailLabels.map(label => byLabel[label]).filter(Boolean);
  return [...regular, ...tail];
}

function Brand({ compact = false }) { return <div className={`brand ${compact ? "compact" : ""}`}><img src={LOGO} alt="JNN VOLEY MENDOZA"/><div><strong>{APP_NAME}</strong><span>{TAGLINE}</span></div></div>; }

function PasswordInput({value,onChange,placeholder="Contraseña",...props}) {
  const [visible,setVisible]=useState(false);
  return <div className="password-input-wrap">
    <input {...props} type={visible?"text":"password"} placeholder={placeholder} value={value} onChange={onChange}/>
    <button type="button" className="password-visibility-toggle" aria-pressed={visible} aria-label={visible?"Ocultar Contraseña":"Mostrar Contraseña"} title={visible?"Ocultar Contraseña":"Mostrar Contraseña"} onClick={()=>setVisible(v=>!v)}>
      <span aria-hidden="true">{visible?"🙈":"👁"}</span>
      <b>{visible?"Ocultar":"Mostrar"}</b>
    </button>
  </div>;
}

function Login({ onAdmin, onPlayer, onAuthStart, onAuthEnd }) {
  const [mode, setMode] = useState("player");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [name, setName] = useState(""); const [code, setCode] = useState("");
  const [message, setMessage] = useState(""); const [loading, setLoading] = useState(false);
  const [first, setFirst] = useState(""); const [last, setLast] = useState(""); const [sex, setSex] = useState("female");
  const [dni, setDni] = useState(""); const [birth, setBirth] = useState(""); const [selfie, setSelfie] = useState(null);
  const fileRef = useRef(null);
  async function submit(e) {
    e.preventDefault(); setLoading(true); setMessage(""); onAuthStart?.(mode);
    try {
      if (mode === "player") {
        if (email && password) {
          const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password }); if (error) throw error; await onPlayer(data.session);
        } else {
          const { data, error } = await supabase.rpc("player_login", { p_name: name.trim(), p_code: code.trim().toUpperCase() }); if (error) throw error;
          if (!data?.ok) throw new Error(data?.message || "Nombre O Código Incorrectos.");
          onPlayer({ legacy: true, id: data.id, name: data.full_name, code: code.trim().toUpperCase(), category_id: data.category_id, category_name: data.category_name });
        }
      } else if (mode === "admin") {
        const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password }); if (error) throw error; await onAdmin(data.session);
      } else {
        if (!first.trim() || !last.trim() || !email.trim() || !birth || !dni.trim()) throw new Error("Completá Todos Los Datos Obligatorios.");
        if (password.length < 6) throw new Error("La Contraseña Debe Tener Al Menos 6 Caracteres.");
        const preparedSelfie = selfie ? await preparePlayerPhoto(selfie) : null;
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: `${first.trim()} ${last.trim()}`,
              first_name: first.trim(),
              last_name: last.trim(),
              sex,
              dni: dni.trim(),
              birth_date: birth,
              role: "player"
            },
            emailRedirectTo: PUBLIC_APP_URL
          }
        });
        if (error) throw error;
        if (!data.session) { if (preparedSelfie) await savePendingPlayerPhoto(email, preparedSelfie).catch(() => {}); setMessage("✓ Cuenta Creada. Queda Pendiente De Aprobación. Cuando Un Profe Autorizado O El Super Administrador La Apruebe, Podrás Ingresar Con Tu Correo y Contraseña."); setMode("player"); return; }
        if (!isAuthSession(data.session)) throw new Error("La Sesión No Es Válida. Volvé A Ingresar.");
        const uid = data.session.user.id;
        const playerRow = await supabase.from("players").select("*").eq("user_id", uid).single();
        if (playerRow.error) throw playerRow.error;
        if (preparedSelfie) { const prepared = preparedSelfie; const path = playerPhotoPath(uid, prepared); const up = await supabase.storage.from("player-selfies").upload(path, prepared, { upsert: false, contentType: prepared.type || "image/jpeg" }); if (up.error) throw up.error; const linked = await supabase.from("players").update({ selfie_path: path }).eq("id", playerRow.data.id).select("id,selfie_path").single(); if (linked.error || linked.data?.selfie_path !== path) { await supabase.storage.from("player-selfies").remove([path]); throw linked.error || new Error("No Se Pudo Vincular La Foto De Perfil."); } }
        await supabase.auth.signOut({ scope: "local" });
        setMessage("✓ Cuenta Creada Correctamente. Queda Pendiente De Aprobación. Cuando Un Profe Autorizado O El Super Administrador La Apruebe, Podrás Ingresar.");
        setMode("player");
        return;
      }
    } catch (e) { setMessage(errorText(e)); } finally { setLoading(false); onAuthEnd?.(); }
  }
  return <main className="auth"><div className="auth-bg-logo"/><section className="auth-card">
    <Brand/><div className="auth-tabs"><button type="button" className={mode === "player" ? "active" : ""} onClick={() => setMode("player")}>Jugador@s</button><button type="button" className={mode === "admin" ? "active" : ""} onClick={() => setMode("admin")}>Profe</button><button type="button" className={mode === "signup" ? "active" : ""} onClick={() => setMode("signup")}>Crear Cuenta</button></div>
    <p className="auth-subtitle">{mode === "signup" ? "Creá Tu Cuenta Personal De Jugador@." : mode === "admin" ? "Acceso Para Profes y Administradores." : "Ingresá Para Consultar Tu Asistencia."}</p>
    <form onSubmit={submit}>
      {mode === "player" && <><input type="email" placeholder="Correo Electrónico" value={email} onChange={e => setEmail(e.target.value)}/><PasswordInput autoComplete="current-password" placeholder="Contraseña" value={password} onChange={e => setPassword(e.target.value)}/><div className="or">O Acceso Con Código Personal</div><input placeholder="Nombre y Apellido" value={name} onChange={e => setName(e.target.value)}/><input placeholder="Código Personal" value={code} onChange={e => setCode(e.target.value.toUpperCase())}/><button className="primary" disabled={loading}>{loading ? "Ingresando..." : "Ingresar"}</button></>}
      {mode === "admin" && <><input required type="email" placeholder="Correo Electrónico" value={email} onChange={e => setEmail(e.target.value)}/><PasswordInput required autoComplete="current-password" placeholder="Contraseña" value={password} onChange={e => setPassword(e.target.value)}/><button className="primary" disabled={loading}>{loading ? "Ingresando..." : "Ingresar Como Profe"}</button></>}
      {mode === "signup" && <><div className="two"><input required placeholder="Nombre" value={first} onChange={e => setFirst(e.target.value)}/><input required placeholder="Apellido" value={last} onChange={e => setLast(e.target.value)}/></div><div className="two"><select value={sex} onChange={e => setSex(e.target.value)}><option value="female">Femenino</option><option value="male">Masculino</option></select><input required placeholder="DNI" value={dni} onChange={e => setDni(e.target.value)}/></div><label className="field-label">Fecha De Nacimiento<input required type="date" value={birth} onChange={e => setBirth(e.target.value)}/></label><label className="selfie-field"><span>Foto De Perfil</span><span className="file-button" role="button" tabIndex={0} onClick={() => fileRef.current?.click()} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileRef.current?.click(); } }}>📷 Agregar Foto / Selfie</span><input ref={fileRef} className="hidden-file" type="file" accept="image/*" onChange={e => setSelfie(e.target.files?.[0] || e.target.__voleySelectedFile || null)}/>{selfie && <span className="file-name">✓ Foto Seleccionada: {selfie.name}</span>}</label><input required type="email" placeholder="Correo Electrónico" value={email} onChange={e => setEmail(e.target.value)}/><PasswordInput required minLength={6} autoComplete="new-password" placeholder="Contraseña" value={password} onChange={e => setPassword(e.target.value)}/><div className="mgsm-turnstile-slot" data-turnstile-slot="player-signup" /><button className="primary" disabled={loading}>{loading ? "Creando..." : "Crear Mi Cuenta"}</button></>}
    </form>{message && <div className="message">{message}</div>}<small className="legal">La Profe Asignará La Categoría y Equipo Cuando Corresponda.</small>
  </section></main>;
}

function StatusButtons({ value, onChange, disabled = false }) { return <div className="status-picker">{Object.entries(STATUS).map(([k, v]) => <button disabled={disabled} type="button" key={k} className={`status ${k} ${value === k ? "active" : ""}`} onClick={() => onChange(value === k ? null : k)}><b>{v[0]}</b><span>{v[1]}</span></button>)}</div>; }


function attendanceStats(rows = []) {
  const valid = rows.filter(row => ["present","late","absent"].includes(row?.status));
  const total = valid.length;
  const present = valid.filter(row => row.status === "present").length;
  const late = valid.filter(row => row.status === "late").length;
  const absent = valid.filter(row => row.status === "absent").length;
  const pct = value => total ? Math.round((value / total) * 1000) / 10 : 0;
  return {
    total,
    present,
    late,
    absent,
    presentPct: pct(present),
    latePct: pct(late),
    absentPct: pct(absent),
  };
}

function AttendanceAnalytics({ title, subtitle, rows = [], sessionsCount = 0, playersCount = null, compact = false }) {
  const stats = attendanceStats(rows);
  const metrics = [
    { key:"present", label:"Asistencia", value:stats.present, pct:stats.presentPct },
    { key:"late", label:"Tardanzas", value:stats.late, pct:stats.latePct },
    { key:"absent", label:"Inasistencia", value:stats.absent, pct:stats.absentPct },
  ];
  return <section className={`attendance-analytics ${compact ? "compact" : ""}`}>
    <div className="attendance-analytics-head">
      <div>
        <h3>{title}</h3>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <span>{stats.total} Registros</span>
    </div>
    <div className="attendance-analytics-summary">
      <div><b>{sessionsCount}</b><span>Sesiones</span></div>
      {playersCount!==null && <div><b>{playersCount}</b><span>Jugador@s</span></div>}
      <div><b>{stats.present}</b><span>Presentes</span></div>
      <div><b>{stats.late}</b><span>Tardanzas</span></div>
      <div><b>{stats.absent}</b><span>Ausencias</span></div>
    </div>
    <div className="attendance-pie-grid">
      {metrics.map(metric=><div className={`attendance-pie-card ${metric.key}`} key={metric.key}>
        <div className="attendance-pie" style={{"--attendance-angle":`${metric.pct * 3.6}deg`}}>
          <div><strong>{metric.pct}%</strong><span>{metric.label}</span></div>
        </div>
        <div className="attendance-pie-meta"><b>{metric.value}</b><span>De {stats.total}</span></div>
      </div>)}
    </div>
  </section>;
}

function Attendance({ profile, players, categories, permissions, refresh, restrictCategoryIds = null }) {
  const editable = useMemo(() => categories.filter(c => canAttend(profile, c, permissions)), [categories, profile, permissions]);
  const [date, setDate] = useState(today()); const [categoryId, setCategoryId] = useState(""); const [type, setType] = useState("training"); const [open, setOpen] = useState(true);
  const [att, setAtt] = useState({}); const [details, setDetails] = useState({ opponent: "", location: "", start: today(), end: today(), dates: [today()] }); const [observation,setObservation]=useState(""); const [showObservation,setShowObservation]=useState(false); const [msg, setMsg] = useState(""); const [saving, setSaving] = useState(false);
  const [attendanceRoster, setAttendanceRoster] = useState([]);
  const [guestCategoryIds, setGuestCategoryIds] = useState([]);
  const [openGuestCategories, setOpenGuestCategories] = useState({});
  const [guestPicker, setGuestPicker] = useState("");
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const savingRef = useRef(false);
  const draftRef = useRef(false);
  const baselineRef = useRef(null);
  const [conflict,setConflict] = useState(false), [reloadCounter,setReloadCounter] = useState(0), [loadedAt,setLoadedAt] = useState(null);
  function markDirty() { draftRef.current = true; setDirty(true); setMsg(conflict ? CONFLICT_MESSAGE : ""); }
  function discardDraft() { draftRef.current = false; setDirty(false); setMsg(""); }
  function allowLeave() {
    if (savingRef.current) { window.alert("Esperá A Que Termine El Guardado Antes De Salir."); return false; }
    if (draftRef.current && !window.confirm("Tenés Cambios De Asistencia Sin Guardar.¿Querés Descartarlos y Continuar?")) return false;
    discardDraft();
    return true;
  }
  useEffect(() => {
    const navigation = event => {
      const target = event.target.closest('main.app nav button, main.app .top-user button');
      if (!target || target.classList.contains('active')) return;
      if (!allowLeave()) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    const unload = event => { if (draftRef.current || savingRef.current) { event.preventDefault(); event.returnValue = ""; } };
    document.addEventListener('click', navigation, true);
    window.addEventListener('beforeunload', unload);
    return () => { document.removeEventListener('click', navigation, true); window.removeEventListener('beforeunload', unload); };
  }, []);
  useEffect(() => { window.dispatchEvent(new Event('voley:attendance-state')); }, [dirty, saving, loading]);
  function changeDate(event) {
    if (event.target.value === date) return;
    if (allowLeave()) setDate(event.target.value); else event.target.value = date;
  }
  function changeCategory(event) {
    if (event.target.value === categoryId) return;
    if (allowLeave()) setCategoryId(event.target.value); else event.target.value = categoryId;
  }
  function changeActivity(next) {
    if (next === type) { setOpen(value => !value); return; }
    if (allowLeave()) { setType(next); setOpen(true); }
  }
  function editDetails(update) { markDirty(); setDetails(update); }
  useEffect(() => { if (categoryId && !editable.some(c => c.id === categoryId)) setCategoryId(""); }, [editable, categoryId]);
  const list = useMemo(() => {
    const fullById = Object.fromEntries(players.map(player => [player.id, player]));
    if (!attendanceRoster.length) return players.filter(player => player.category_id === categoryId);
    return attendanceRoster.map(row => {
      const full = fullById[row.id];
      if (full) return { ...full, attendance_guest: !row.is_home_category, attendance_category_name: row.category_name };
      return {
        id: row.id,
        full_name: row.full_name,
        category_id: row.category_id,
        category_name: row.category_name,
        attendance_guest: !row.is_home_category,
        attendance_category_name: row.category_name,
      };
    });
  }, [players, attendanceRoster, categoryId]);
  const homeList = useMemo(() => list.filter(player => player.category_id === categoryId), [list, categoryId]);
  const attendanceGuestCategories = useMemo(() => {
    const map = new Map();
    attendanceRoster.forEach(player => {
      if (!player.is_home_category && player.category_id && !map.has(player.category_id)) {
        map.set(player.category_id, { id: player.category_id, name: player.category_name || "Otra Categoría" });
      }
    });
    return [...map.values()];
  }, [attendanceRoster]);
  const guestCategoryOptions = useMemo(() => attendanceGuestCategories.filter(category =>
    !guestCategoryIds.includes(category.id)
  ), [attendanceGuestCategories, guestCategoryIds]);
  const guestGroups = useMemo(() => guestCategoryIds.map(id => ({
    category: attendanceGuestCategories.find(category => category.id === id),
    players: list.filter(player => player.category_id === id),
  })).filter(group => group.category && group.players.length), [guestCategoryIds, attendanceGuestCategories, list]);
  function addGuestCategory() {
    if (!guestPicker || guestCategoryIds.includes(guestPicker)) return;
    setGuestCategoryIds(current => [...current, guestPicker]);
    setOpenGuestCategories(current => ({ ...current, [guestPicker]: true }));
    setGuestPicker("");
  }
  function toggleGuestCategory(id) {
    setOpenGuestCategories(current => ({ ...current, [id]: current[id] === false }));
  }
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setConflict(false); baselineRef.current = null;
    async function load() {
      try {
        if (!date || !categoryId) return;
        const [loaded, rosterResult] = await Promise.all([
          readAttendance(supabase,date,categoryId,type),
          supabase.rpc("get_attendance_roster", { p_session_category_id: categoryId }),
        ]);
        if (cancelled) return;
        if (rosterResult.error) throw rosterResult.error;
        const rawRoster = Array.isArray(rosterResult.data) ? rosterResult.data : [];
        const roster = Array.isArray(restrictCategoryIds) ? rawRoster.filter(row=>restrictCategoryIds.includes(row.category_id)) : rawRoster;
        setAttendanceRoster(roster);
        const loadedGuestIds = [...new Set(loaded.rows.map(row => {
          const player = roster.find(item => item.id === row.player_id);
          return player && !player.is_home_category ? player.category_id : null;
        }).filter(Boolean))];
        setGuestCategoryIds(loadedGuestIds);
        setOpenGuestCategories(Object.fromEntries(loadedGuestIds.map(id => [id, true])));
        setGuestPicker("");
        const session = loaded.session;
        baselineRef.current = loaded; setLoadedAt(loaded.loadedAt);
        setAtt(Object.fromEntries(loaded.rows.map(row=>[row.player_id,row.status])));
        setDetails({opponent:session?.opponent||'',location:session?.tournament_location||session?.event_location||'',start:session?.tournament_start_date||session?.event_start_date||date,end:session?.tournament_end_date||session?.event_end_date||date,dates:Array.isArray(session?.tournament_dates)&&session.tournament_dates.length?session.tournament_dates:[date]});
        setObservation(session?.observation||"");
        setShowObservation(Boolean(session?.observation));
        setLoading(false);
      } catch(error) { if(!cancelled)setMsg(errorText(error)); }
    }
    load();
    return ()=>{cancelled=true;};
  },[date,categoryId,type,reloadCounter,permissions,Array.isArray(restrictCategoryIds)?restrictCategoryIds.join("|"):""]);
  function reportConflict() {
    draftRef.current=true;setDirty(true);setConflict(true);setMsg(CONFLICT_MESSAGE);
  }
  function reviewChanges() {
    if (allowLeave()) { setConflict(false);setReloadCounter(value=>value+1); }
  }
  async function save() {
    if(!categoryId||!open||loading||savingRef.current||conflict||!baselineRef.current)return;
    if(!dirty){setMsg("No Hay Cambios De Asistencia Para Guardar.");return;}
    const existingSession=!!baselineRef.current?.session;
    if(existingSession){
      const baselineStatuses=Object.fromEntries((baselineRef.current.rows||[]).map(row=>[row.player_id,row.status]));
      const playerIds=new Set([...Object.keys(baselineStatuses),...Object.keys(att)]);
      const changedStatuses=[...playerIds].filter(playerId=>(baselineStatuses[playerId]||null)!==(att[playerId]||null)).length;
      const text=changedStatuses
        ? `Vas A Modificar Una Asistencia Ya Guardada. Hay ${changedStatuses} Estado${changedStatuses===1?"":"s"} Modificado${changedStatuses===1?"":"s"}. ¿Deseás Guardar Los Cambios?`
        : "Vas A Modificar Un Registro De Asistencia Ya Guardado. ¿Deseás Guardar Los Cambios?";
      if(!window.confirm(text))return;
    }
    savingRef.current=true;setSaving(true);setMsg('');
    const payload={session_date:date,created_by:profile.id,activity_type:type,category_id:categoryId,
      opponent:type==='match'?clean(details.opponent)||null:null,
      event_location:type==='match'||type==='tournament'?clean(details.location)||null:null,
      event_start_date:type==='tournament'?details.start||date:null,event_end_date:type==='tournament'?details.end||date:null,
      tournament_location:type==='tournament'?clean(details.location)||null:null,
      tournament_start_date:type==='tournament'?details.start||date:null,tournament_end_date:type==='tournament'?details.end||date:null,
      tournament_dates:type==='tournament'?details.dates.filter(Boolean):null,
      observation:clean(observation)||null};
    const desiredRows=list.filter(p=>att[p.id]).map(p=>({player_id:p.id,status:att[p.id]}));
    const desired=attendanceFingerprint(payload,desiredRows);
    try {
      let current=await readAttendance(supabase,date,categoryId,type);
      if(current.fingerprint!==baselineRef.current.fingerprint&&current.fingerprint!==desired){reportConflict();return;}
      let session=current.session;
      if(!session){
        const created=await supabase.from('training_sessions').insert(payload).select().single();
        if(created.error){
          if(created.error.code!=='23505')throw created.error;
          // Recover only when the exact unique session key now exists.
          current=await readAttendance(supabase,date,categoryId,type);
          if(!current.session)throw created.error;
          if(current.fingerprint!==baselineRef.current.fingerprint&&current.fingerprint!==desired){reportConflict();return;}
          session=current.session;
        }else session=created.data;
      }
      const updated=await supabase.from('training_sessions').update(payload).eq('id',session.id);
      if(updated.error)throw updated.error;
      if(desiredRows.length){const result=await supabase.from('attendance').upsert(desiredRows.map(row=>({...row,session_id:session.id})),{onConflict:'session_id,player_id'});if(result.error)throw result.error;}
      // Delete only omissions that existed in the loaded snapshot; never newly observed rows from another editor.
      const stale=current.rows.filter(row=>!desiredRows.some(next=>next.player_id===row.player_id)).map(row=>row.player_id);
      if(stale.length){const removed=await supabase.from('attendance').delete().eq('session_id',session.id).in('player_id',stale);if(removed.error)throw removed.error;}
      const verified=await readAttendance(supabase,date,categoryId,type);
      if(verified.fingerprint!==desired){reportConflict();return;}
      baselineRef.current=verified;setLoadedAt(verified.loadedAt);discardDraft();setMsg('✓ Registro Guardado.');
      await refresh();
    }catch(error){draftRef.current=true;setDirty(true);setMsg(attendanceWriteError(error));}
    finally{savingRef.current=false;setSaving(false);}
  }
  return <section data-attendance-dirty={dirty ? "true" : "false"} data-attendance-loaded-at={loadedAt || ""}>
    <PageTitle title="Asistencia" text="Tomá y Modificá La Asistencia De Cada Jugador@." action={<input type="date" value={date} disabled={saving} onChange={changeDate}/>}/>
    <div className="card filter-card">
      <label>Categoría</label>
      <select data-attendance-category-proxy="true" value={categoryId} disabled={saving} onChange={changeCategory}>
        <option value="">Sin Categoría</option>
        {editable.map(c => <option key={c.id} value={c.id}>{genderText(c.gender)} · {c.name}</option>)}
      </select>
      {categoryId && <>
        <label>Actividad</label>
        <div className="activity-picker">
          {Object.entries(TYPES).map(([k,v]) => <button type="button" key={k} className={type === k && open ? "active" : type === k ? "selected" : ""} disabled={saving} onClick={() => changeActivity(k)}>{v[0]} {v[1]}</button>)}
        </div>
        {open && type === "match" && <div className="event-grid">
          <label>Rival<input value={details.opponent} disabled={saving || loading} onChange={e => editDetails(d => ({...d, opponent: e.target.value}))}/></label>
          <label>Lugar<input value={details.location} disabled={saving || loading} onChange={e => editDetails(d => ({...d, location: e.target.value}))}/></label>
        </div>}
        {open && type === "tournament" && <div className="event-grid">
          <label>Lugar<input value={details.location} disabled={saving || loading} onChange={e => editDetails(d => ({...d, location: e.target.value}))}/></label>
          <label>Desde<input type="date" value={details.start} disabled={saving || loading} onChange={e => editDetails(d => ({...d, start: e.target.value}))}/></label>
          <label>Hasta<input type="date" value={details.end} disabled={saving || loading} onChange={e => editDetails(d => ({...d, end: e.target.value}))}/></label>
        </div>}
      </>}
    </div>
    {categoryId && <div className="card attendance-card">
      <div className="card-head"><h3>{plural(categories.find(c => c.id === categoryId)?.gender)} · {categoryName(categories, categoryId)}</h3><span>{homeList.length} Jugador@s</span></div>
      {homeList.length ? homeList.map(p => <div className="attendance-row" key={p.id}><Avatar player={p}/><div className="grow"><b>{p.full_name}</b><small>{p.team ? `Equipo ${p.team}` : "Sin Asignar"}</small></div><StatusButtons value={att[p.id]} disabled={saving || loading} onChange={v => { markDirty(); setAtt(a => ({...a, [p.id]: v})); }}/></div>) : <Empty text="No Hay Jugador@s En Esta Categoría."/>}

      {(guestCategoryOptions.length > 0 || guestGroups.length > 0) && <div className="card" style={{marginTop:16,padding:14}}>
        <div className="card-head"><div><h3>Agregar Jugador@s De Otra Categoría</h3><small>Sólo aparecen categorías permitidas, de la misma rama, línea y nivel inferior.</small></div></div>
        {guestCategoryOptions.length > 0 && <div className="two">
          <select value={guestPicker} disabled={saving || loading} onChange={e=>setGuestPicker(e.target.value)}>
            <option value="">Seleccione Categoría</option>
            {guestCategoryOptions.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <button type="button" className="primary" disabled={!guestPicker || saving || loading} onClick={addGuestCategory}>+ Agregar Categoría</button>
        </div>}
        {guestGroups.map(group => {
          const isOpen = openGuestCategories[group.category.id] !== false;
          const selectedCount = group.players.filter(player => att[player.id]).length;
          return <div className="card" key={group.category.id} style={{marginTop:12,padding:12}}>
            <button type="button" className="wide" disabled={saving} onClick={()=>toggleGuestCategory(group.category.id)} style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <b>{group.category.name}</b>
              <span>{selectedCount} Marcad@{selectedCount===1?"":"s"} · {isOpen?"▲":"▼"}</span>
            </button>
            {isOpen && <div style={{marginTop:8}}>
              {group.players.map(p => <div className="attendance-row" key={p.id}><div className="avatar">{p.full_name?.charAt(0)?.toUpperCase() || "J"}</div><div className="grow"><b>{p.full_name}</b><small>Invitad@ · {group.category.name}</small></div><StatusButtons value={att[p.id]} disabled={saving || loading} onChange={v => { markDirty(); setAtt(a => ({...a, [p.id]: v})); }}/></div>)}
            </div>}
          </div>;
        })}
      </div>}

      <div className={`attendance-observation ${showObservation ? "open" : ""}`}>
        <button
          type="button"
          className="attendance-observation-toggle"
          disabled={saving || loading}
          onClick={()=>setShowObservation(value=>!value)}
        >
          <span>📝 Observaciones</span>
          <small>{observation.trim() ? "Con Nota Guardable" : "Opcional"}</small>
          <b>{showObservation ? "▲" : "▼"}</b>
        </button>
        {showObservation && <div className="attendance-observation-editor">
          <textarea
            value={observation}
            disabled={saving || loading}
            maxLength={1500}
            rows={4}
            placeholder='Ej.: “Maxi La Rompió Hoy”, “Trabajamos Recepción”, “Muy Buena Actitud Del Grupo”.'
            onChange={e=>{markDirty();setObservation(e.target.value);}}
          />
          <div className="attendance-observation-meta">
            <span>Ayuda Memoria Del Entrenamiento, Partido O Torneo.</span>
            <small>{observation.length}/1500</small>
          </div>
        </div>}
      </div>

      <button className="primary wide" disabled={saving || loading || conflict || !open || !list.length} onClick={save}>{saving ? "Guardando..." : "Guardar / Modificar Registro"}</button>
      {msg && <div className="message" role="status">{msg}</div>}
      {conflict && <button type="button" className="attendance-review" disabled={saving} onClick={reviewChanges}>Revisar Cambios Guardados</button>}
      {loadedAt && <small className="attendance-loaded">Última lectura: {new Date(loadedAt).toLocaleTimeString()}</small>}
    </div>}
  </section>;
}
const selfieUrlCache = new Map();
function Avatar({ player }) {
  const path = player?.selfie_path || "";
  const initial = player?.full_name?.charAt(0)?.toUpperCase() || "J";
  const [src,setSrc]=useState(()=> {
    const cached=selfieUrlCache.get(path);
    return cached && cached.expiresAt>Date.now() ? cached.url : "";
  });
  const [failed,setFailed]=useState(false);
  const [previewOpen,setPreviewOpen]=useState(false);

  useEffect(()=>{
    let active=true;
    setFailed(false);
    setPreviewOpen(false);
    if(!path){ setSrc(""); return ()=>{active=false}; }

    const cached=selfieUrlCache.get(path);
    if(cached && cached.expiresAt>Date.now()){
      setSrc(cached.url);
      return ()=>{active=false};
    }

    setSrc("");
    supabase.storage.from("player-selfies").createSignedUrl(path, 3600).then(({data,error})=>{
      if(!active)return;
      if(error || !data?.signedUrl){
        setFailed(true);
        setSrc("");
        return;
      }
      selfieUrlCache.set(path,{url:data.signedUrl,expiresAt:Date.now()+50*60*1000});
      setSrc(data.signedUrl);
    });

    return ()=>{active=false};
  },[path]);

  useEffect(()=>{
    if(!previewOpen)return;
    function onKeyDown(event){
      if(event.key==="Escape")setPreviewOpen(false);
    }
    window.addEventListener("keydown",onKeyDown);
    return ()=>window.removeEventListener("keydown",onKeyDown);
  },[previewOpen]);

  function openPreview(event){
    event?.stopPropagation?.();
    setPreviewOpen(true);
  }

  function closePreview(event){
    event?.stopPropagation?.();
    setPreviewOpen(false);
  }

  if(path && src && !failed) return <>
    <button
      type="button"
      className="avatar photo avatar-photo-button"
      aria-label={`Ver Foto De ${player?.full_name || "Jugador@"}`}
      onClick={openPreview}
      onKeyDown={event=>event.stopPropagation()}
    >
      <img
        className="avatar-photo-image"
        src={src}
        alt={`Foto De ${player?.full_name || "Jugador@"}`}
        onError={()=>{selfieUrlCache.delete(path);setFailed(true);setSrc("");}}
      />
    </button>
    {previewOpen && <div
      className="selfie-preview"
      role="dialog"
      aria-modal="true"
      aria-label={`Foto De ${player?.full_name || "Jugador@"}`}
      onClick={closePreview}
    >
      <div className="selfie-preview-card" onClick={event=>event.stopPropagation()}>
        <button type="button" className="selfie-preview-close" onClick={closePreview} aria-label="Cerrar Foto">×</button>
        <img className="selfie-preview-image" src={src} alt={`Foto De ${player?.full_name || "Jugador@"}`}/>
        <div className="selfie-preview-name">{player?.full_name || "Jugador@"}</div>
      </div>
    </div>}
  </>;

  return <div className="avatar">{initial}</div>;
}
function PageTitle({ title, text, action }) { return <div className="page-title"><div><h1>{title}</h1><p>{text}</p></div>{action}</div>; }
function Empty({ text }) { return <div className="empty">{text}</div>; }

function Players({ profile, players, categories, permissions, refresh }) {
  const editable = categories.filter(c => can(profile, c, permissions, true)); const visible = categories.filter(c => can(profile, c, permissions));
  const [search, setSearch] = useState(""); const [selectedCategories, setSelectedCategories] = useState([]); const [open, setOpen] = useState(null); const [paymentPlayer, setPaymentPlayer] = useState(null); const [msg, setMsg] = useState(""); const [saving, setSaving] = useState(false); const [showAddPlayer, setShowAddPlayer] = useState(false);
  const [form, setForm] = useState({ first: "", last: "", category: editable[0]?.id || "", sex: "female", dni: "", birth: "", team: "", file: null }); const fileRef = useRef(null);
  const list = players.filter(p => { const c = categories.find(x => x.id === p.category_id); const allowed = c ? can(profile, c, permissions) : profile.role === "super_admin"; const categoryMatch = selectedCategories.length === 0 || selectedCategories.includes(p.category_id); return allowed && categoryMatch && (!search || p.full_name.toLowerCase().includes(search.toLowerCase())); });
  const dynamicCounts = {
    total: list.length,
    female: list.filter(p => gender(p.sex) === "female").length,
    male: list.filter(p => gender(p.sex) === "male").length,
  };
  const isAllCategoriesSelected = visible.length > 0 && selectedCategories.length === visible.length && visible.every(category => selectedCategories.includes(category.id));
  const exportPlayers = players.filter(p => {
    const category = categories.find(item => item.id === p.category_id);
    const allowed = category ? can(profile, category, permissions) : profile.role === "super_admin";
    return allowed && (selectedCategories.length === 0 || selectedCategories.includes(p.category_id));
  });
  async function exportCategorySummary() {
    const hasCategorySelection = selectedCategories.length > 0;
    const includedCategories = hasCategorySelection
      ? visible.filter(category => selectedCategories.includes(category.id))
      : visible;
    const selectedPlayerRows = players.filter(player => {
      const category = categories.find(item => item.id === player.category_id);
      const allowed = category ? can(profile, category, permissions) : profile.role === "super_admin";
      return allowed && (!hasCategorySelection || selectedCategories.includes(player.category_id));
    });
    const categoryRows = includedCategories.map(category => [
      genderText(category.gender),
      category.name,
      selectedPlayerRows.filter(player => player.category_id === category.id).length,
    ]);
    const unassignedCount = hasCategorySelection
      ? 0
      : selectedPlayerRows.filter(player => !player.category_id || !categories.some(category => category.id === player.category_id)).length;
    const selectionText = !hasCategorySelection
      ? "Todas Las Categorías · Sólo Cantidades"
      : isAllCategoriesSelected
        ? "Todas Las Categorías"
        : includedCategories.map(category => `${genderText(category.gender)} · ${category.name}`).join(" | ");

    if (!hasCategorySelection) {
      exportCategoryWorkbook({
        appName: APP_NAME,
        exportDate: new Date().toLocaleString("es-AR", { timeZone: "America/Argentina/Mendoza" }),
        selectionText,
        total: selectedPlayerRows.length,
        female: selectedPlayerRows.filter(player => gender(player.sex) === "female").length,
        male: selectedPlayerRows.filter(player => gender(player.sex) === "male").length,
        categoryRows,
        playerRows: [],
        categorySheets: [],
        includePlayerDetails: false,
        unassignedCount,
        filename: `resumen-jugadores-categorias-${today()}.xlsx`,
      });
      return;
    }

    const playerIds = selectedPlayerRows.map(player => player.id).filter(Boolean);
    let latestPaidByPlayer = {};
    if (playerIds.length) {
      const paymentResult = await supabase
        .from("monthly_payments")
        .select("player_id,period_month,validation_status")
        .in("player_id", playerIds)
        .eq("validation_status", "validated")
        .order("period_month", { ascending: false });
      if (paymentResult.error) {
        setMsg("No Se Pudieron Consultar Los Pagos Para La Planilla.");
        return;
      }
      latestPaidByPlayer = Object.fromEntries((paymentResult.data || []).reduce((entries, payment) => {
        if (!entries.some(([playerId]) => playerId === payment.player_id)) entries.push([payment.player_id, payment.period_month]);
        return entries;
      }, []));
    }

    const playerRows = [...selectedPlayerRows]
      .sort((a, b) => {
        const categoryA = categories.find(category => category.id === a.category_id);
        const categoryB = categories.find(category => category.id === b.category_id);
        const labelA = `${genderText(categoryA?.gender || a.sex)} · ${categoryA?.name || "Sin Categoría"} · ${a.full_name || ""}`;
        const labelB = `${genderText(categoryB?.gender || b.sex)} · ${categoryB?.name || "Sin Categoría"} · ${b.full_name || ""}`;
        return labelA.localeCompare(labelB, "es", { numeric: true, sensitivity: "base" });
      })
      .map(player => {
        const category = categories.find(item => item.id === player.category_id);
        const fallbackParts = String(player.full_name || "").trim().split(/\s+/);
        const fallbackLast = fallbackParts.shift() || "";
        return {
          categoryId: player.category_id || null,
          lastName: player.last_name || fallbackLast,
          firstName: player.first_name || fallbackParts.join(" "),
          category: category?.name || "Sin Categoría",
          payment: paymentPeriodLabel(latestPaidByPlayer[player.id]),
        };
      });

    const categorySheets = includedCategories.map(category => {
      const branchPrefix = gender(category.gender) === "female" ? "F" : "M";
      return {
        sheetName: `${branchPrefix} ${category.name}`,
        categoryLabel: `${genderText(category.gender)} · ${category.name}`,
        playerRows: playerRows.filter(player => player.categoryId === category.id),
      };
    });

    exportCategoryWorkbook({
      appName: APP_NAME,
      exportDate: new Date().toLocaleString("es-AR", { timeZone: "America/Argentina/Mendoza" }),
      selectionText,
      total: selectedPlayerRows.length,
      female: selectedPlayerRows.filter(player => gender(player.sex) === "female").length,
      male: selectedPlayerRows.filter(player => gender(player.sex) === "male").length,
      categoryRows,
      playerRows,
      categorySheets,
      includePlayerDetails: true,
      unassignedCount,
      filename: `jugadores-por-categorias-${today()}.xlsx`,
    });
  }
  async function savePlayer(e) { e.preventDefault(); if (!form.first || !form.last || !form.category) return; setSaving(true); try { let categoryId = form.category; const auto = await supabase.rpc("calculate_player_category", { p_birth_date: form.birth, p_sex: form.sex }); if (!auto.error && auto.data) categoryId = auto.data; const row = { first_name: form.first.trim(), last_name: form.last.trim(), full_name: `${form.last.trim().toUpperCase()} ${form.first.trim()}`, sex: form.sex, dni: clean(form.dni) || null, birth_date: form.birth || null, category_id: categoryId, team: form.team || null, access_code: accessCode(), active: true }; const r = await supabase.from("players").insert(row); if (r.error) throw r.error; setForm(f => ({...f, first: "", last: "", dni: "", birth: "", team: "", file: null})); setShowAddPlayer(false); setMsg("✓ Jugador@ Agregado."); await refresh(); } catch(e) { setMsg(errorText(e)); } finally { setSaving(false); } }
  async function saveEdit(p, data) { setSaving(true); try { const selectedCategory = categories.find(c=>c.id===data.category); if (!selectedCategory) throw new Error("Seleccioná Una Categoría Válida."); const explicitVersion = String(selectedCategory.name||"").trim().match(/\s([A-E])$/i)?.[1]?.toUpperCase() || ""; const derivedTeam = explicitVersion || "A"; const r = await supabase.from("players").update({ first_name: data.first, last_name: data.last, full_name: `${data.last.toUpperCase()} ${data.first}`, sex: data.sex, dni: data.dni || null, birth_date: data.birth || null, category_id: data.category, team: derivedTeam }).eq("id", p.id); if (r.error) throw r.error; if (data.file) { const path = `${p.user_id || "admin"}/${Date.now()}-${data.file.name.replace(/[^a-zA-Z0-9._-]/g, "_")}`; const up = await supabase.storage.from("player-selfies").upload(path, data.file, { upsert: true, contentType: data.file.type || "image/jpeg" }); if (up.error) throw up.error; const ur = await supabase.from("players").update({ selfie_path: path }).eq("id", p.id); if (ur.error) throw ur.error; } if (data.password) { if (profile.role !== "super_admin") throw new Error("Solo El Super Administrador Puede Cambiar Contraseñas."); if (!p.user_id) throw new Error("Este Jugador No Tiene Una Cuenta Asociada."); const account = await supabase.functions.invoke("update-player-account", { body: { user_id: p.user_id, password: data.password } }); if (account.error || !account.data?.ok) throw new Error(account.data?.error || account.error?.message || "No Se Pudo Cambiar La Contraseña."); } setOpen(null); setMsg(data.password ? "✓ Datos Actualizados y Nueva Contraseña Aplicada." : "✓ Datos Actualizados."); await refresh(); } catch(e) { setMsg(errorText(e)); } finally { setSaving(false); } }
  async function remove(p) { if (!confirm(`¿Eliminar A ${p.full_name}?`)) return; const r = await supabase.from("players").update({active:false}).eq("id", p.id); if (r.error) setMsg(errorText(r.error)); else { setMsg("✓ Jugador@ Eliminado."); await refresh(); } }
  async function share(p) { try { await shareText(`${APP_NAME} · Acceso`, `${APP_NAME}\
${TAGLINE}\
\
Jugador@: ${p.full_name}\
Código Personal: ${p.access_code}`); setMsg("✓ Datos Compartidos/copiados."); } catch(e) { if(e?.name !== "AbortError") setMsg(errorText(e)); } }
  return <section><PageTitle title="Jugador@s" text="Datos Personales, Selfie, Categoría, Equipo y Código De Acceso."/>
    <div className={`card add-player-card add-player-collapsible ${showAddPlayer ? "open" : ""}`}>
      <button
        type="button"
        className="add-player-toggle"
        aria-expanded={showAddPlayer}
        aria-controls="add-player-form"
        onClick={()=>setShowAddPlayer(value=>!value)}
      >
        <span><b>+ Agregar Jugador@</b><small>{showAddPlayer ? "Ocultar Formulario" : "Cargar Un Nuevo Jugador@"}</small></span>
        <span className="add-player-toggle-icon" aria-hidden="true">{showAddPlayer ? "⌃" : "⌄"}</span>
      </button>

      {showAddPlayer && <form id="add-player-form" className="add-player-form" onSubmit={savePlayer}>
        <div className="three">
          <input required placeholder="Nombre" value={form.first} onChange={e=>setForm(f=>({...f,first:e.target.value}))}/>
          <input required placeholder="Apellido" value={form.last} onChange={e=>setForm(f=>({...f,last:e.target.value}))}/>
          <select value={form.sex} onChange={e=>setForm(f=>({...f,sex:e.target.value}))}><option value="female">Femenino</option><option value="male">Masculino</option></select>
        </div>
        <div className="three">
          <input placeholder="DNI" value={form.dni} onChange={e=>setForm(f=>({...f,dni:e.target.value}))}/>
          <label className="admin-birth-field"><span>Fecha De Nacimiento</span><input type="date" value={form.birth} onChange={e=>setForm(f=>({...f,birth:e.target.value}))}/></label>
          <select value={form.team} onChange={e=>setForm(f=>({...f,team:e.target.value}))}><option value="">Sin Asignar</option><option value="A">Equipo A</option><option value="B">Equipo B</option><option value="C">Equipo C</option><option value="D">Equipo D</option><option value="E">Equipo E</option></select>
        </div>
        <select value={form.category} onChange={e=>setForm(f=>({...f,category:e.target.value}))}>{editable.map(c=><option key={c.id} value={c.id}>{genderText(c.gender)} · {c.name}</option>)}</select>
        <div className="add-player-form-actions">
          <button type="button" onClick={()=>setShowAddPlayer(false)}>Cancelar</button>
          <button className="primary" disabled={saving}>{saving ? "Agregando..." : "+ Agregar Jugador@"}</button>
        </div>
      </form>}
    </div>
    <div className="toolbar card player-filter-toolbar">
      <input placeholder="Buscar Por Nombre" value={search} onChange={e=>setSearch(e.target.value)}/>
      <details className="multi-category-filter">
        <summary>
          <span>{selectedCategories.length === 0 ? "Sin Categoría" : isAllCategoriesSelected ? "Todas Las Categorías" : selectedCategories.length === 1 ? "1 Categoría Seleccionada" : `${selectedCategories.length} Categorías Seleccionadas`}</span>
          <b aria-hidden="true">⌄</b>
        </summary>
        <div className="multi-category-panel">
          <div className="multi-category-actions">
            <button type="button" className={selectedCategories.length===0?"active":""} onClick={()=>setSelectedCategories([])}>Sin Categoría</button>
            <button type="button" className={isAllCategoriesSelected?"active":""} onClick={()=>setSelectedCategories(visible.map(category=>category.id))}>Todas Las Categorías</button>
          </div>
          <div className="multi-category-options">
            {visible.map(cat=>{
              const checked=selectedCategories.includes(cat.id);
              return <label key={cat.id} className={checked ? "selected" : ""}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={()=>setSelectedCategories(current=>current.includes(cat.id)?current.filter(id=>id!==cat.id):[...current,cat.id])}
                />
                <span>{genderText(cat.gender)} · {cat.name}</span>
              </label>;
            })}
          </div>
          {selectedCategories.length > 0 && <div className="multi-category-selection">
            {selectedCategories.map(id=>{
              const cat=visible.find(item=>item.id===id);
              return cat ? <button type="button" key={id} onClick={()=>setSelectedCategories(current=>current.filter(value=>value!==id))}>× {genderText(cat.gender)} · {cat.name}</button> : null;
            })}
          </div>}
        </div>
      </details>
    </div>
    <div className="player-export-row">
      <button type="button" className="player-export-button" onClick={exportCategorySummary}>
        📊 Exportar Planilla
      </button>
      <span>{selectedCategories.length === 0 ? "Sólo Cantidad De Jugador@s Por Categoría" : isAllCategoriesSelected ? "Incluye Todas Las Categorías y Sus Jugador@s" : `Incluye ${selectedCategories.length} Categoría${selectedCategories.length === 1 ? "" : "s"} y Todos Sus Jugador@s`}</span>
    </div>
    <div className="card player-dynamic-counter"><div><span>Total</span><b>{dynamicCounts.total}</b></div><div><span>Femenino</span><b>{dynamicCounts.female}</b></div><div><span>Masculino</span><b>{dynamicCounts.male}</b></div></div>{msg && <div className="message">{msg}</div>}<div className="player-grid">{list.length ? list.map(p => <PlayerCard key={p.id} player={p} categories={categories} canEdit={profile.role === "super_admin" || can(profile, categories.find(c=>c.id===p.category_id), permissions, true)} canUploadPayment={profile.role === "super_admin"} onEdit={() => setOpen(p)} onPayment={() => setPaymentPlayer(p)} onDelete={() => remove(p)} onShare={() => share(p)}/>) : <Empty text="No Hay Registros."/>}</div>{open && <PlayerEdit player={open} categories={editable} onClose={() => setOpen(null)} onSave={saveEdit} saving={saving} canManageAccount={profile.role === "super_admin"}/>} {paymentPlayer && <SuperAdminReceiptUpload player={paymentPlayer} onClose={() => setPaymentPlayer(null)} onUploaded={() => setMsg("✓ Comprobante Actualizado En El Perfil Del Jugador@.")}/>}</section>;
}
function PlayerAttendanceSummary({playerId}) {
  const [rows,setRows]=useState([]);
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let cancelled=false;
    setLoading(true);
    supabase.from("attendance")
      .select("status,training_sessions(session_date,activity_type,category_id,categories(id,name,gender))")
      .eq("player_id",playerId)
      .then(({data})=>{if(!cancelled){setRows(data||[]);setLoading(false);}});
    return()=>{cancelled=true;};
  },[playerId]);

  const shown=useMemo(()=>[...rows].sort((a,b)=>String(b.training_sessions?.session_date||"").localeCompare(String(a.training_sessions?.session_date||""))),[rows]);
  const counts={
    present:shown.filter(row=>row.status==="present").length,
    late:shown.filter(row=>row.status==="late").length,
    absent:shown.filter(row=>row.status==="absent").length,
  };

  return <section className="player-attendance-summary">
    <div className="player-attendance-summary-head compact">
      <h3>Asistencia</h3>
    </div>

    <div className="player-attendance-kpis">
      <div><b>{counts.present}</b><span>Presentes</span></div>
      <div><b>{counts.late}</b><span>Tardanzas</span></div>
      <div><b>{counts.absent}</b><span>Ausencias</span></div>
    </div>

    {loading?<div className="player-attendance-empty">Cargando Asistencia...</div>:shown.length?<div className="player-attendance-entries">{shown.map((row,index)=>{const s=row.training_sessions||{};const branch=s.categories?.gender?genderText(s.categories.gender):"Sin Rama";return <div className="player-attendance-entry" key={String(s.session_date||"fecha")+":"+String(s.category_id||"cat")+":"+index}>
      <div>
        <b>{dateText(s.session_date)}</b>
        <span>{branch} · {s.categories?.name||"Sin Categoría"} · {TYPES[s.activity_type]?.[1]||"Actividad"}</span>
      </div>
      <strong className={"player-attendance-status "+row.status}>{STATUS[row.status]?.[1]||row.status}</strong>
    </div>;})}</div>:<div className="player-attendance-empty">No Hay Asistencias Registradas.</div>}
  </section>;
}

function PlayerCard({player,categories,canEdit,canUploadPayment=false,onEdit,onPayment,onDelete,onShare}) {
  const [detailOpen,setDetailOpen]=useState(false);
  const cat=categories.find(c=>c.id===player.category_id);
  const branch=cat ? genderText(cat.gender) : genderText(player.sex);
  const category=cat?.name || "Sin Categoría";
  const team=player.team ? `Equipo ${player.team}` : "Sin Asignar";

  useEffect(()=>{
    if(!detailOpen)return;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    return()=>{document.body.style.overflow=previousOverflow;};
  },[detailOpen]);

  function closeDetail(){ setDetailOpen(false); }
  function editPlayer(){ closeDetail(); onEdit(); }
  function uploadPayment(){ closeDetail(); onPayment?.(); }
  function deletePlayer(){ closeDetail(); onDelete(); }

  return <>
    <article
      className="player-card player-card-compact card"
      role="button"
      tabIndex={0}
      aria-label={`Ver Información De ${player.full_name}`}
      onClick={()=>setDetailOpen(true)}
      onKeyDown={e=>{ if(e.key==="Enter"||e.key===" "){ e.preventDefault(); setDetailOpen(true); } }}
    >
      <div className="player-card-summary">
        <Avatar player={player}/>
        <div className="player-card-summary-main">
          <h3>{player.full_name}</h3>
          <p>{branch} · {category} · {team}</p>
          <div className="player-card-access"><span>Código De Acceso</span><b>{player.access_code || "—"}</b></div>
        </div>
        <span className="player-card-open" aria-hidden="true">›</span>
      </div>
    </article>

    {detailOpen && createPortal(<div className="modal player-detail-modal" onClick={closeDetail}>
      <section className="modal-card player-detail-card" onClick={e=>e.stopPropagation()}>
        <div className="modal-head player-detail-modal-head">
          <div className="player-detail-modal-title"><span className="eyebrow">Información Del Jugador@</span><h2>{player.full_name}</h2></div>
          {canUploadPayment && <button type="button" className="player-detail-payment-head" onClick={uploadPayment}>💳 <span>Adjuntar Comprobante</span></button>}
          <button type="button" className="player-detail-close" onClick={closeDetail} aria-label="Cerrar">×</button>
        </div>

        <div className="player-detail-hero">
          <Avatar player={player}/>
          <div>
            <h3>{player.full_name}</h3>
            <p>{branch} · {category} · {team}</p>
          </div>
        </div>

        <div className="player-detail-data">
          <div><span>DNI</span><b>{player.dni || "—"}</b></div>
          <div><span>Edad</span><b>{ageOf(player.birth_date)}</b></div>
          <div><span>Fecha De Nacimiento</span><b>{player.birth_date ? dateText(player.birth_date) : "—"}</b></div>
          <div><span>Código De Acceso</span><b>{player.access_code || "—"}</b></div>
          {player.account_email !== undefined && <div className="player-detail-email"><span>Correo De Cuenta</span><b>{player.account_email || "Sin Cuenta Asociada"}</b></div>}
        </div>

        <PlayerAttendanceSummary playerId={player.id}/>

        <div className="player-detail-actions">
          <button type="button" onClick={onShare}>📤 Compartir</button>
          <button type="button" onClick={() => copyText(player.access_code).catch(()=>{})}>📋 Código</button>
          {canEdit && <>
            <button type="button" onClick={editPlayer}>✏️ Modificar</button>
            <button type="button" className="danger" onClick={deletePlayer}>🗑️ Eliminar</button>
          </>}
        </div>
      </section>
    </div>, document.body)}
  </>;
}
function PlayerEdit({player,categories,onClose,onSave,saving,canManageAccount=false}) { const parts=player.full_name.split(/\s+/); const [data,setData]=useState({first:player.first_name||parts.slice(1).join(" "),last:player.last_name||parts[0]||"",sex:player.sex||"female",dni:player.dni||"",birth:player.birth_date||"",category:player.category_id||categories[0]?.id||"",file:null,password:""}); const [showPassword,setShowPassword]=useState(false); const fileRef=useRef(null); function generateTemporaryPassword(){ const bytes=new Uint32Array(2); crypto.getRandomValues(bytes); const value=`JNN-${bytes[0].toString(36).slice(-4)}-${bytes[1].toString(36).slice(-4)}`; setData(d=>({...d,password:value})); setShowPassword(true); } return createPortal(<div className="modal player-edit-modal"><div className="modal-card player-edit-modal-card"><div className="modal-head"><h2>Modificar Jugador@</h2><button type="button" onClick={onClose}>×</button></div><form onSubmit={e=>{e.preventDefault();onSave(player,data)}}><div className="two"><input value={data.first} onChange={e=>setData(d=>({...d,first:e.target.value}))}/><input value={data.last} onChange={e=>setData(d=>({...d,last:e.target.value}))}/></div><div className="two"><select value={data.sex} onChange={e=>setData(d=>({...d,sex:e.target.value}))}><option value="female">Femenino</option><option value="male">Masculino</option></select><input value={data.dni} placeholder="DNI" onChange={e=>setData(d=>({...d,dni:e.target.value}))}/></div><input type="date" value={data.birth} onChange={e=>setData(d=>({...d,birth:e.target.value}))}/><select value={data.category} onChange={e=>setData(d=>({...d,category:e.target.value}))}>{categories.map(c=><option key={c.id} value={c.id}>{genderText(c.gender)} · {c.name}</option>)}</select><label className="selfie-field"><span>Selfie</span><span className="file-button" onClick={() => fileRef.current?.click()}>📷 Cambiar Selfie</span><input ref={fileRef} className="hidden-file" type="file" accept="image/*" capture="user" onChange={e=>setData(d=>({...d,file:e.target.files?.[0]||null}))}/>{data.file&&<span className="file-name">✓ {data.file.name}</span>}</label>{canManageAccount&&player.user_id&&<div className="card player-password-admin"><label className="field-label">Nueva Contraseña Temporal<input type={showPassword?"text":"password"} minLength={8} autoComplete="new-password" placeholder="Dejar Vacío Para Mantener La Actual" value={data.password} onChange={e=>setData(d=>({...d,password:e.target.value}))}/></label><div className="player-password-actions"><button type="button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?"🙈 Ocultar":"👁 Mostrar"}</button><button type="button" onClick={generateTemporaryPassword}>🎲 Generar</button></div><small>La Contraseña Actual No Puede Consultarse. Si Completás Este Campo, Se Reemplaza Al Guardar.</small></div>}<div className="form-actions"><button type="button" onClick={onClose}>Cancelar</button><button className="primary" disabled={saving}>Guardar</button></div></form></div></div>, document.body); }

function History({profile,categories,permissions,players,refresh}) {
  const monthStart=`${today().slice(0,7)}-01`;
  const [sessions,setSessions]=useState([]),[historyAttendance,setHistoryAttendance]=useState([]),[selected,setSelected]=useState(null),[rows,setRows]=useState([]),[originalRows,setOriginalRows]=useState([]),[historySaving,setHistorySaving]=useState(false),[selectedCategory,setSelectedCategory]=useState(null),[msg,setMsg]=useState(""),[historyRoster,setHistoryRoster]=useState({}),[historySessionDate,setHistorySessionDate]=useState("");
  const [showReport,setShowReport]=useState(false),[reportCategory,setReportCategory]=useState(categories[0]?.id||""),[reportFrom,setReportFrom]=useState(monthStart),[reportTo,setReportTo]=useState(today()),[reportBusy,setReportBusy]=useState(false);

  async function load(){
    const r=await supabase.from("training_sessions").select("*, categories(id,name,gender)").order("session_date",{ascending:false});
    if(r.error){setMsg(errorText(r.error));return;}
    const nextSessions=r.data||[];
    setSessions(nextSessions);
    if(!nextSessions.length){setHistoryAttendance([]);return;}
    const a=await supabase.from("attendance").select("session_id,player_id,status");
    if(a.error)setMsg(errorText(a.error)); else {
      const visibleSessionIds=new Set(nextSessions.map(session=>session.id));
      setHistoryAttendance((a.data||[]).filter(row=>visibleSessionIds.has(row.session_id)));
    }
  }
  useEffect(()=>{void load()},[]);
  useEffect(()=>{if(!reportCategory&&categories[0]?.id)setReportCategory(categories[0].id)},[categories,reportCategory]);

  const sessionById = useMemo(() => Object.fromEntries(sessions.map(session=>[session.id,session])), [sessions]);
  const isMasterCategory=category=>/^Master\b/i.test(String(category?.name||"").trim());
  const institutionStats = attendanceStats(historyAttendance);
  const institutionPlayerCount = useMemo(() => new Set(historyAttendance.map(row=>row.player_id)).size, [historyAttendance]);
  const institutionFemaleRows = useMemo(() => historyAttendance.filter(row=>{
    const category=sessionById[row.session_id]?.categories;
    return gender(category?.gender)==="female"&&!isMasterCategory(category);
  }), [historyAttendance,sessionById]);
  const institutionMaleRows = useMemo(() => historyAttendance.filter(row=>{
    const category=sessionById[row.session_id]?.categories;
    return gender(category?.gender)==="male"&&!isMasterCategory(category);
  }), [historyAttendance,sessionById]);
  const institutionMasterRows = useMemo(() => historyAttendance.filter(row=>isMasterCategory(sessionById[row.session_id]?.categories)), [historyAttendance,sessionById]);
  const canSeeFemaleBranch = profile.role==="super_admin" || categories.some(category=>gender(category.gender)==="female"&&!isMasterCategory(category));
  const canSeeMaleBranch = profile.role==="super_admin" || categories.some(category=>gender(category.gender)==="male"&&!isMasterCategory(category));
  const canSeeMasterBranch = profile.role==="super_admin" || categories.some(isMasterCategory);
  const visibleBranchCount = Number(canSeeFemaleBranch) + Number(canSeeMaleBranch) + Number(canSeeMasterBranch);

  function exportInstitutionReport(){
    const categoryRows=categories.map(category=>{
      const categorySessions=sessions.filter(session=>session.category_id===category.id);
      const categorySessionIds=new Set(categorySessions.map(session=>session.id));
      const categoryAttendance=historyAttendance.filter(row=>categorySessionIds.has(row.session_id));
      const stats=attendanceStats(categoryAttendance);
      return {
        gender:genderText(category.gender),
        category:category.name,
        sessions:categorySessions.length,
        records:stats.total,
        present:stats.present,
        late:stats.late,
        absent:stats.absent,
        presentPct:stats.presentPct,
        latePct:stats.latePct,
        absentPct:stats.absentPct,
      };
    });
    exportInstitutionAttendanceWorkbook({
      appName:APP_NAME,
      exportDate:new Date().toLocaleString("es-AR",{timeZone:"America/Argentina/Mendoza"}),
      general:{
        sessions:sessions.length,
        players:institutionPlayerCount,
        ...institutionStats,
      },
      female:{
        sessions:sessions.filter(session=>gender(session.categories?.gender)==="female").length,
        players:new Set(institutionFemaleRows.map(row=>row.player_id)).size,
        ...attendanceStats(institutionFemaleRows),
      },
      male:{
        sessions:sessions.filter(session=>gender(session.categories?.gender)==="male").length,
        players:new Set(institutionMaleRows.map(row=>row.player_id)).size,
        ...attendanceStats(institutionMaleRows),
      },
      categoryRows,
      filename:`asistencia-institucional-${today()}.xlsx`,
    });
  }

  async function openSession(s){
    const [a, roster] = await Promise.all([
      supabase.from("attendance").select("player_id,status").eq("session_id",s.id),
      supabase.rpc("get_attendance_session_roster", { p_session_id: s.id }),
    ]);
    const loadedRows=a.data||[];
    const rosterRows=roster.data||[];
    const statusByPlayer=Object.fromEntries(loadedRows.map(row=>[row.player_id,row.status]));
    const playerIds=[...new Set([...rosterRows.map(player=>player.id),...loadedRows.map(row=>row.player_id)])];
    const editableRows=playerIds.map(player_id=>({player_id,status:statusByPlayer[player_id]||null}));
    setRows(editableRows);
    setOriginalRows(editableRows.map(row=>({...row})));
    setHistoryRoster(Object.fromEntries(rosterRows.map(player=>[player.id,player])));
    setMsg("");
    setHistorySessionDate(s.session_date || "");
    setSelected(s);
  }

  async function remove(){
    if(!selected || !confirm("¿Eliminar Definitivamente Este Registro y Su Asistencia?")) return;
    await supabase.from("attendance").delete().eq("session_id",selected.id);
    const r=await supabase.from("training_sessions").delete().eq("id",selected.id);
    if(r.error)setMsg(errorText(r.error));
    else { setSelected(null); setRows([]); setOriginalRows([]); await load(); await refresh(); setMsg("✓ Registro Eliminado."); }
  }

  const historyChangedRows = useMemo(() => {
    const originalByPlayer = Object.fromEntries(originalRows.map(row=>[row.player_id,row.status]));
    return rows.filter(row => originalByPlayer[row.player_id] !== row.status);
  }, [rows, originalRows]);

  function closeHistorySession() {
    const dateChanged=!!selected && historySessionDate!==selected.session_date;
    if ((historyChangedRows.length || dateChanged) && !window.confirm("Hay Cambios Sin Guardar. ¿Querés Descartarlos y Volver?")) return;
    setSelected(null);
    setRows([]);
    setOriginalRows([]);
    setHistorySessionDate("");
    setMsg("");
  }

  async function saveHistoryChanges() {
    if (!selected || historySaving) return;
    const dateChanged=historySessionDate!==selected.session_date;
    if (!historyChangedRows.length && !dateChanged) {
      setMsg("No Hay Cambios Para Guardar.");
      return;
    }
    if(dateChanged && !historySessionDate){
      setMsg("Seleccioná Una Fecha Válida.");
      return;
    }

    const count = historyChangedRows.length;
    const changes=[];
    if(dateChanged)changes.push(`la fecha de ${dateText(selected.session_date)} a ${dateText(historySessionDate)}`);
    if(count)changes.push(`${count} estado${count===1?"":"s"} de asistencia`);
    if (!window.confirm(`Vas A Modificar Un Registro Ya Guardado (${changes.join(" y ")}). ¿Deseás Guardar Los Cambios?`)) return;

    setHistorySaving(true);
    setMsg("");
    try {
      if(dateChanged){
        const updatedSession=await supabase
          .from("training_sessions")
          .update({session_date:historySessionDate})
          .eq("id",selected.id)
          .select("*, categories(id,name,gender)")
          .single();
        if(updatedSession.error)throw updatedSession.error;
        setSelected(updatedSession.data);
        setSessions(current=>current.map(session=>session.id===selected.id?updatedSession.data:session));
      }

      const rowsToUpsert=historyChangedRows.filter(row=>row.status);
      const rowsToDelete=historyChangedRows.filter(row=>!row.status);

      if(rowsToUpsert.length){
        const result = await supabase
          .from("attendance")
          .upsert(
            rowsToUpsert.map(row=>({
              session_id:selected.id,
              player_id:row.player_id,
              status:row.status,
            })),
            {onConflict:"session_id,player_id"},
          );
        if (result.error) throw result.error;
      }

      if(rowsToDelete.length){
        const removed=await supabase
          .from("attendance")
          .delete()
          .eq("session_id",selected.id)
          .in("player_id",rowsToDelete.map(row=>row.player_id));
        if(removed.error) throw removed.error;
      }

      const verify = await supabase.from("attendance").select("player_id,status").eq("session_id",selected.id);
      if (verify.error) throw verify.error;
      const verifiedStatusByPlayer=Object.fromEntries((verify.data||[]).map(row=>[row.player_id,row.status]));
      const verifiedRows=rows.map(row=>({...row,status:verifiedStatusByPlayer[row.player_id]||null}));
      setRows(verifiedRows);
      setOriginalRows(verifiedRows.map(row=>({...row})));
      setMsg("✓ Cambios Del Registro Guardados.");
      await Promise.all([refresh(),load()]);
    } catch (error) {
      const text=errorText(error);
      setMsg(error?.code==="23505" ? "Ya Existe Una Sesión De Esta Categoría y Actividad En La Fecha Elegida." : text);
    } finally {
      setHistorySaving(false);
    }
  }

  async function exportReport(){
    setMsg("");
    if(!reportCategory){setMsg("Seleccioná Una Categoría Para Exportar.");return;}
    if(!reportFrom||!reportTo){setMsg("Seleccioná La Fecha Desde y Hasta.");return;}
    if(reportFrom>reportTo){setMsg("La Fecha Desde No Puede Ser Posterior A La Fecha Hasta.");return;}

    setReportBusy(true);
    try{
      const category=categories.find(item=>item.id===reportCategory);
      const sr=await supabase.from("training_sessions")
        .select("id,session_date,activity_type,opponent,event_location,categories(id,name,gender)")
        .eq("category_id",reportCategory)
        .gte("session_date",reportFrom)
        .lte("session_date",reportTo)
        .order("session_date",{ascending:true});
      if(sr.error)throw sr.error;
      const reportSessions=sr.data||[];
      if(!reportSessions.length){setMsg("No Hay Registros De Asistencia Para Esa Categoría En El Período Elegido.");return;}

      const sessionIds=reportSessions.map(s=>s.id);
      const ar=await supabase.from("attendance").select("session_id,player_id,status").in("session_id",sessionIds);
      if(ar.error)throw ar.error;
      const attendance=ar.data||[];

      const rosterResults=await Promise.all(reportSessions.map(s=>supabase.rpc("get_attendance_session_roster",{p_session_id:s.id})));
      const nameById=new Map(players.map(player=>[player.id,player.full_name||"Jugador@"]));
      rosterResults.forEach(result=>(result.data||[]).forEach(player=>nameById.set(player.id,player.full_name||"Jugador@")));

      const playerIds=[...new Set(attendance.map(row=>row.player_id))].sort((a,b)=>(nameById.get(a)||"").localeCompare(nameById.get(b)||"","es"));
      let latestPaidByPlayer={};
      if(playerIds.length){
        const paymentResult=await supabase
          .from("monthly_payments")
          .select("player_id,period_month,validation_status")
          .in("player_id",playerIds)
          .eq("validation_status","validated")
          .order("period_month",{ascending:false});
        if(paymentResult.error)throw paymentResult.error;
        latestPaidByPlayer=Object.fromEntries((paymentResult.data||[]).reduce((entries,payment)=>{
          if(!entries.some(([playerId])=>playerId===payment.player_id))entries.push([payment.player_id,payment.period_month]);
          return entries;
        },[]));
      }
      const statusByKey=new Map(attendance.map(row=>[`${row.session_id}:${row.player_id}`,row.status]));
      const statusLabel={present:"Presente",late:"Tarde",absent:"Ausente"};
      const totals={present:0,late:0,absent:0};

      const playerRows=playerIds.map(playerId=>{
        let present=0,late=0,absent=0;
        const statuses=reportSessions.map(session=>{
          const status=statusByKey.get(`${session.id}:${playerId}`);
          if(status==="present"){present++;totals.present++;}
          else if(status==="late"){late++;totals.late++;}
          else if(status==="absent"){absent++;totals.absent++;}
          return statusLabel[status]||"—";
        });
        return {name:nameById.get(playerId)||"Jugador@",payment:paymentPeriodLabel(latestPaidByPlayer[playerId]),statuses,present,late,absent};
      });

      const sessionColumns=reportSessions.map(session=>({
        id:session.id,
        label:`${dateText(session.session_date)} · ${TYPES[session.activity_type]?.[1]||"Actividad"}`,
      }));
      const categoryLabel=category?`${genderText(category.gender)} · ${category.name}`:"Categoría";
      const safeName=(category?.name||"categoria").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");

      exportAttendanceWorkbook({
        appName:APP_NAME,
        categoryLabel,
        periodLabel:`${dateText(reportFrom)} → ${dateText(reportTo)}`,
        exportDate:new Date().toLocaleString("es-AR",{timeZone:"America/Argentina/Mendoza"}),
        sessionColumns,
        playerRows,
        totals,
        filename:`informe-asistencia-${safeName||"categoria"}-${reportFrom}-a-${reportTo}.xlsx`,
      });
      setMsg("✓ Informe Exportado Correctamente.");
    }catch(e){
      setMsg(errorText(e));
    }finally{
      setReportBusy(false);
    }
  }

  if(selected) return <section>
    <div className="back-row"><button className="back-btn" onClick={closeHistorySession}>← Volver A La Categoría</button><span>{dateText(selected.session_date)}</span></div>
    <div className="card session-detail">
      <div className="detail-head">
        <div>
          <span className="eyebrow">{TYPES[selected.activity_type]?.[1]}</span>
          <h2>{TYPES[selected.activity_type]?.[0]} {selected.categories?.gender ? `${genderText(selected.categories.gender)} · ` : ""}{selected.categories?.name}</h2>
          <p>{selected.activity_type === "match" ? `Vs. ${selected.opponent || "—"}${selected.event_location ? ` · ${selected.event_location}` : ""}` : selected.activity_type === "tournament" ? `${selected.tournament_location || selected.event_location || "—"} · ${dateText(selected.tournament_start_date || selected.session_date)} → ${dateText(selected.tournament_end_date || selected.session_date)}` : "Registro De Entrenamiento"}</p>
          {can(profile, selected.categories, permissions, true) && <label className="history-session-date-editor"><span>Fecha De La Sesión</span><input type="date" value={historySessionDate} disabled={historySaving} onChange={e=>{setHistorySessionDate(e.target.value);setMsg("");}}/></label>}
        </div>
        <div className="record-actions">{can(profile, selected.categories, permissions, true) && <button className="danger" onClick={remove}>🗑️ Eliminar</button>}</div>
      </div>
      <AttendanceAnalytics
        title="Resumen Del Entrenamiento"
        subtitle="Asistencia, Tardanzas e Inasistencias De Esta Sesión."
        rows={rows}
        sessionsCount={1}
        playersCount={rows.length}
        compact
      />
      {selected.observation && <div className="history-observation card">
        <span>📝 Observaciones De La Sesión</span>
        <p>{selected.observation}</p>
      </div>}
            <div className="simple-list">{rows.map(r=>{const p=players.find(x=>x.id===r.player_id)||historyRoster[r.player_id];return <div className="history-row" key={r.player_id}><Avatar player={p}/><div className="grow"><b>{p?.full_name || "Jugador@"}</b></div><StatusButtons value={r.status} disabled={historySaving || !can(profile, selected.categories, permissions, true)} onChange={status=>{setRows(current=>current.map(row=>row.player_id===r.player_id?{...row,status}:row));setMsg("");}}/></div>})}</div>
      {can(profile, selected.categories, permissions, true) && <div className="history-save-actions">
        <button type="button" className="primary wide" disabled={historySaving || (!historyChangedRows.length && historySessionDate===selected.session_date)} onClick={saveHistoryChanges}>
          {historySaving ? "Guardando..." : "Guardar Cambios"}
        </button>
        {(historyChangedRows.length>0 || historySessionDate!==selected.session_date) && <small>Los Cambios Todavía No Se Guardaron.</small>}
      </div>}
    </div>
    {msg&&<div className="message">{msg}</div>}
  </section>;

  const categoryVariantRank=name=>{
    const text=String(name||"").trim();
    const suffix=text.match(/\s([A-Z])$/i);
    return suffix ? suffix[1].toUpperCase().charCodeAt(0)-64 : 0;
  };
  const categoryBaseRank=name=>{
    const text=String(name||"").trim();
    const sub=text.match(/Sub\s*(\d+)/i);
    if(sub)return Number(sub[1]);
    if(/^Primera\b/i.test(text))return 90;
    return 80;
  };
  const sportCategorySort=(a,b)=>{
    const variant=categoryVariantRank(a.name)-categoryVariantRank(b.name);
    if(variant!==0)return variant;
    const base=categoryBaseRank(a.name)-categoryBaseRank(b.name);
    if(base!==0)return base;
    return String(a.name||"").localeCompare(String(b.name||""),"es",{numeric:true});
  };
  const femaleHistoryCategories=categories.filter(category=>gender(category.gender)==="female"&&!isMasterCategory(category)).sort(sportCategorySort);
  const maleHistoryCategories=categories.filter(category=>gender(category.gender)==="male"&&!isMasterCategory(category)).sort(sportCategorySort);
  const masterHistoryCategories=categories.filter(isMasterCategory).sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),"es",{numeric:true}));

  if(selectedCategory){
    const category=categories.find(item=>item.id===selectedCategory);
    const categorySessions=sessions.filter(session=>session.category_id===selectedCategory);
    return <section className="history-category-view">
      <div className="back-row">
        <button className="back-btn" onClick={()=>setSelectedCategory(null)}>← Todas Las Categorías</button>
        <span>{categorySessions.length} Registro{categorySessions.length===1?"":"s"}</span>
      </div>
      <div className="history-category-title">
        <span>{category?.gender==="female"?"♀":"♂"}</span>
        <div><h2>{category?genderText(category.gender):"Rama"} · {category?.name||"Categoría"}</h2><p>Todas Las Asistencias Cargadas De Esta Categoría.</p></div>
      </div>
      <AttendanceAnalytics
        title="Resumen De La Categoría"
        subtitle="Promedios Acumulados De Todas Las Asistencias Cargadas."
        rows={historyAttendance.filter(row=>categorySessions.some(session=>session.id===row.session_id))}
        sessionsCount={categorySessions.length}
        playersCount={new Set(historyAttendance.filter(row=>categorySessions.some(session=>session.id===row.session_id)).map(row=>row.player_id)).size}
      />
      <div className="session-list">
        {categorySessions.length ? categorySessions.map(s=><button key={s.id} className="session-card card" onClick={()=>openSession(s)}>
          <span className="session-icon">{TYPES[s.activity_type]?.[0]}</span>
          <div className="grow"><b>{dateText(s.session_date)}</b><span>{TYPES[s.activity_type]?.[1]}{s.opponent ? ` · Vs. ${s.opponent}` : ""}</span></div>
          <span>→</span>
        </button>) : <Empty text="Todavía No Hay Asistencias Cargadas En Esta Categoría."/>}
      </div>
    </section>;
  }

  return <section>
    <PageTitle title="Historial" text="Consultá Las Asistencias Por Categoría O Exportá Un Informe."/>

    <div className={`card history-report ${showReport?"open":""}`}>
      <button type="button" className="history-report-toggle" onClick={()=>setShowReport(value=>!value)} aria-expanded={showReport}>
        <span><b>📊 Exportar Informe</b><small>{showReport?"Ocultar Opciones":"Categoría y Período De Tiempo"}</small></span>
        <span aria-hidden="true">{showReport?"⌃":"⌄"}</span>
      </button>
      {showReport&&<div className="history-report-form">
        <label><span>Categoría</span><select value={reportCategory} onChange={e=>setReportCategory(e.target.value)}><option value="">Seleccioná Una Categoría</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{genderText(cat.gender)} · {cat.name}</option>)}</select></label>
        <div className="history-report-dates">
          <label><span>Desde</span><input type="date" value={reportFrom} max={reportTo||undefined} onChange={e=>setReportFrom(e.target.value)}/></label>
          <label><span>Hasta</span><input type="date" value={reportTo} min={reportFrom||undefined} onChange={e=>setReportTo(e.target.value)}/></label>
        </div>
        <button type="button" className="primary history-export-button" disabled={reportBusy} onClick={exportReport}>{reportBusy?"Generando...":"📥 Exportar XLSX"}</button>
      </div>}
    </div>

    {profile.role==="super_admin" && <div className="card institution-export-card">
      <div>
        <b>🏛️ Asistencia Total De La Institución</b>
        <small>General + Femenino + Masculino + Detalle Por Categoría.</small>
      </div>
      <button type="button" className="primary" onClick={exportInstitutionReport} disabled={!historyAttendance.length}>📥 Exportar Planilla Institucional</button>
    </div>}

    {profile.role==="super_admin" && <AttendanceAnalytics
      title="Resumen General De La Institución"
      subtitle="Totales y Promedios Acumulados De Todo El Historial Disponible."
      rows={historyAttendance}
      sessionsCount={sessions.length}
      playersCount={institutionPlayerCount}
    />}

    <div className={`attendance-branch-grid ${visibleBranchCount===1?"single":""}`}>
      {canSeeFemaleBranch && <AttendanceAnalytics
        title="Femenino"
        subtitle="Resumen Acumulado De Las Categorías Femeninas."
        rows={institutionFemaleRows}
        sessionsCount={sessions.filter(session=>gender(session.categories?.gender)==="female"&&!isMasterCategory(session.categories)).length}
        playersCount={new Set(institutionFemaleRows.map(row=>row.player_id)).size}
        compact
      />}
      {canSeeMaleBranch && <AttendanceAnalytics
        title="Masculino"
        subtitle="Resumen Acumulado De Las Categorías Masculinas."
        rows={institutionMaleRows}
        sessionsCount={sessions.filter(session=>gender(session.categories?.gender)==="male"&&!isMasterCategory(session.categories)).length}
        playersCount={new Set(institutionMaleRows.map(row=>row.player_id)).size}
        compact
      />}
      {canSeeMasterBranch && <AttendanceAnalytics
        title="Master"
        subtitle="Resumen Acumulado De Las Categorías Master."
        rows={institutionMasterRows}
        sessionsCount={sessions.filter(session=>isMasterCategory(session.categories)).length}
        playersCount={new Set(institutionMasterRows.map(row=>row.player_id)).size}
        compact
      />}
    </div>

    {msg&&<div className="message">{msg}</div>}

    <div className="history-categories-heading">
      <div><h3>Categorías</h3><span>{categories.length} Disponibles</span></div>
      <small>Entrá A Una Categoría Para Ver Todas Sus Asistencias.</small>
    </div>

    <div className="history-category-columns">
      <div className="history-category-column">
        <div className="history-category-column-title"><span>♀</span><b>Femenino</b></div>
        <div className="history-category-stack">{femaleHistoryCategories.map(category=>{
        const count=sessions.filter(session=>session.category_id===category.id).length;
        return <button type="button" className="card history-category-card" key={category.id} onClick={()=>setSelectedCategory(category.id)}>
          <span className="history-category-icon">{category.gender==="female"?"♀":"♂"}</span>
          <div><b>{category.name}</b><span>{genderText(category.gender)} · {count} Registro{count===1?"":"s"}</span></div>
          <strong>›</strong>
        </button>;
      })}</div>
      </div>
      <div className="history-category-column">
        <div className="history-category-column-title"><span>♂</span><b>Masculino</b></div>
        <div className="history-category-stack">{maleHistoryCategories.map(category=>{
        const count=sessions.filter(session=>session.category_id===category.id).length;
        return <button type="button" className="card history-category-card" key={category.id} onClick={()=>setSelectedCategory(category.id)}>
          <span className="history-category-icon">{category.gender==="female"?"♀":"♂"}</span>
          <div><b>{category.name}</b><span>{genderText(category.gender)} · {count} Registro{count===1?"":"s"}</span></div>
          <strong>›</strong>
        </button>;
      })}</div>
      </div>
    </div>
    {masterHistoryCategories.length>0&&<div className="history-master-section">
      <div className="history-master-title"><b>Master</b></div>
      <div className="history-master-grid">{masterHistoryCategories.map(category=>{
        const count=sessions.filter(session=>session.category_id===category.id).length;
        return <button type="button" className="card history-category-card" key={category.id} onClick={()=>setSelectedCategory(category.id)}>
          <span className="history-category-icon">{category.gender==="female"?"♀":"♂"}</span>
          <div><b>{category.name}</b><span>{genderText(category.gender)} · {count} Registro{count===1?"":"s"}</span></div>
          <strong>›</strong>
        </button>;
      })}</div>
    </div>}
  </section>;
}

function AdminUsers({ profile }) {
  const [admins,setAdmins]=useState([]),[first,setFirst]=useState(""),[last,setLast]=useState(""),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[msg,setMsg]=useState(""),[saving,setSaving]=useState(false),[showCreate,setShowCreate]=useState(false),[detailAdmin,setDetailAdmin]=useState(null);
  const [editing,setEditing]=useState(null),[editName,setEditName]=useState(""),[editEmail,setEditEmail]=useState(""),[editPassword,setEditPassword]=useState(""),[editActive,setEditActive]=useState(true),[editCanApprovePayments,setEditCanApprovePayments]=useState(false);
  async function load(){const r=await supabase.rpc("get_superadmin_professor_accounts");if(!r.error)setAdmins(Array.isArray(r.data)?r.data:[]);}
  useEffect(()=>{if(profile.role==='super_admin')load()},[profile.role]);
  if(profile.role!=="super_admin")return null;
  async function create(e){e.preventDefault();setMsg("");if(!first.trim()||!last.trim()||!email.trim()||password.length<8){setMsg("Completá Nombre, Apellido, Correo y Una Contraseña De Al Menos 8 Caracteres.");return;}setSaving(true);try{const {data,error}=await supabase.functions.invoke("create-professor",{body:{first_name:first.trim(),last_name:last.trim(),email:email.trim(),password}});if(error||!data?.ok)throw error||new Error(data?.error||"No Se Pudo Crear La Cuenta.");setFirst("");setLast("");setEmail("");setPassword("");setShowCreate(false);setMsg("✓ Cuenta De Profe Creada, Aprobada y Lista Para Ingresar.");await load();}catch(e){setMsg(errorText(e));}finally{setSaving(false)}}
  function beginEdit(a){setDetailAdmin(null);setEditing(a);setEditName(a.full_name||"");setEditEmail(a.email||"");setEditPassword("");setEditActive(a.active!==false);setEditCanApprovePayments(a.can_approve_payments===true);setMsg("");}
  async function saveEdit(e){
    e.preventDefault(); if(!editing)return; setSaving(true);setMsg("");
    try{
      const profileUpdate=await supabase.rpc("superadmin_update_professor",{p_professor_id:editing.professor_id,p_full_name:editName.trim(),p_active:editActive});
      if(profileUpdate.error)throw profileUpdate.error;
      const paymentPermissionUpdate=await supabase.from("profiles").update({can_approve_payments:editCanApprovePayments}).eq("id",editing.professor_id).eq("role","admin");
      if(paymentPermissionUpdate.error)throw paymentPermissionUpdate.error;
      const authUpdate=await supabase.functions.invoke("update-professor-account",{body:{user_id:editing.professor_id,email:editEmail.trim(),password:editPassword}});
      if(authUpdate.error||!authUpdate.data?.ok)throw authUpdate.error||new Error(authUpdate.data?.error||"No Se Pudo Actualizar La Cuenta.");
      setEditing(null);setMsg("✓ Información Del Profe Actualizada.");await load();
    }catch(e){setMsg(errorText(e));}finally{setSaving(false);}
  }
  async function toggleActive(a){
    const nextActive=!a.active;
    setSaving(true);setMsg("");
    try{
      const r=await supabase.rpc("superadmin_update_professor",{p_professor_id:a.professor_id,p_full_name:a.full_name||"Profe",p_active:nextActive});
      if(r.error)throw r.error;
      setMsg(nextActive?"✓ Profe Activado Correctamente.":"✓ Profe Inactivado Correctamente.");
      setDetailAdmin(current=>current?.professor_id===a.professor_id?{...current,active:nextActive}:current);
      await load();
    }catch(e){setMsg(errorText(e));}finally{setSaving(false);}
  }
  async function removeAdmin(a){
    if(!window.confirm(`¿Eliminar Definitivamente A ${a.full_name||"Este Profe"}? Esta Acción Elimina Su Cuenta De Acceso.`))return;
    setSaving(true);setMsg("");
    try{const r=await supabase.functions.invoke("delete-professor",{body:{user_id:a.professor_id}});if(r.error||!r.data?.ok)throw r.error||new Error(r.data?.error||"No Se Pudo Eliminar El Profe.");setMsg("✓ Profe Eliminado Correctamente.");if(editing?.professor_id===a.professor_id)setEditing(null);if(detailAdmin?.professor_id===a.professor_id)setDetailAdmin(null);await load();}catch(e){setMsg(errorText(e));}finally{setSaving(false);}
  }
  return <section>
    <PageTitle title="Profes" text="Creá, Consultá, Modificá y Eliminá Las Cuentas De Los Profes."/>

    <div className={`card professor-create-collapsible ${showCreate?"open":""}`}>
      <button
        type="button"
        className="professor-create-toggle"
        aria-expanded={showCreate}
        aria-controls="professor-create-form"
        onClick={()=>setShowCreate(value=>!value)}
      >
        <span>
          <b>+ Crear Cuenta De Profe</b>
          <small>{showCreate?"Ocultar Formulario":"Crear Una Cuenta Nueva"}</small>
        </span>
        <span className="professor-create-toggle-icon" aria-hidden="true">{showCreate?"⌃":"⌄"}</span>
      </button>

      {showCreate&&<form id="professor-create-form" className="professor-create-form" onSubmit={create}>
        <div className="two">
          <input required placeholder="Nombre" value={first} onChange={e=>setFirst(e.target.value)}/>
          <input required placeholder="Apellido" value={last} onChange={e=>setLast(e.target.value)}/>
        </div>
        <div className="two">
          <input required type="email" placeholder="Correo Electrónico" value={email} onChange={e=>setEmail(e.target.value)}/>
          <PasswordInput required minLength={8} autoComplete="new-password" placeholder="Contraseña Inicial" value={password} onChange={e=>setPassword(e.target.value)}/>
        </div>
        <div className="professor-create-actions">
          <button type="button" onClick={()=>setShowCreate(false)}>Cancelar</button>
          <button className="primary" disabled={saving}>{saving?"Creando...":"+ Crear Cuenta De Profe"}</button>
        </div>
      </form>}
    </div>

    {msg&&<div className="message">{msg}</div>}

    <div className="professor-list-heading">
      <div><b>{admins.length}</b><span>{admins.length===1?"Profe":"Profes"}</span></div>
      <small>Tocá Un Profe Para Ver Sus Datos</small>
    </div>

    <div className="professor-management-grid professor-compact-grid">
      {admins.length?admins.map(a=><article
        className="card professor-account-card professor-account-compact"
        key={a.professor_id}
        role="button"
        tabIndex={0}
        aria-label={`Ver Datos De ${a.full_name||"Profe"}`}
        onClick={()=>setDetailAdmin(a)}
        onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();setDetailAdmin(a);}}}
      >
        <div className="professor-compact-summary">
          <div className="professor-account-avatar">👨‍🏫</div>
          <div className="professor-compact-main">
            <h3>{a.full_name||"Profe"}</h3>
            <p>{a.email||"Sin Correo Asociado"}</p>
          </div>
          <span className={`professor-status ${a.active&&a.approval_status==="approved"?"active":"pending"}`}>{a.active?"Activo":"Inactivo"}</span>
          <span className="professor-card-open" aria-hidden="true">›</span>
        </div>
      </article>):<Empty text="Todavía No Hay Profes Creados."/>}
    </div>

    {detailAdmin&&<div className="modal professor-detail-modal" onClick={()=>setDetailAdmin(null)}>
      <section className="modal-card professor-detail-card" onClick={e=>e.stopPropagation()}>
        <div className="modal-head">
          <div><span className="eyebrow">Información Del Profe</span><h2>{detailAdmin.full_name||"Profe"}</h2></div>
          <button type="button" onClick={()=>setDetailAdmin(null)} aria-label="Cerrar">×</button>
        </div>

        <div className="professor-detail-hero">
          <div className="professor-account-avatar">👨‍🏫</div>
          <div>
            <h3>{detailAdmin.full_name||"Profe"}</h3>
            <p>{detailAdmin.email||"Sin Correo Asociado"}</p>
          </div>
          <span className={`professor-status ${detailAdmin.active&&detailAdmin.approval_status==="approved"?"active":"pending"}`}>{detailAdmin.active?"Activo":"Inactivo"}</span>
        </div>

        <div className="professor-detail-data">
          <div className="professor-detail-email"><span>Correo De Cuenta</span><b>{detailAdmin.email||"—"}</b></div>
          <div><span>Estado</span><b>{detailAdmin.active?"Activo":"Inactivo"}</b></div>
          <div><span>Aprobación</span><b>{detailAdmin.approval_status||"—"}</b></div>
          <div><span>Puede Aprobar Pagos</span><b>{detailAdmin.can_approve_payments?"Sí":"No"}</b></div>
        </div>

        <div className="professor-detail-actions">
          <button
            type="button"
            className={detailAdmin.active?"professor-toggle active":"professor-toggle inactive"}
            disabled={saving}
            onClick={()=>toggleActive(detailAdmin)}
          >{detailAdmin.active?"⏸️ Inactivar":"▶️ Activar"}</button>
          <button type="button" onClick={()=>beginEdit(detailAdmin)}>✏️ Modificar</button>
          <button type="button" className="danger" disabled={saving} onClick={()=>removeAdmin(detailAdmin)}>🗑️ Eliminar</button>
        </div>
      </section>
    </div>}

    {editing&&<div className="modal"><div className="modal-card professor-edit-modal"><div className="modal-head"><div><h2>Modificar Profe</h2><small>{editing.full_name}</small></div><button type="button" onClick={()=>setEditing(null)}>×</button></div><form onSubmit={saveEdit}>
      <label className="field-label">Nombre y Apellido<input required value={editName} onChange={e=>setEditName(e.target.value)}/></label>
      <label className="field-label">Correo Electrónico<input required type="email" value={editEmail} onChange={e=>setEditEmail(e.target.value)}/></label>
      <label className="field-label">Nueva Contraseña<PasswordInput minLength={8} autoComplete="new-password" placeholder="Dejar Vacío Para Mantener La Actual" value={editPassword} onChange={e=>setEditPassword(e.target.value)}/></label>
      <label className="professor-active-toggle"><input type="checkbox" checked={editActive} onChange={e=>setEditActive(e.target.checked)}/><span>Cuenta Activa</span></label>
      <label className="professor-active-toggle"><input type="checkbox" checked={editCanApprovePayments} onChange={e=>setEditCanApprovePayments(e.target.checked)}/><span>Puede Aprobar Pagos</span></label>
      <small className="professor-security-note">Por Seguridad, La Contraseña Actual Nunca Se Puede Ver. Sí Podés Reemplazarla Por Una Nueva.</small>
      <div className="form-actions"><button type="button" onClick={()=>setEditing(null)}>Cancelar</button><button className="primary" disabled={saving}>{saving?"Guardando...":"Guardar Cambios"}</button></div>
    </form></div></div>}
  </section>;
}
function Categories({profile,categories,refresh}) {
  const [name,setName]=useState(""),[g,setG]=useState("female"),[msg,setMsg]=useState(""),[editing,setEditing]=useState(null),[draft,setDraft]=useState({name:"",gender:"female",active:true}),[busy,setBusy]=useState(false),[allCategories,setAllCategories]=useState([]);
  async function loadAll(){const r=await supabase.from("categories").select("*").order("gender").order("name");if(r.error)setMsg(errorText(r.error));else setAllCategories(r.data||[]);}
  useEffect(()=>{if(profile.role==="super_admin")void loadAll();},[profile.role]);
  async function add(e){e.preventDefault();if(!name.trim())return;const r=await supabase.from("categories").insert({name:name.trim(),gender:g,active:true,admin_id:profile.id});if(r.error)setMsg(errorText(r.error));else{setName("");setMsg("✓ Categoría Creada.");await Promise.all([refresh(),loadAll()]);}}
  if(profile.role!=="super_admin")return null;
  function beginEdit(category){setEditing(category.id);setDraft({name:category.name||"",gender:category.gender||"female",active:category.active!==false});setMsg("");}
  async function saveEdit(category){
    const nextName=draft.name.trim();
    if(!nextName){setMsg("El Nombre De La Categoría No Puede Quedar Vacío.");return;}
    setBusy(true);setMsg("");
    try{
      if(category.gender!==draft.gender){
        const check=await supabase.from("players").select("id",{count:"exact",head:true}).eq("category_id",category.id);
        if(check.error)throw check.error;
        if((check.count||0)>0&&!window.confirm(`Esta Categoría Tiene ${check.count} Jugador@${check.count===1?"":"s"}. ¿Confirmás Cambiar Su Clasificación De Género?`)){setBusy(false);return;}
      }
      const r=await supabase.from("categories").update({name:nextName,gender:draft.gender,active:draft.active}).eq("id",category.id);
      if(r.error)throw r.error;
      setEditing(null);setMsg("✓ Categoría Modificada Correctamente.");await Promise.all([refresh(),loadAll()]);
    }catch(e){setMsg(errorText(e));}finally{setBusy(false);}
  }
  async function removeCategory(category){
    setBusy(true);setMsg("");
    try{
      const [p,s]=await Promise.all([
        supabase.from("players").select("id",{count:"exact",head:true}).eq("category_id",category.id),
        supabase.from("training_sessions").select("id",{count:"exact",head:true}).eq("category_id",category.id)
      ]);
      if(p.error||s.error)throw p.error||s.error;
      const pc=p.count||0, sc=s.count||0;
      if(pc||sc){setMsg(`No Se Puede Eliminar “${category.name}” Porque Tiene ${pc} Jugador@${pc===1?"":"s"} y ${sc} Registro${sc===1?"":"s"} De Asistencia Asociado${sc===1?"":"s"}. Reasignalos Primero.`);return;}
      if(!window.confirm(`¿Eliminar Definitivamente La Categoría “${category.name}”? Esta Acción No Se Puede Deshacer.`))return;
      const r=await supabase.from("categories").delete().eq("id",category.id);
      if(r.error)throw r.error;
      if(editing===category.id)setEditing(null);
      setMsg("✓ Categoría Eliminada Correctamente.");await Promise.all([refresh(),loadAll()]);
    }catch(e){setMsg(errorText(e));}finally{setBusy(false);}
  }
  return <section><PageTitle title="Categorías" text="Creá, Modificá, Inactivá y Eliminá Categorías."/>
    <form className="card inline-form" onSubmit={add}><input placeholder="Ej.: Sub 14 B" value={name} onChange={e=>setName(e.target.value)}/><select value={g} onChange={e=>setG(e.target.value)}><option value="female">Femenino</option><option value="male">Masculino</option></select><button className="primary" disabled={busy}>+ Crear</button></form>
    {msg&&<div className="message">{msg}</div>}
    <div className="category-admin">{allCategories.map(category=><div className="card category-manage-row" key={category.id}>
      {editing===category.id?<div className="category-edit-grid"><input value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))}/><select value={draft.gender} onChange={e=>setDraft(d=>({...d,gender:e.target.value}))}><option value="female">Femenino</option><option value="male">Masculino</option></select><label className="category-active-toggle"><input type="checkbox" checked={draft.active} onChange={e=>setDraft(d=>({...d,active:e.target.checked}))}/><span>Activa</span></label><button type="button" className="primary" disabled={busy} onClick={()=>saveEdit(category)}>Guardar</button><button type="button" disabled={busy} onClick={()=>setEditing(null)}>Cancelar</button></div>:
      <><div><b>{category.name}</b><small>{genderText(category.gender)} · {category.active===false?"Inactiva":"Activa"}</small></div><div className="category-manage-actions"><button type="button" disabled={busy} onClick={()=>beginEdit(category)}>✏️ Modificar</button><button type="button" className="danger" disabled={busy} onClick={()=>removeCategory(category)}>🗑️ Eliminar</button></div></>}
    </div>)}</div>
  </section>;
}
function Permissions({profile,categories}) {
  const PLAYER_GROUP_ID="__all_players__";
  const [subjects,setSubjects]=useState([]),[selected,setSelected]=useState(""),[perms,setPerms]=useState({}),[playerGeneralEnabled,setPlayerGeneralEnabled]=useState(false),[playerMatchStatsEnabled,setPlayerMatchStatsEnabled]=useState(false),[capabilityMsg,setCapabilityMsg]=useState(""),[capabilityBusy,setCapabilityBusy]=useState(false);

  useEffect(()=>{async function load(){
    const [profilesResult,permissionsResult,uiResult]=await Promise.all([
      supabase.from("profiles")
        .select("id,full_name,role,active,approval_status,can_view_standings_comparison,can_view_general_standings,can_manage_match_stats,professor_allowed_tabs")
        .eq("role","admin")
        .eq("active",true)
        .eq("approval_status","approved")
        .order("full_name"),
      supabase.from("admin_category_permissions").select("*"),
      supabase.from("app_ui_settings")
        .select("player_can_view_general_standings,player_can_view_match_stats")
        .eq("id","global")
        .maybeSingle(),
    ]);

    const profs=(profilesResult.data||[]).map(item=>({...item,subject_type:"admin"}));
    const self={id:profile.id,full_name:`${profile.full_name||"Super Admin"} · Mi Perfil Profe`,role:"super_admin",subject_type:"admin",preview_self:true,can_view_standings_comparison:true,can_view_general_standings:true,can_manage_match_stats:true,professor_allowed_tabs:null};
    setSubjects([self,...profs]);
    setPlayerGeneralEnabled(uiResult.data?.player_can_view_general_standings===true);
    setPlayerMatchStatsEnabled(uiResult.data?.player_can_view_match_stats===true);
    setPerms(Object.fromEntries((permissionsResult.data||[]).map(x=>[`${x.admin_id}:${x.category_id}`,x])));
  }void load();},[profile.id,profile.full_name]);

  if(profile.role!=="super_admin")return null;

  const selectedIsPlayers=selected===PLAYER_GROUP_ID;
  const selectedSubject=subjects.find(item=>item.id===selected)||null;

  async function setP(c,field,value){
    if(!selected||selectedIsPlayers)return;
    const key=`${selected}:${c.id}`,cur=perms[key]||{can_view:false,can_edit:false,can_attendance:false},next={...cur,[field]:value};
    if(next.can_edit)next.can_view=true;
    const r=!next.can_view&&!next.can_edit&&!next.can_attendance
      ? await supabase.from("admin_category_permissions").delete().eq("admin_id",selected).eq("category_id",c.id)
      : await supabase.from("admin_category_permissions").upsert({admin_id:selected,category_id:c.id,can_view:next.can_view,can_edit:next.can_edit,can_attendance:next.can_attendance},{onConflict:"admin_id,category_id"});
    if(!r.error)setPerms(p=>({...p,[key]:next}));
  }

  async function setProfessorCapability(field,value,label){
    if(!selectedSubject||selectedSubject.preview_self)return;
    setCapabilityBusy(true);
    setCapabilityMsg("");
    try{
      const r=await supabase.from("profiles")
        .update({[field]:value})
        .eq("id",selectedSubject.id)
        .eq("role","admin")
        .select(`id,${field}`)
        .single();
      if(r.error)throw r.error;
      setSubjects(current=>current.map(item=>item.id===selectedSubject.id?{...item,[field]:r.data[field]}:item));
      setCapabilityMsg(value?`✓ ${label} Habilitado Para Este Profe.`:`✓ ${label} Deshabilitado Para Este Profe.`);
    }catch(e){
      setCapabilityMsg(errorText(e));
    }finally{
      setCapabilityBusy(false);
    }
  }

  async function setProfessorTabs(nextTabs){
    if(!selectedSubject||selectedSubject.preview_self)return;
    setCapabilityBusy(true);
    setCapabilityMsg("");
    try{
      const normalized=PROFESSOR_TAB_OPTIONS.filter(label=>nextTabs.includes(label));
      const r=await supabase.from("profiles")
        .update({professor_allowed_tabs:normalized})
        .eq("id",selectedSubject.id)
        .eq("role","admin")
        .select("id,professor_allowed_tabs")
        .single();
      if(r.error)throw r.error;
      setSubjects(current=>current.map(item=>item.id===selectedSubject.id?{...item,professor_allowed_tabs:r.data.professor_allowed_tabs}:item));
      setCapabilityMsg("✓ Solapas Autorizadas Actualizadas Para Este Profe.");
    }catch(e){
      setCapabilityMsg(errorText(e));
    }finally{
      setCapabilityBusy(false);
    }
  }

  async function setGlobalPlayerPermission(field,value,label){
    setCapabilityBusy(true);
    setCapabilityMsg("");
    try{
      const r=await supabase.from("app_ui_settings")
        .update({[field]:value,updated_by:profile.id,updated_at:new Date().toISOString()})
        .eq("id","global")
        .select(`id,${field}`)
        .single();
      if(r.error)throw r.error;
      if(field==="player_can_view_general_standings")setPlayerGeneralEnabled(r.data[field]===true);
      if(field==="player_can_view_match_stats")setPlayerMatchStatsEnabled(r.data[field]===true);
      setCapabilityMsg(value?`✓ ${label} Habilitado Para Todos Los Jugador@s.`:`✓ ${label} Deshabilitado Para Todos Los Jugador@s.`);
    }catch(e){
      setCapabilityMsg(errorText(e));
    }finally{
      setCapabilityBusy(false);
    }
  }

  return <section><PageTitle title="Permisos" text="Definí Los Permisos Individuales De Cada Profe y Los Accesos Generales De Los Jugador@s."/>
    <div className="card permission-professor-picker"><label>Usuario<select value={selected} onChange={e=>{setSelected(e.target.value);setCapabilityMsg("");}}><option value="">Seleccione Profe O Jugador</option><optgroup label="Profes">{subjects.map(item=><option key={item.id} value={item.id}>{item.full_name}</option>)}</optgroup><optgroup label="Jugadores"><option value={PLAYER_GROUP_ID}>Jugador · Todos Los Jugador@s</option></optgroup></select></label></div>
    {!selected?<div className="card empty permission-empty">Seleccione Un Profe O Jugador Para Configurar Sus Permisos.</div>:selectedIsPlayers?<>
      <div className="card permission-capability-card">
        <div>
          <b>🏆 Posiciones Generales</b>
          <span>Permite Que Todos Los Jugador@s Vean y Generen La Tabla Institucional De Posiciones Generales.</span>
        </div>
        <label className="permission-capability-toggle">
          <input type="checkbox" checked={playerGeneralEnabled} disabled={capabilityBusy} onChange={e=>void setGlobalPlayerPermission("player_can_view_general_standings",e.target.checked,"Posiciones Generales")}/>
          <strong>{playerGeneralEnabled?"Habilitado Para Todos":"Deshabilitado Para Todos"}</strong>
        </label>
      </div>
      <div className="card permission-capability-card">
        <div>
          <b>📈 Mis Estadísticas De Partido</b>
          <span>Permite Que Cada Jugador@ Vea Únicamente Sus Propias Estadísticas. Es Solo Lectura y No Habilita Carga, Edición Ni Administración.</span>
        </div>
        <label className="permission-capability-toggle">
          <input type="checkbox" checked={playerMatchStatsEnabled} disabled={capabilityBusy} onChange={e=>void setGlobalPlayerPermission("player_can_view_match_stats",e.target.checked,"Estadísticas De Partido")}/>
          <strong>{playerMatchStatsEnabled?"Solo Lectura Habilitada":"Deshabilitado Para Todos"}</strong>
        </label>
      </div>
      {capabilityMsg&&<div className="message">{capabilityMsg}</div>}
    </>:<>
      <div className="card permission-capability-card">
        <div>
          <b>📊 Comparativo General De Instituciones</b>
          <span>Permite Ver El Comparativo General De Posiciones Entre Instituciones, Calculado Con Las Categorías Que Este Profe Tiene Asignadas.</span>
        </div>
        <label className="permission-capability-toggle">
          <input type="checkbox" checked={selectedSubject?.preview_self?true:selectedSubject?.can_view_standings_comparison===true} disabled={capabilityBusy||selectedSubject?.preview_self} onChange={e=>void setProfessorCapability("can_view_standings_comparison",e.target.checked,"Comparativo General")}/>
          <strong>{selectedSubject?.preview_self?"Siempre Habilitado":selectedSubject?.can_view_standings_comparison?"Habilitado":"Deshabilitado"}</strong>
        </label>
      </div>
      <div className="card permission-capability-card">
        <div>
          <b>🏆 Posiciones Generales</b>
          <span>Permite Ver y Generar La Tabla Institucional De Posiciones Generales Desde La Sección Posiciones.</span>
        </div>
        <label className="permission-capability-toggle">
          <input type="checkbox" checked={selectedSubject?.preview_self?true:selectedSubject?.can_view_general_standings===true} disabled={capabilityBusy||selectedSubject?.preview_self} onChange={e=>void setProfessorCapability("can_view_general_standings",e.target.checked,"Posiciones Generales")}/>
          <strong>{selectedSubject?.preview_self?"Siempre Habilitado":selectedSubject?.can_view_general_standings?"Habilitado":"Deshabilitado"}</strong>
        </label>
      </div>
      <div className="card permission-capability-card permission-tabs-card">
        <div>
          <b>🧩 Solapas Autorizadas Para Este Profe</b>
          <span>El Profe Sólo Verá Las Herramientas Que Dejes Marcadas. Si Desmarcás “Solapas”, No Podrá Reordenar Ni Ocultar Su Interfaz.</span>
        </div>
        {selectedSubject?.preview_self?<strong>Super Admin · Acceso Completo</strong>:<div className="permission-professor-tabs">
          <div className="permission-professor-tabs-actions">
            <button type="button" disabled={capabilityBusy} onClick={()=>void setProfessorTabs(PROFESSOR_TAB_OPTIONS)}>✓ Autorizar Todas</button>
            <button type="button" disabled={capabilityBusy} onClick={()=>void setProfessorTabs([])}>Ocultar Todas</button>
          </div>
          <div className="solapas-page-grid">
            {PROFESSOR_TAB_OPTIONS.map(label=>{
              const current=Array.isArray(selectedSubject?.professor_allowed_tabs)?selectedSubject.professor_allowed_tabs:PROFESSOR_TAB_OPTIONS;
              const checked=current.includes(label);
              return <label className="solapas-option" key={"prof-tab-"+label}>
                <input type="checkbox" checked={checked} disabled={capabilityBusy} onChange={e=>{
                  const next=e.target.checked?[...current,label]:current.filter(item=>item!==label);
                  void setProfessorTabs(next);
                }}/>
                <span>{label}</span>
              </label>;
            })}
          </div>
        </div>}
      </div>
      <div className="card permission-capability-card">
        <div>
          <b>📊 Estadísticas De Partido · Escritura</b>
          <span>Permite Tomar, Corregir y Finalizar Estadísticas En Vivo Dentro De Las Categorías Que Este Profe Puede Ver O Editar.</span>
        </div>
        <label className="permission-capability-toggle">
          <input type="checkbox" checked={selectedSubject?.preview_self?true:selectedSubject?.can_manage_match_stats===true} disabled={capabilityBusy||selectedSubject?.preview_self} onChange={e=>void setProfessorCapability("can_manage_match_stats",e.target.checked,"Estadísticas De Partido")}/>
          <strong>{selectedSubject?.preview_self?"Siempre Habilitado":selectedSubject?.can_manage_match_stats?"Escritura Habilitada":"Deshabilitado"}</strong>
        </label>
      </div>
      {capabilityMsg&&<div className="message">{capabilityMsg}</div>}
      <div className="permission-list">{categories.map(c=>{const p=perms[`${selected}:${c.id}`]||{};return <div className="card permission-row" key={c.id}><b>{genderText(c.gender)} · {c.name}</b><label><input type="checkbox" checked={!!p.can_view} onChange={e=>setP(c,"can_view",e.target.checked)}/> Ver</label><label><input type="checkbox" checked={!!p.can_edit} onChange={e=>setP(c,"can_edit",e.target.checked)}/> Editar</label><label><input type="checkbox" checked={!!p.can_attendance} onChange={e=>setP(c,"can_attendance",e.target.checked)}/> Asistencia</label></div>})}</div>
    </>}
  </section>;
}
function RequestsPage({ profile, allowedCategoryIds = null }) {
  const [players,setPlayers]=useState([]),[professors,setProfessors]=useState([]),[loading,setLoading]=useState(true),[msg,setMsg]=useState(""),[busy,setBusy]=useState("");
  const load=async(show=true)=>{if(show)setLoading(true);try{const r=await supabase.rpc("get_registration_requests");if(r.error)throw r.error;setPlayers(Array.isArray(r.data?.players)?r.data.players:[]);setProfessors(Array.isArray(r.data?.professors)?r.data.professors:[]);}catch(e){setMsg(errorText(e));}finally{if(show)setLoading(false);}};
  useEffect(()=>{let stopped=false,timer=null;void load(true);const sync=()=>{if(stopped)return;clearTimeout(timer);timer=setTimeout(()=>{if(!stopped)void load(false)},120)};const channel=supabase.channel(`requests-page:${profile.id}`).on("postgres_changes",{event:"*",schema:"public",table:"players"},sync).on("postgres_changes",{event:"*",schema:"public",table:"profiles"},sync).subscribe();return()=>{stopped=true;clearTimeout(timer);void supabase.removeChannel(channel);};},[profile.id]);
  async function review(kind,id,decision){setBusy(`${kind}:${id}`);setMsg("");try{const r=await supabase.rpc("review_registration_with_reason",{p_target_id:id,p_kind:kind,p_decision:decision,p_reason:null});if(r.error)throw r.error;if(!r.data?.ok)throw new Error(r.data?.message||"No Se Pudo Resolver La Solicitud.");setMsg(decision==="approved"?"✓ Solicitud Aprobada.":"✓ Solicitud Rechazada.");await load(false);}catch(e){setMsg(errorText(e));}finally{setBusy("");}}
  const pendingPlayers=players.filter(x=>x.approval_status==="pending"&&(!Array.isArray(allowedCategoryIds)||allowedCategoryIds.includes(x.category_id))), pendingProfessors=professors.filter(x=>x.approval_status==="pending");
  const card=(kind,item)=><article className="registration-request-card" key={`${kind}:${item.id}`}><div className="registration-request-info"><strong>{item.full_name||"Sin Nombre"}</strong><span>{kind==="player"?`${item.sex==="male"?"Masculino":"Femenino"} · ${item.category_name||"Sin Categoría"}`:item.email||"Sin Correo"}</span></div><div className="registration-request-actions"><button className="approve" disabled={!!busy} onClick={()=>review(kind,item.id,"approved")}>✓ Aprobar</button><button className="reject" disabled={!!busy} onClick={()=>review(kind,item.id,"rejected")}>✕ Rechazar</button></div></article>;
  return <section className="registration-approval-page"><header className="registration-approval-title"><div><h1>Solicitudes</h1><p>Aprobá Las Cuentas Pendientes Sin Recargar La Página.</p></div><button type="button" onClick={()=>load(true)}>↻ Actualizar</button></header>{msg&&<div className="registration-approval-message">{msg}</div>}{loading?<div className="registration-approval-empty">Cargando Solicitudes...</div>:<>{profile.role==="super_admin"&&<section className="registration-approval-section"><div className="registration-approval-section-head"><h2>👨‍🏫 Profes</h2><span>{pendingProfessors.length} Pendiente{pendingProfessors.length===1?"":"s"}</span></div>{pendingProfessors.length?pendingProfessors.map(x=>card("professor",x)):<div className="registration-approval-empty">No Hay Solicitudes De Profes Pendientes.</div>}</section>}<section className="registration-approval-section"><div className="registration-approval-section-head"><h2>🏐 Jugador@s</h2><span>{pendingPlayers.length} Pendiente{pendingPlayers.length===1?"":"s"}</span></div>{pendingPlayers.length?pendingPlayers.map(x=>card("player",x)):<div className="registration-approval-empty">No Hay Solicitudes De Jugador@s Pendientes.</div>}</section></>}</section>;
}

function SolapasSettings({ profile, disabledTabs, onSavedVisibility, navigationItems, navigationOrder, onSavedOrder, personalHiddenTabs=[], onSavedPersonalVisibility=()=>{}, readOnly = false }) {
  const labels = navigationItems.map(([,label])=>label);
  const [visibilityDraft,setVisibilityDraft]=useState(disabledTabs),[personalVisibilityDraft,setPersonalVisibilityDraft]=useState(personalHiddenTabs),[orderDraft,setOrderDraft]=useState(()=>mergeNavigationOrder(navigationItems,navigationOrder).map(([,label])=>label));
  const [msg,setMsg]=useState(""),[savingVisibility,setSavingVisibility]=useState(false),[savingOrder,setSavingOrder]=useState(false),[dragged,setDragged]=useState("");
  useEffect(()=>setVisibilityDraft(disabledTabs),[disabledTabs]);
  useEffect(()=>setPersonalVisibilityDraft(personalHiddenTabs),[personalHiddenTabs]);
  useEffect(()=>setOrderDraft(mergeNavigationOrder(navigationItems,navigationOrder).map(([,label])=>label)),[navigationOrder,labels.join("|")]);
  const visibilityOptions=["Asistencia","Jugador@s","Historial","Horarios","Programación","Partidos","Posiciones","Pizarra","Entrenamiento","Planificación","Pagos","Solicitudes","Profes","Categorías","Permisos"];

  const fixedTail = ["Solapas"];
  const normalizeOrder = (order) => {
    const regular = order.filter(label => !fixedTail.includes(label));
    return [...regular, ...fixedTail.filter(label => labels.includes(label))];
  };
  function moveLabel(label,direction){
    if(fixedTail.includes(label))return;
    setOrderDraft(current=>{
      const movable=current.filter(item=>!fixedTail.includes(item));
      const index=movable.indexOf(label), target=index+direction;
      if(index<0||target<0||target>=movable.length)return normalizeOrder(current);
      [movable[index],movable[target]]=[movable[target],movable[index]];
      return normalizeOrder(movable);
    });
  }
  function dropOn(target){
    if(!dragged||dragged===target||fixedTail.includes(dragged)||fixedTail.includes(target))return;
    setOrderDraft(current=>{
      const movable=current.filter(label=>!fixedTail.includes(label)&&label!==dragged);
      const index=movable.indexOf(target);
      movable.splice(index<0?movable.length:index,0,dragged);
      return normalizeOrder(movable);
    });
    setDragged("");
  }
  async function saveOrder(){
    if(readOnly)return;
    setSavingOrder(true);setMsg("");
    try{
      const normalizedOrder=normalizeOrder(orderDraft);
      const r=await supabase.from("user_ui_preferences").upsert({user_id:profile.id,navigation_order:normalizedOrder,updated_at:new Date().toISOString()},{onConflict:"user_id"});
      if(r.error)throw r.error;
      setOrderDraft(normalizedOrder); onSavedOrder(normalizedOrder);
      setMsg("✓ Orden De Solapas Guardado Para Tu Cuenta.");
    }catch(e){setMsg(errorText(e));}finally{setSavingOrder(false);}
  }
  async function savePersonalVisibility(){
    if(readOnly)return;
    setSavingVisibility(true);setMsg("");
    try{
      const r=await supabase.from("user_ui_preferences").upsert({user_id:profile.id,hidden_tabs:personalVisibilityDraft,updated_at:new Date().toISOString()},{onConflict:"user_id"});
      if(r.error)throw r.error;
      onSavedPersonalVisibility(personalVisibilityDraft);
      setMsg("✓ Solapas Personales Actualizadas.");
    }catch(e){setMsg(errorText(e));}finally{setSavingVisibility(false);}
  }
  async function saveVisibility(){
    if(profile.role!=="super_admin")return;
    setSavingVisibility(true);setMsg("");
    try{
      const r=await supabase.from("app_ui_settings").update({disabled_tabs:visibilityDraft,updated_at:new Date().toISOString(),updated_by:profile.id}).eq("id","global");
      if(r.error)throw r.error;
      onSavedVisibility(visibilityDraft);
      setMsg("✓ Visibilidad Global Actualizada Correctamente.");
    }catch(e){setMsg(errorText(e));}finally{setSavingVisibility(false);}
  }
  return <section><PageTitle title="Solapas" text="Ordená Las Secciones A Tu Gusto. Este Orden Es Personal Para Tu Cuenta."/>
    <div className="card solapas-order-card">
      <div className="card-head"><div><h2>Orden Personal</h2><span>Arrastrá Las Solapas O Usá Las Flechas. El Cambio Solo Afecta Tu Cuenta.</span></div></div>
      <div className="solapas-order-list">{orderDraft.map((label,index)=><div className={`solapas-order-item ${dragged===label?"dragging":""}`} key={label} draggable onDragStart={()=>setDragged(label)} onDragEnd={()=>setDragged("")} onDragOver={e=>e.preventDefault()} onDrop={()=>dropOn(label)}>
        <span className="solapas-drag-handle" title={fixedTail.includes(label)?"Posición Fija":"Arrastrar"}>{fixedTail.includes(label)?"🔒":"☰"}</span><b>{label}</b>
        <div className="solapas-order-actions"><button type="button" aria-label={`Subir ${label}`} disabled={fixedTail.includes(label)||index===0} onClick={()=>moveLabel(label,-1)}>↑</button><button type="button" aria-label={`Bajar ${label}`} disabled={fixedTail.includes(label)||index===orderDraft.length-1} onClick={()=>moveLabel(label,1)}>↓</button></div>
      </div>)}</div>
      <button className="primary wide" type="button" disabled={savingOrder||readOnly} onClick={saveOrder}>{readOnly?"Vista Previa · Sin Guardar":savingOrder?"Guardando...":"Guardar Orden"}</button>
    </div>
    <div className="card solapas-page-card"><div className="card-head"><div><h2>Mostrar U Ocultar Para Mí</h2><span>Elegí Qué Solapas Querés Tener A Mano En Tu Cuenta. No Afecta A Los Demás.</span></div></div><div className="solapas-page-grid">{navigationItems.filter(([,label])=>label!=="Solapas").map(([,label])=><label className="solapas-option" key={"personal-"+label}><input type="checkbox" checked={!personalVisibilityDraft.includes(label)} onChange={e=>setPersonalVisibilityDraft(cur=>e.target.checked?cur.filter(x=>x!==label):[...cur,label])}/><span>{label}</span></label>)}</div><button className="primary wide" type="button" disabled={savingVisibility||readOnly} onClick={savePersonalVisibility}>{readOnly?"Vista Previa · Sin Guardar":savingVisibility?"Guardando...":"Guardar Mis Solapas"}</button></div>
    {profile.role==="super_admin"&&<div className="card solapas-page-card"><div className="card-head"><div><h2>Visibilidad Global</h2><span>Definí Qué Secciones Pueden Ver Los Profes y Jugador@s.</span></div></div><div className="solapas-page-grid">{visibilityOptions.map(label=><label className="solapas-option" key={label}><input type="checkbox" checked={!visibilityDraft.includes(label)} onChange={e=>setVisibilityDraft(cur=>e.target.checked?cur.filter(x=>x!==label):[...cur,label])}/><span>{label}</span></label>)}</div><button className="primary wide" type="button" disabled={savingVisibility} onClick={saveVisibility}>{savingVisibility?"Guardando...":"Guardar Visibilidad"}</button></div>}
    {msg&&<div className="message">{msg}</div>}
  </section>;
}

function PlayerDashboard({session,onLogout,onBackAdmin,backLabel="← Administración",simulationMode=false,simulationCategory=null}) {
  const [player,setPlayer]=useState(null),[playerCategory,setPlayerCategory]=useState(null),[rows,setRows]=useState([]),[editing,setEditing]=useState(false),[changingPassword,setChangingPassword]=useState(false),[msg,setMsg]=useState(""),[view,setView]=useState("profile"),[playerHiddenTabs,setPlayerHiddenTabs]=useState([]),[refreshing,setRefreshing]=useState(false),[scheduleVersion,setScheduleVersion]=useState(0),[playerCanViewGeneralStandings,setPlayerCanViewGeneralStandings]=useState(false),[playerCanViewMatchStats,setPlayerCanViewMatchStats]=useState(false);
  async function loadPlayerData(){
    if(!isAuthSession(session)&&!isLegacySession(session))return;
    const ui=await supabase.from("app_ui_settings").select("disabled_tabs,player_can_view_general_standings,player_can_view_match_stats").eq("id","global").maybeSingle();
    setPlayerHiddenTabs(Array.isArray(ui.data?.disabled_tabs)?ui.data.disabled_tabs:[]);
    setPlayerCanViewGeneralStandings(ui.data?.player_can_view_general_standings===true);
    setPlayerCanViewMatchStats(ui.data?.player_can_view_match_stats===true);
    if(simulationMode&&simulationCategory?.id){
      const simulatedPlayer={
        id:`preview-${simulationCategory.id}`,
        full_name:"Vista Jugador",
        first_name:"Vista",
        last_name:"Jugador",
        category_id:simulationCategory.id,
        category_name:`${genderText(simulationCategory.gender)} · ${simulationCategory.name}`,
        team:null,
        access_code:null,
        active:true,
        approval_status:"approved",
        simulation:true,
      };
      setPlayer(simulatedPlayer);
      setPlayerCategory(simulationCategory);
      setRows([]);
      return;
    }
    if(session?.legacy){
      setPlayer(session);
      const [attendanceResult,categoryResult]=await Promise.all([
        supabase.rpc("player_attendance",{p_name:session.name,p_code:session.code}),
        session.category_id
          ? supabase.from("categories").select("id,name,gender,active").eq("id",session.category_id).maybeSingle()
          : Promise.resolve({data:null})
      ]);
      setRows(attendanceResult.data||[]);
      setPlayerCategory(categoryResult.data||null);
      return;
    }
    const p=await supabase.from("players").select("*").eq("user_id",session.user.id).maybeSingle();
    setPlayer(p.data);
    if(!p.data){setPlayerCategory(null);return;}
    const [attendanceResult,categoryResult]=await Promise.all([
      supabase.from("attendance").select("session_id,status,training_sessions(session_date,activity_type)").eq("player_id",p.data.id).order("session_id"),
      p.data.category_id
        ? supabase.from("categories").select("id,name,gender,active").eq("id",p.data.category_id).maybeSingle()
        : Promise.resolve({data:null})
    ]);
    setRows((attendanceResult.data||[]).map(x=>({session_date:x.training_sessions?.session_date,activity_type:x.training_sessions?.activity_type,status:x.status,session_id:x.session_id})));
    setPlayerCategory(categoryResult.data||null);
  }
  useEffect(()=>{void loadPlayerData()},[session,simulationMode,simulationCategory?.id]);
  async function refreshPlayerView(){if(refreshing)return;setRefreshing(true);try{await loadPlayerData();setScheduleVersion(v=>v+1);}finally{setRefreshing(false);}}
  useEffect(()=>{
    if(playerHiddenTabs.includes("Horarios")&&view==="schedule")setView("profile");
    if(playerHiddenTabs.includes("Programación")&&view==="programming")setView("profile");
    if(playerHiddenTabs.includes("Partidos")&&view==="matches")setView("profile");
    if(playerHiddenTabs.includes("Posiciones")&&view==="standings")setView("profile");
    if(playerHiddenTabs.includes("Planificación")&&view==="planning")setView("profile");
  },[playerHiddenTabs,view]);
  if(!player)return <main className="loading-screen"><Brand/>Cargando Tu Perfil...</main>;
  const counts={present:rows.filter(r=>r.status==="present").length,late:rows.filter(r=>r.status==="late").length,absent:rows.filter(r=>r.status==="absent").length};
  const playerSessionCount=new Set(rows.map(row=>row.session_id).filter(Boolean)).size;
  return <main className="player-app"><header className="topbar"><Brand compact/><button onClick={onLogout}>Salir</button></header><div className="player-wrap"><div className="player-section-nav">{onBackAdmin&&<button type="button" className="player-back-admin" onClick={onBackAdmin}>{backLabel}</button>}<button type="button" className={view==="profile"?"active":""} onClick={()=>setView("profile")}>👤 Mi Perfil</button>{!playerHiddenTabs.includes("Horarios")&&<button type="button" className={view==="schedule"?"active":""} onClick={()=>setView("schedule")}>🕐 Horarios</button>}{!playerHiddenTabs.includes("Programación")&&<button type="button" className={view==="programming"?"active":""} onClick={()=>setView("programming")}>📅 Programación</button>}{!playerHiddenTabs.includes("Partidos")&&<button type="button" className={view==="matches"?"active":""} onClick={()=>setView("matches")}>🏐 Partidos</button>}{!playerHiddenTabs.includes("Posiciones")&&<button type="button" className={view==="standings"?"active":""} onClick={()=>setView("standings")}>📊 Posiciones</button>}{!playerHiddenTabs.includes("Planificación")&&<button type="button" className={view==="planning"?"active":""} onClick={()=>setView("planning")}>☑️ Planificación</button>}<button type="button" className={view==="payments"?"active":""} onClick={()=>setView("payments")}>💳 Pagos</button></div>{view!=="matches"&&<div className="tab-refresh-row player-tab-refresh-row"><button type="button" className="tab-refresh-button" disabled={refreshing} onClick={refreshPlayerView}><span aria-hidden="true" className={refreshing?"spinning":""}>↻</span>{refreshing?"Actualizando...":"Actualizar"}</button></div>}{view==="schedule"?<div className="player-schedule-wrap"><TrainingSchedule key={`player-schedule:${scheduleVersion}`} playerMode/></div>:view==="programming"?<div className="player-programming-wrap"><ProgramacionHub key={`player-programming:${scheduleVersion}:${player.category_id||"none"}`} compact simpleMode allowedCategories={playerCategory?[playerCategory]:[]} unrestricted={false}/></div>:view==="matches"?<div className="player-programming-wrap"><PartidosHub key={`player-matches:${scheduleVersion}:${player.category_id||"none"}`} compact unrestricted allowedCategories={playerCategory?[playerCategory]:[]} canViewStats={playerCanViewMatchStats&&!session.legacy} currentPlayerId={simulationMode?null:player.id}/></div>:view==="standings"?<div className="player-standings-wrap"><StandingsHub key={`player-standings:${scheduleVersion}:${player.category_id||"none"}`} compact playerMode allowGeneralPositions={playerCanViewGeneralStandings} allowedCategories={playerCategory?[playerCategory]:[]} unrestricted={false}/></div>:view==="planning"?<PlanningHub key={`player-planning:${scheduleVersion}:${player.category_id||"none"}`} player={player} playerCategory={playerCategory} categories={playerCategory?[playerCategory]:[]} legacy={!!session.legacy} simulationMode={simulationMode}/>:view==="payments"?(simulationMode?<section className="card"><div className="card-head"><h2>💳 Pagos</h2></div><p>Los Pagos Son Personales. En La Vista Simulada Por Categoría No Se Muestran Ni Se Modifican Datos De Ningún Jugador.</p></section>:<PlayerPaymentPanel key={`player-payments:${scheduleVersion}`} player={player} embedded/>):<><section className="hero-profile card"><Avatar player={player}/><div className="grow"><span className="eyebrow">{simulationMode?"Vista Simulada De Jugador":"Mi Perfil"}</span><h1>{simulationMode?(player.category_name||"Categoría"):player.full_name || player.name}</h1><p>{simulationMode?"Sólo Lectura · Así Ve La Aplicación Un Jugador De Esta Categoría":(player.category_name || "Categoría Pendiente")+" · "+(player.team ? `Equipo ${player.team}` : "Sin Asignar")}</p></div>{!simulationMode&&<div className="form-actions"><button className="profile-edit-btn" onClick={()=>setEditing(true)}>✏️ Editar Mis Datos</button>{!session.legacy&&<button className="profile-edit-btn" onClick={()=>setChangingPassword(true)}>🔐 Cambiar Contraseña</button>}</div>}</section><div className="stats"><div className="card"><b>{counts.present}</b><span>Presentes</span></div><div className="card"><b>{counts.late}</b><span>Tardanzas</span></div><div className="card"><b>{counts.absent}</b><span>Ausencias</span></div></div><AttendanceAnalytics title="Mi Resumen De Asistencia" subtitle="Tu Asistencia, Tardanzas e Inasistencias Acumuladas." rows={rows} sessionsCount={playerSessionCount} compact/>{!simulationMode&&<div className="card access-box"><span>Tu Código Personal</span><strong>{player.access_code || session.code || "—"}</strong><button onClick={()=>copyText(player.access_code||session.code).then(()=>setMsg("✓ Código Copiado."))}>📋 Copiar Código</button></div>}<div className="card"><div className="card-head"><h2>Mi Asistencia</h2></div><div className="simple-list">{rows.map((r,i)=><div className="history-row" key={r.session_id||i}><div className="grow"><b>{dateText(r.session_date)}</b><span>{TYPES[r.activity_type]?.[1]}</span></div><span className={`badge ${r.status}`}>{STATUS[r.status]?.[1]}</span></div>)}</div></div>{msg&&<div className="message">{msg}</div>}</>}</div>{editing&&!simulationMode&&!session.legacy&&<PlayerSelfEdit player={player} onClose={()=>setEditing(false)} onSaved={updated=>{setPlayer(updated);setEditing(false);setMsg("✓ Perfil Actualizado Correctamente.")}}/>}{changingPassword&&!simulationMode&&!session.legacy&&<PlayerPasswordChange onClose={()=>setChangingPassword(false)} onChanged={()=>{setChangingPassword(false);setMsg("✓ Contraseña Actualizada Correctamente.")}}/>}</main>;
}
function PlayerPasswordChange({onClose,onChanged}) {
  const [password,setPassword]=useState("");
  const [confirmPassword,setConfirmPassword]=useState("");
  const [showPassword,setShowPassword]=useState(false);
  const [saving,setSaving]=useState(false);
  const [msg,setMsg]=useState("");

  async function save(e){
    e.preventDefault();
    setMsg("");
    if(password.length<8){setMsg("La Nueva Contraseña Debe Tener Al Menos 8 Caracteres.");return;}
    if(password!==confirmPassword){setMsg("Las Contraseñas No Coinciden.");return;}
    setSaving(true);
    try{
      const {error}=await supabase.auth.updateUser({password});
      if(error)throw error;
      onChanged();
    }catch(e){
      const message=String(e?.message||"");
      if(/reauth|nonce|recent|current password/i.test(message)){
        setMsg("Por Seguridad, Supabase Requiere Volver A Verificar Tu Cuenta Antes De Cambiar La Contraseña.");
      }else{
        setMsg(errorText(e));
      }
    }finally{
      setSaving(false);
    }
  }

  return <div className="modal"><div className="modal-card"><div className="modal-head"><div><h2>Cambiar Contraseña</h2><small>Opcional · Podés Seguir Usando Tu Contraseña Actual Si Querés.</small></div><button type="button" onClick={onClose}>×</button></div><form onSubmit={save}>
    <label className="field-label">Nueva Contraseña<input type={showPassword?"text":"password"} minLength={8} autoComplete="new-password" placeholder="Mínimo 8 Caracteres" value={password} onChange={e=>setPassword(e.target.value)}/></label>
    <label className="field-label">Repetir Nueva Contraseña<input type={showPassword?"text":"password"} minLength={8} autoComplete="new-password" placeholder="Repetí La Nueva Contraseña" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/></label>
    <div className="form-actions"><button type="button" onClick={()=>setShowPassword(v=>!v)}>{showPassword?"🙈 Ocultar":"👁 Mostrar"}</button></div>
    <small>Si No Querés Cambiarla, Cerrá Esta Ventana y Seguí Usando La Contraseña Que Ya Tenés.</small>
    {msg&&<div className="message">{msg}</div>}
    <div className="form-actions"><button type="button" onClick={onClose}>Cancelar</button><button className="primary" disabled={saving}>{saving?"Guardando...":"Guardar Nueva Contraseña"}</button></div>
  </form></div></div>;
}

function PlayerSelfEdit({player,onClose,onSaved}) { const [data,setData]=useState({first:player.first_name||"",last:player.last_name||"",dni:player.dni||"",birth:player.birth_date||"",sex:player.sex||"female",file:null}); const [saving,setSaving]=useState(false); const fileRef=useRef(null); async function save(e){e.preventDefault();setSaving(true);try{const r=await supabase.from("players").update({first_name:data.first,last_name:data.last,full_name:`${data.last.toUpperCase()} ${data.first}`,dni:data.dni,birth_date:data.birth,sex:data.sex}).eq("id",player.id).select().single();if(r.error)throw r.error;let updated=r.data;if(data.file){const auth=await supabase.auth.getUser();if(auth.error)throw auth.error;const authUserId=auth.data?.user?.id;if(!authUserId)throw new Error("No Se Pudo Verificar La Cuenta Del Jugador.");const safeName=data.file.name.replace(/[^a-zA-Z0-9._-]/g,"_");const path=`${authUserId}/${Date.now()}-${safeName}`;const up=await supabase.storage.from("player-selfies").upload(path,data.file,{upsert:false,contentType:data.file.type||"image/jpeg"});if(up.error)throw up.error;const ur=await supabase.from("players").update({selfie_path:path}).eq("id",player.id).select().single();if(ur.error)throw ur.error;updated=ur.data;}onSaved(updated);}catch(e){alert(errorText(e));}finally{setSaving(false)}} return <div className="modal"><div className="modal-card"><div className="modal-head"><h2>Mi Perfil</h2><button type="button" onClick={onClose}>×</button></div><form onSubmit={save}><div className="two"><input value={data.first} onChange={e=>setData(d=>({...d,first:e.target.value}))}/><input value={data.last} onChange={e=>setData(d=>({...d,last:e.target.value}))}/></div><div className="two"><select value={data.sex} onChange={e=>setData(d=>({...d,sex:e.target.value}))}><option value="female">Femenino</option><option value="male">Masculino</option></select><input value={data.dni} placeholder="DNI" onChange={e=>setData(d=>({...d,dni:e.target.value}))}/></div><input type="date" value={data.birth} onChange={e=>setData(d=>({...d,birth:e.target.value}))}/><label className="selfie-field"><span>Selfie</span><span className="file-button" onClick={() => fileRef.current?.click()}>📷 {data.file?"Cambiar Selfie":"Subir Selfie"}</span><input ref={fileRef} className="hidden-file" type="file" accept="image/*" capture="user" onChange={e=>setData(d=>({...d,file:e.target.files?.[0]||null}))}/>{data.file&&<span className="file-name">✓ {data.file.name}</span>}</label><div className="form-actions"><button type="button" onClick={onClose}>Cancelar</button><button className="primary" disabled={saving}>{saving?"Guardando...":"Guardar Cambios"}</button></div></form></div></div>; }


function SuperAdminPlayerGateway({session,categories,ownPlayerAvailable,onBackAdmin,onLogout}){
  const [selection,setSelection]=useState("");
  const selectedCategory=categories.find(category=>category.id===selection)||null;

  if(selection==="own"&&ownPlayerAvailable){
    return <PlayerDashboard session={session} onLogout={onLogout} onBackAdmin={()=>setSelection("")} backLabel="← Cambiar Vista"/>;
  }
  if(selectedCategory){
    return <PlayerDashboard
      session={session}
      onLogout={onLogout}
      onBackAdmin={()=>setSelection("")}
      backLabel="← Cambiar Categoría"
      simulationMode
      simulationCategory={selectedCategory}
    />;
  }

  return <main className="app professor-preview-app">
    <header className="topbar"><Brand compact/><div className="top-user"><span className="top-user-name">Vista Jugador</span><button className="topbar-exit" onClick={onLogout}>Salir</button></div></header>
    <div className="professor-preview-admin-bar"><button type="button" onClick={onBackAdmin}>← Administración</button><span>👤 Vista Como Jugador</span></div>
    <div className="content"><div className="watermark"/><div className="content-inner">
      <section className="professor-preview-picker">
        <PageTitle title="Vista Como Jugador" text="Elegí Tu Apartado Personal O Una Categoría Para Ver Exactamente La Interfaz De Jugador."/>
        <div className="card professor-preview-picker-card">
          <label>Entrar Como
            <select value={selection} onChange={event=>setSelection(event.target.value)}>
              <option value="">Seleccioná Una Vista</option>
              {ownPlayerAvailable&&<option value="own">Mi Apartado De Jugador</option>}
              {categories.map(category=><option key={category.id} value={category.id}>{genderText(category.gender)} · {category.name}</option>)}
            </select>
          </label>
          <p>Exclusivo Del Super Administrador. La Vista Por Categoría Es Una Simulación De Sólo Lectura: No Cambia Tu Cuenta, No Impersona A Ningún Jugador y No Modifica Datos Personales.</p>
        </div>
      </section>
    </div></div>
    <footer><img src={LOGO} alt=""/><span>{APP_NAME} · {TAGLINE}</span></footer>
  </main>;
}

function ProfessorPreviewDashboard({ superAdminProfile, allPlayers, allCategories, disabledTabs, onBackAdmin, onLogout }) {
  const [professors,setProfessors]=useState([]);
  const [selectedId,setSelectedId]=useState("");
  const [previewProfile,setPreviewProfile]=useState(null);
  const [previewPermissions,setPreviewPermissions]=useState({});
  const [previewOrder,setPreviewOrder]=useState([]);
  const [previewHiddenTabs,setPreviewHiddenTabs]=useState([]);
  const [previewBoardOpen,setPreviewBoardOpen]=useState(false);
  const [tab,setTab]=useState("home");
  const [loading,setLoading]=useState(true);
  const [refreshing,setRefreshing]=useState(false);
  const [version,setVersion]=useState(0);
  const [pendingCount,setPendingCount]=useState(0);

  useEffect(()=>{
    let cancelled=false;
    async function loadProfessors(){
      const r=await supabase.from("profiles")
        .select("id,full_name,role,active,approval_status,can_approve_payments,can_view_standings_comparison,can_view_general_standings,can_manage_match_stats,professor_allowed_tabs")
        .eq("role","admin")
        .eq("active",true)
        .eq("approval_status","approved")
        .order("full_name");
      if(cancelled)return;
      const ownProfessor=superAdminProfile
        ? {...superAdminProfile,role:"admin",preview_self:true,full_name:superAdminProfile.full_name||"Mi Perfil Profe"}
        : null;
      const list=[...(ownProfessor?[ownProfessor]:[]),...(r.data||[])];
      setProfessors(list);
      const stored=localStorage.getItem("voley-professor-preview-id")||"";
      if(stored&&list.some(item=>item.id===stored))setSelectedId(stored);
      else if(ownProfessor)setSelectedId(ownProfessor.id);
      setLoading(false);
    }
    void loadProfessors();
    return()=>{cancelled=true;};
  },[]);

  async function loadProfessorContext(id){
    if(!id){setPreviewProfile(null);setPreviewPermissions({});setPreviewOrder([]);setPreviewHiddenTabs([]);setPreviewBoardOpen(false);return;}
    const selected=professors.find(item=>item.id===id);
    if(!selected)return;
    const [pe,pref]=await Promise.all([
      supabase.from("admin_category_permissions")
        .select("category_id,can_view,can_edit,can_attendance")
        .eq("admin_id",id),
      supabase.from("user_ui_preferences")
        .select("navigation_order,hidden_tabs")
        .eq("user_id",id)
        .maybeSingle()
    ]);
    const map=Object.fromEntries((pe.data||[]).map(row=>[row.category_id,row]));
    setPreviewProfile({...selected,role:"admin",permission_strict:true});
    setPreviewPermissions(map);
    setPreviewOrder(Array.isArray(pref.data?.navigation_order)?pref.data.navigation_order:[]);
    setPreviewHiddenTabs(Array.isArray(pref.data?.hidden_tabs)?pref.data.hidden_tabs:[]);
  }

  useEffect(()=>{
    let cancelled=false;
    if(!selectedId){setPreviewProfile(null);setPreviewPermissions({});return;}
    localStorage.setItem("voley-professor-preview-id",selectedId);
    setLoading(true);
    loadProfessorContext(selectedId).finally(()=>{if(!cancelled)setLoading(false);});
    return()=>{cancelled=true;};
  },[selectedId,professors]);

  const visibleCategories=useMemo(
    ()=>previewProfile?allCategories.filter(category=>can(previewProfile,category,previewPermissions)):[],
    [allCategories,previewProfile,previewPermissions]
  );
  const attendanceCategories=useMemo(
    ()=>previewProfile?allCategories.filter(category=>canAttend(previewProfile,category,previewPermissions)):[],
    [allCategories,previewProfile,previewPermissions]
  );
  const editableCategoryIds=useMemo(
    ()=>previewProfile?allCategories.filter(category=>can(previewProfile,category,previewPermissions,true)).map(category=>category.id):[],
    [allCategories,previewProfile,previewPermissions]
  );
  const restrictCategoryIds=useMemo(()=>attendanceCategories.map(category=>category.id),[attendanceCategories]);
  const professorCategoryIds=useMemo(()=>[...new Set([...visibleCategories.map(category=>category.id),...restrictCategoryIds])],[visibleCategories,restrictCategoryIds]);
  const professorStandingsCategories=useMemo(()=>{
    const byId=new Map();
    [...visibleCategories,...attendanceCategories].forEach(category=>byId.set(category.id,category));
    return [...byId.values()];
  },[visibleCategories,attendanceCategories]);

  useEffect(()=>{
    if(!previewProfile){setPendingCount(0);return undefined;}
    let stopped=false,timer=null;
    const loadCount=async()=>{
      const r=await supabase.rpc("get_registration_requests");
      if(stopped||r.error)return;
      const rows=Array.isArray(r.data?.players)?r.data.players:[];
      setPendingCount(rows.filter(item=>item.approval_status==="pending"&&editableCategoryIds.includes(item.category_id)).length);
    };
    const sync=()=>{
      if(stopped)return;
      clearTimeout(timer);
      timer=setTimeout(()=>{if(!stopped)void loadCount();},120);
    };
    void loadCount();
    const channel=supabase.channel("professor-preview-requests:"+previewProfile.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"players"},sync)
      .subscribe();
    return()=>{stopped=true;clearTimeout(timer);void supabase.removeChannel(channel);};
  },[previewProfile?.id,editableCategoryIds.join("|")]);

  async function refreshPreview(){
    if(refreshing||!selectedId)return;
    setRefreshing(true);
    try{
      await loadProfessorContext(selectedId);
      setVersion(value=>value+1);
    }finally{
      setRefreshing(false);
    }
  }

  if(loading&&!professors.length) return <main className="loading-screen"><Brand/>Cargando Vista Profe...</main>;

  if(!selectedId||!previewProfile){
    return <main className="app professor-preview-app">
      <header className="topbar"><Brand compact/><div className="top-user"><span className="top-user-name">Vista Profe</span><button className="topbar-exit" onClick={onLogout}>Salir</button></div></header>
      <div className="professor-preview-admin-bar"><button type="button" onClick={onBackAdmin}>← Administración</button><span>👨‍🏫 Vista Profe</span></div>
      <div className="content"><div className="watermark"/><div className="content-inner">
        <section className="professor-preview-picker">
          <PageTitle title="Profe" text="Elegí Un Profe Para Ver La Aplicación Con Sus Permisos Reales."/>
          <div className="card professor-preview-picker-card">
            <label>Profe
              <select value={selectedId} onChange={event=>setSelectedId(event.target.value)}>
                <option value="">Seleccioná Un Profe</option>
                {professors.map(item=><option key={item.id} value={item.id}>{item.preview_self?`${item.full_name} · Mi Perfil Profe`:item.full_name}</option>)}
              </select>
            </label>
            <p>Tu Cuenta Sigue Siendo Super Administrador. Esta Vista Sólo Limita La Interfaz A Los Permisos Del Profe Elegido.</p>
          </div>
        </section>
      </div></div>
      <footer><img src={LOGO} alt=""/><span>{APP_NAME} · {TAGLINE}</span></footer>
    </main>;
  }

  const nav=[["home","Asistencia"],["players","Jugador@s"],["history","Historial"],["schedule","Horarios"],["programming","Programación"],["matches","Partidos"],["standings","Posiciones"],["quickBoard","Pizarra"],["payments","Pagos"],["requests","Solicitudes"],["training","Entrenamiento"],["planning","Planificación"],["settings","Solapas"]];
  const authorizedTabs=previewProfile?.preview_self||!Array.isArray(previewProfile?.professor_allowed_tabs)?PROFESSOR_TAB_OPTIONS:previewProfile.professor_allowed_tabs;
  const allowedNav=nav.filter(([,label])=>!disabledTabs.includes(label)&&authorizedTabs.includes(label)&&!previewHiddenTabs.includes(label));
  const visibleNav=mergeNavigationOrder(allowedNav,previewOrder);
  const previewRenderableNav=visibleNav.filter(([key])=>key!=="quickBoard");
  const displayTab=previewRenderableNav.some(([key])=>key===tab)?tab:(previewRenderableNav[0]?.[0]||"");

  return <><main className="app professor-preview-app">
    <header className="topbar"><Brand compact/><div className="top-user"><span className="top-user-name">{previewProfile.full_name||"Profe"}</span><button className="topbar-exit" onClick={onLogout}>Salir</button></div></header>
    <div className="professor-preview-admin-bar">
      <button type="button" onClick={onBackAdmin}>← Administración</button>
      <span>👨‍🏫 Vista Profe · {previewProfile.full_name}</span>
      <button type="button" className="professor-preview-change" onClick={()=>{setSelectedId("");setTab("home");}}>Cambiar Profe</button>
    </div>
    <nav>{visibleNav.map(([key,label])=><button key={key} data-feature-tab={label} className={key==="quickBoard"?(previewBoardOpen?"active":""):(!previewBoardOpen&&displayTab===key?"active":"")} onClick={()=>key==="quickBoard"?setPreviewBoardOpen(true):setTab(key)}>{key==="training"&&<span className="nav-training-explicit-icon" aria-hidden="true">📚</span>}{label}{key==="requests"&&pendingCount>0?" ("+pendingCount+")":""}</button>)}</nav>
    <div className="content"><div className="watermark"/><div className="content-inner">{!displayTab&&<div className="professor-preview-no-permissions">Este Profe No Tiene Herramientas Habilitadas.</div>}
      {previewProfile.preview_self&&professorCategoryIds.length===0&&<div className="professor-preview-no-permissions">Tu Perfil Profe Todavía No Tiene Categorías Asignadas. Volvé A Administración → Permisos y Configurá Las Categorías Que Querés Tener Como Profe.</div>}
      {!["training","settings","requests","matches"].includes(displayTab)&&<div className="tab-refresh-row">
        <button type="button" className="tab-refresh-button" disabled={refreshing} onClick={refreshPreview}>
          <span aria-hidden="true" className={refreshing?"spinning":""}>↻</span>
          {refreshing?"Actualizando...":"Actualizar"}
        </button>
      </div>}
      {displayTab==="home"&&<Attendance key={"preview-home:"+version+":"+previewProfile.id} profile={previewProfile} players={allPlayers} categories={attendanceCategories} permissions={previewPermissions} refresh={refreshPreview} restrictCategoryIds={restrictCategoryIds}/>}
      {displayTab==="players"&&<Players key={"preview-players:"+version+":"+previewProfile.id} profile={previewProfile} players={allPlayers} categories={visibleCategories} permissions={previewPermissions} refresh={refreshPreview}/>}
      {displayTab==="history"&&<History key={"preview-history:"+version+":"+previewProfile.id} profile={previewProfile} players={allPlayers} categories={visibleCategories} permissions={previewPermissions} refresh={refreshPreview}/>}
      {displayTab==="schedule"&&<TrainingSchedule key={"preview-schedule:"+version}/>}
      {displayTab==="programming"&&<ProgramacionHub key={"preview-programming:"+version+":"+previewProfile.id} compact simpleMode allowedCategories={professorStandingsCategories} unrestricted={false}/>} 
      {displayTab==="matches"&&<PartidosHub key={"preview-matches:"+version+":"+previewProfile.id} compact unrestricted allowedCategories={professorStandingsCategories} canManageStats={previewProfile.can_manage_match_stats===true||previewProfile.preview_self===true} canViewStats={previewProfile.can_manage_match_stats===true||previewProfile.preview_self===true} canOpenBoard={previewProfile.preview_self===true||!Array.isArray(previewProfile.professor_allowed_tabs)||previewProfile.professor_allowed_tabs.includes("Pizarra")}/>} 
      {displayTab==="standings"&&<StandingsHub key={"preview-standings:"+version+":"+previewProfile.id} compact staffMode allowComparison={previewProfile.can_view_standings_comparison===true||previewProfile.preview_self===true} allowGeneralPositions={previewProfile.can_view_general_standings===true||previewProfile.preview_self===true} allowedCategories={professorStandingsCategories} unrestricted={false}/>} 
      {displayTab==="payments"&&<AdminPaymentPanel key={"preview-payments:"+version+":"+previewProfile.id} role="admin" userId={previewProfile.id} canApprovePayments={previewProfile.can_approve_payments===true} embedded/>}
      {displayTab==="requests"&&<RequestsPage profile={previewProfile} allowedCategoryIds={editableCategoryIds}/>}
      {displayTab==="training"&&<ProfessorTrainingHub profile={previewProfile} simulationMode/>}
      {displayTab==="planning"&&<PlanningHub key={"preview-planning:"+version+":"+previewProfile.id} profile={previewProfile} categories={visibleCategories} permissions={previewPermissions} simulationMode/>}
      {displayTab==="settings"&&<SolapasSettings profile={previewProfile} disabledTabs={disabledTabs} onSavedVisibility={()=>{}} navigationItems={allowedNav} navigationOrder={previewOrder} onSavedOrder={setPreviewOrder} personalHiddenTabs={previewHiddenTabs} onSavedPersonalVisibility={setPreviewHiddenTabs} readOnly/>}
    </div></div>
    <footer><img src={LOGO} alt=""/><span>{APP_NAME} · {TAGLINE}</span></footer>
  </main><QuickTacticalBoard open={previewBoardOpen} onClose={()=>setPreviewBoardOpen(false)}/></>;
}

function App() {
  const [session,setSession]=useState(null),[profile,setProfile]=useState(null),[playerSession,setPlayerSession]=useState(readStoredPlayer),[players,setPlayers]=useState([]),[categories,setCategories]=useState([]),[permissions,setPermissions]=useState({}),[tab,setTab]=useState("home");
  const [disabledTabs,setDisabledTabs]=useState([]),[navigationOrder,setNavigationOrder]=useState([]),[personalHiddenTabs,setPersonalHiddenTabs]=useState([]),[quickBoardOpen,setQuickBoardOpen]=useState(false);
  const [dualPlayerAvailable,setDualPlayerAvailable]=useState(false),[dualPlayerMode,setDualPlayerMode]=useState(false),[professorPreviewMode,setProfessorPreviewMode]=useState(false);
  const [pendingRequestCount,setPendingRequestCount]=useState(0);
  const [tabRefreshVersion,setTabRefreshVersion]=useState(0),[tabRefreshing,setTabRefreshing]=useState(false);
  const authIntent = useRef(null), authEpoch = useRef(0);
  function clearIdentity() { setSession(null); setProfile(null); setPlayerSession(null); setPlayers([]); setCategories([]); setPermissions({}); setDisabledTabs([]); setNavigationOrder([]); setPersonalHiddenTabs([]); setQuickBoardOpen(false); setDualPlayerAvailable(false); setDualPlayerMode(false); setProfessorPreviewMode(false); setPendingRequestCount(0); }
  async function applySession(current) {
    const epoch = ++authEpoch.current;
    if (!isAuthSession(current)) { clearIdentity(); return; }
    const p = await supabase.from('profiles').select('*').eq('id',current.user.id).maybeSingle();
    if (epoch !== authEpoch.current) return;
    if (p.error || !p.data) { clearIdentity(); return; }
    if (p.data.role === 'player') {
      setSession(null); setProfile(null);
      if (p.data.active === true && p.data.approval_status === 'approved') setPlayerSession(current);
      else setPlayerSession(null);
      return;
    }
    if (!['admin','super_admin'].includes(p.data.role)) { clearIdentity(); return; }
    const [c, pe, ps, ui, pref] = await Promise.all([
      supabase.from('categories').select('*').eq('active',true).order('gender').order('name'),
      supabase.from('admin_category_permissions').select('category_id,can_view,can_edit,can_attendance').eq('admin_id',current.user.id),
      supabase.from('players').select('*').eq('active',true).order('full_name'),
      supabase.from('app_ui_settings').select('disabled_tabs').eq('id','global').maybeSingle(),
      supabase.from('user_ui_preferences').select('navigation_order,hidden_tabs').eq('user_id',current.user.id).maybeSingle()
    ]);
    if (epoch !== authEpoch.current) return;
    const map = Object.fromEntries((pe.data||[]).map(x=>[x.category_id,x]));
    let nextPlayers = ps.data || [];
    if (p.data.role === "super_admin") {
      const emailRows = await supabase.rpc("get_superadmin_player_account_emails");
      if (!emailRows.error) {
        const byId = Object.fromEntries((emailRows.data || []).map(row => [row.player_id, row.email || null]));
        nextPlayers = nextPlayers.map(row => ({...row, account_email: byId[row.id] ?? null}));
      }
    }
    const ownPlayer = nextPlayers.find(row=>row.user_id===current.user.id && row.active && row.approval_status==="approved");
    const allowedCategories = (c.data||[]).filter(category =>
      can(p.data,category,map) || canAttend(p.data,category,map)
    );
    setPermissions(map); setCategories(allowedCategories); setPlayers(nextPlayers); setDisabledTabs(Array.isArray(ui.data?.disabled_tabs)?ui.data.disabled_tabs:[]); setNavigationOrder(Array.isArray(pref.data?.navigation_order)?pref.data.navigation_order:[]); setPersonalHiddenTabs(Array.isArray(pref.data?.hidden_tabs)?pref.data.hidden_tabs:[]); setDualPlayerAvailable(!!ownPlayer);
    setPlayerSession(null); setProfile(p.data); setSession(current);
  }
  useEffect(()=>{
    let mounted = true;
    const accept = current => { if (mounted && !authIntent.current) void applySession(current); };
    // Preserve only a validated legacy session when no Auth session exists.
    supabase.auth.getSession().then(({data})=>{if(data.session)accept(data.session)});
    const {data:{subscription}}=supabase.auth.onAuthStateChange((event,current)=>{
      if (event === 'INITIAL_SESSION' && !current) return;
      setTimeout(()=>accept(current), 0);
    });
    return ()=>{mounted=false;authEpoch.current++;subscription.unsubscribe();};
  },[]);
  useEffect(()=>{
    const openQuickBoard=()=>{
      const allowed=profile?.role==="super_admin"||!Array.isArray(profile?.professor_allowed_tabs)||profile.professor_allowed_tabs.includes("Pizarra");
      if(allowed&&!disabledTabs.includes("Pizarra"))setQuickBoardOpen(true);
    };
    window.addEventListener("voley:quick-board-open",openQuickBoard);
    return()=>window.removeEventListener("voley:quick-board-open",openQuickBoard);
  },[profile?.role,profile?.professor_allowed_tabs,disabledTabs.join("|")]);

  useEffect(()=>{
    let stopped = false;
    let channel = null;
    let timer = null;

    const syncAccess = () => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const { data } = await supabase.auth.getSession();
        const current = data?.session;
        if (stopped || !isAuthSession(current)) return;
        await applySession(current);
      }, 50);
    };

    const bindRealtime = async () => {
      const { data } = await supabase.auth.getSession();
      const current = data?.session;
      if (stopped || !isAuthSession(current)) return;

      const userId = current.user.id;
      channel = supabase
        .channel(`access-sync:${userId}`)
        .on('postgres_changes', {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        }, syncAccess)
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'admin_category_permissions',
        }, syncAccess)
        .subscribe();
    };

    void bindRealtime();

    const syncOnFocus = () => syncAccess();
    const syncOnOnline = () => syncAccess();
    const syncOnVisibility = () => {
      if (document.visibilityState === 'visible') syncAccess();
    };

    window.addEventListener('focus', syncOnFocus);
    window.addEventListener('online', syncOnOnline);
    document.addEventListener('visibilitychange', syncOnVisibility);

    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('focus', syncOnFocus);
      window.removeEventListener('online', syncOnOnline);
      document.removeEventListener('visibilitychange', syncOnVisibility);
      if (channel) void supabase.removeChannel(channel);
    };
  },[]);
  useEffect(()=>{
    if(!isAuthSession(session)||!['admin','super_admin'].includes(profile?.role)){
      setPendingRequestCount(0);
      return undefined;
    }
    let stopped=false,timer=null;
    const loadPendingCount=async()=>{
      const r=await supabase.rpc('get_registration_requests');
      if(stopped||r.error)return;
      const playerCount=(Array.isArray(r.data?.players)?r.data.players:[]).filter(x=>x.approval_status==='pending').length;
      const professorCount=profile.role==='super_admin'
        ? (Array.isArray(r.data?.professors)?r.data.professors:[]).filter(x=>x.approval_status==='pending').length
        : 0;
      setPendingRequestCount(playerCount+professorCount);
    };
    const sync=()=>{
      if(stopped)return;
      clearTimeout(timer);
      timer=setTimeout(()=>{if(!stopped)void loadPendingCount();},120);
    };
    void loadPendingCount();
    const channel=supabase.channel(`requests-counter:${profile.id}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'players'},sync)
      .on('postgres_changes',{event:'*',schema:'public',table:'profiles'},sync)
      .subscribe();
    const onFocus=()=>sync();
    const onOnline=()=>sync();
    const onVisibility=()=>{if(document.visibilityState==='visible')sync();};
    window.addEventListener('focus',onFocus);
    window.addEventListener('online',onOnline);
    document.addEventListener('visibilitychange',onVisibility);
    return()=>{
      stopped=true;
      clearTimeout(timer);
      window.removeEventListener('focus',onFocus);
      window.removeEventListener('online',onOnline);
      document.removeEventListener('visibilitychange',onVisibility);
      void supabase.removeChannel(channel);
    };
  },[session,profile?.id,profile?.role]);
  const refresh=()=>isAuthSession(session)?applySession(session):Promise.resolve();
  async function refreshCurrentTab(){
    if(tabRefreshing)return;
    setTabRefreshing(true);
    try{
      await refresh();
      setTabRefreshVersion(v=>v+1);
    }finally{
      setTabRefreshing(false);
    }
  }


  const logout=async()=>{authEpoch.current++;removeStoredPlayer(localStorage);clearIdentity();await supabase.auth.signOut({scope:'local'});};
  async function acceptAdmin(current) {
    if (!isAuthSession(current)) throw new Error('La Sesión No Es Válida. Volvé A Ingresar.');
    const p = await supabase.from('profiles').select('role,active,approval_status').eq('id',current.user.id).maybeSingle();
    if (p.error || !['admin','super_admin'].includes(p.data?.role) || p.data?.active !== true || p.data?.approval_status !== 'approved') {
      clearIdentity(); await supabase.auth.signOut({scope:'local'});
      throw new Error('Esta Cuenta No Tiene Acceso Como Profe Aprobado.');
    }
    await applySession(current);
  }
  async function acceptPlayer(current) {
    if (isLegacySession(current)) {
      storeLegacyPlayer(current);
      setPlayerSession(current);
      return;
    }
    if (!isAuthSession(current)) throw new Error('La Sesión No Es Válida. Volvé A Ingresar.');
    const p = await supabase.from('profiles').select('role,active,approval_status').eq('id',current.user.id).maybeSingle();
    if (p.error || !p.data) {
      clearIdentity(); await supabase.auth.signOut({scope:'local'});
      throw new Error('No Se Pudo Verificar El Estado De Tu Cuenta.');
    }
    if (p.data.role !== 'player') {
      clearIdentity(); await supabase.auth.signOut({scope:'local'});
      throw new Error('Esta Cuenta No Corresponde A Un Jugador@.');
    }
    if (p.data.active !== true || p.data.approval_status !== 'approved') {
      clearIdentity(); await supabase.auth.signOut({scope:'local'});
      throw new Error('Tu Cuenta Está Pendiente De Aprobación. Un Profe Autorizado O El Super Administrador Debe Aprobarla Antes De Que Puedas Ingresar.');
    }
    setPlayerSession(current);
  }
  useEffect(()=>{
    if(profile?.role!=="admin")return;
    const allowed=Array.isArray(profile.professor_allowed_tabs)?profile.professor_allowed_tabs:null;
    if(!allowed)return;
    const byKey={
      home:"Asistencia",players:"Jugador@s",history:"Historial",schedule:"Horarios",programming:"Programación",
      matches:"Partidos",standings:"Posiciones",quickBoard:"Pizarra",training:"Entrenamiento",planning:"Planificación",
      payments:"Pagos",requests:"Solicitudes",settings:"Solapas"
    };
    const currentLabel=byKey[tab];
    const fallback=Object.entries(byKey).find(([,label])=>allowed.includes(label)&&!disabledTabs.includes(label)&&!personalHiddenTabs.includes(label))?.[0]||"";
    if(currentLabel&&(!allowed.includes(currentLabel)||disabledTabs.includes(currentLabel)||personalHiddenTabs.includes(currentLabel))){
      if(fallback&&fallback!==tab)setTab(fallback);
    }
    if(quickBoardOpen&&(!allowed.includes("Pizarra")||disabledTabs.includes("Pizarra")))setQuickBoardOpen(false);
  },[profile?.role,profile?.professor_allowed_tabs,tab,quickBoardOpen,disabledTabs.join("|"),personalHiddenTabs.join("|")]);

  if (professorPreviewMode&&profile?.role==="super_admin"&&isAuthSession(session)) return <ProfessorPreviewDashboard superAdminProfile={profile} allPlayers={players} allCategories={categories} disabledTabs={disabledTabs} onLogout={logout} onBackAdmin={()=>setProfessorPreviewMode(false)}/>;
  if (dualPlayerMode&&profile?.role==="super_admin"&&isAuthSession(session)) return <SuperAdminPlayerGateway session={session} categories={categories} ownPlayerAvailable={dualPlayerAvailable} onLogout={logout} onBackAdmin={()=>setDualPlayerMode(false)}/>;
  if (dualPlayerMode&&isAuthSession(session)) return <PlayerDashboard session={session} onLogout={logout} onBackAdmin={()=>setDualPlayerMode(false)}/>;
  if ((isAuthSession(playerSession)||isLegacySession(playerSession))&&!session) return <PlayerDashboard session={playerSession} onLogout={logout}/>;
  if(!isAuthSession(session)||!['admin','super_admin'].includes(profile?.role)) return <Login
    onAuthStart={mode=>{authIntent.current=mode;authEpoch.current++;}}
    onAuthEnd={()=>{authIntent.current=null;}}
    onAdmin={acceptAdmin}
    onPlayer={acceptPlayer}/>;
  const nav=[['home','Asistencia'],['players','Jugador@s'],['history','Historial'],['schedule','Horarios'],['programming','Programación'],['matches','Partidos'],['standings','Posiciones'],['quickBoard','Pizarra'],['training','Entrenamiento'],['planning','Planificación'],['payments','Pagos'],['requests','Solicitudes']];
  const showPlayerPortal=dualPlayerAvailable||profile.role==="super_admin";
  if(showPlayerPortal)nav.splice(2,0,['playerProfile','Jugador']);
  if(profile.role==='super_admin'){
    nav.splice(showPlayerPortal?3:2,0,['professorPreview','Profe']);
    nav.push(['admins','Profes'],['categories','Categorías'],['permissions','Permisos']);
  }
  nav.push(['settings','Solapas']);
  const authorizedTabs = profile.role==="super_admin"||!Array.isArray(profile.professor_allowed_tabs)?null:profile.professor_allowed_tabs;
  const globallyAllowedNav = profile.role === "super_admin"
    ? nav
    : nav.filter(([,label])=>!disabledTabs.includes(label)&&(!authorizedTabs||authorizedTabs.includes(label)));
  const allowedNav = globallyAllowedNav.filter(([,label])=>!personalHiddenTabs.includes(label));
  const visibleNav = mergeNavigationOrder(allowedNav,navigationOrder);
  const renderableVisibleNav = visibleNav.filter(([key])=>!["playerProfile","professorPreview","quickBoard"].includes(key));
  const displayTab = renderableVisibleNav.some(([key])=>key===tab)?tab:(renderableVisibleNav[0]?.[0]||"");
  return <><main className="app"><header className="topbar"><Brand compact/><div className="top-user"><span className="top-user-name">{profile.full_name||"Profe"}</span><button className="topbar-exit" onClick={logout}>Salir</button></div></header><nav>{visibleNav.map(([k,l])=><button key={k} data-feature-tab={l} className={k==="playerProfile"?"player-profile-nav":k==="professorPreview"?"professor-preview-nav":k==="quickBoard"?(quickBoardOpen?"active":""):(!quickBoardOpen&&displayTab===k?"active":"")} onClick={()=>k==="playerProfile"?setDualPlayerMode(true):k==="professorPreview"?setProfessorPreviewMode(true):k==="quickBoard"?setQuickBoardOpen(true):setTab(k)}>{k==="training"&&<span className="nav-training-explicit-icon" aria-hidden="true">📚</span>}{l}{k==="requests"&&pendingRequestCount>0?` (${pendingRequestCount})`:""}</button>)}</nav><div className="content"><div className="watermark"/><div className="content-inner">
    {!displayTab&&<div className="professor-preview-no-permissions">No Tenés Herramientas Habilitadas. Pedile Al Super Administrador Que Autorice Al Menos Una Solapa.</div>}
    {displayTab&&!["training","settings","requests","matches"].includes(displayTab)&&<div className="tab-refresh-row">
      <button type="button" className="tab-refresh-button" disabled={tabRefreshing} onClick={refreshCurrentTab} aria-live="polite">
        <span aria-hidden="true" className={tabRefreshing?"spinning":""}>↻</span>
        {tabRefreshing?"Actualizando...":"Actualizar"}
      </button>
    </div>}
    {displayTab==='home'&&<Attendance key={`home:${tabRefreshVersion}`} profile={profile} players={players} categories={categories} permissions={permissions} refresh={refresh}/>}
    {displayTab==='players'&&<Players key={`players:${tabRefreshVersion}`} profile={profile} players={players} categories={categories} permissions={permissions} refresh={refresh}/>}
    {displayTab==='history'&&<History key={`history:${tabRefreshVersion}`} profile={profile} players={players} categories={categories} permissions={permissions} refresh={refresh}/>}
    {displayTab==='schedule'&&<TrainingSchedule key={`schedule:${tabRefreshVersion}`}/>}
    {displayTab==='programming'&&<ProgramacionHub key={`programming:${tabRefreshVersion}:${profile.id}`} allowedCategories={categories} unrestricted={profile.role==="super_admin"} simpleMode={profile.role!=="super_admin"}/>} 
    {displayTab==='matches'&&<PartidosHub key={`matches:${tabRefreshVersion}:${profile.id}`} unrestricted allowedCategories={categories} canManageStats={profile.role==="super_admin"||profile.can_manage_match_stats===true} canViewStats={profile.role==="super_admin"||profile.can_manage_match_stats===true} canOpenBoard={profile.role==="super_admin"||!Array.isArray(profile.professor_allowed_tabs)||profile.professor_allowed_tabs.includes("Pizarra")}/>} 
    {displayTab==='standings'&&<StandingsHub key={`standings:${tabRefreshVersion}:${profile.id}`} allowedCategories={categories} unrestricted={profile.role==="super_admin"} staffMode={profile.role!=="super_admin"} allowComparison={profile.can_view_standings_comparison===true} allowGeneralPositions={profile.role==="super_admin"||profile.can_view_general_standings===true}/>} 
    {displayTab==='training'&&<ProfessorTrainingHub profile={profile}/>}
    {displayTab==='planning'&&<PlanningHub key={`planning:${tabRefreshVersion}:${profile.id}`} profile={profile} categories={categories} permissions={permissions}/>}
    {displayTab==='payments'&&<AdminPaymentPanel key={`payments:${tabRefreshVersion}`} role={profile.role} userId={profile.id} canApprovePayments={profile.role==="super_admin"||profile.can_approve_payments===true} embedded/>}
    {displayTab==='requests'&&<RequestsPage profile={profile}/>}
    {displayTab==='admins'&&<AdminUsers key={`admins:${tabRefreshVersion}`} profile={profile}/>}
    {displayTab==='categories'&&<Categories key={`categories:${tabRefreshVersion}`} profile={profile} categories={categories} refresh={refresh}/>}
    {displayTab==='permissions'&&<Permissions key={`permissions:${tabRefreshVersion}`} profile={profile} categories={categories}/>}
    {displayTab==='settings'&&<SolapasSettings profile={profile} disabledTabs={disabledTabs} onSavedVisibility={setDisabledTabs} navigationItems={globallyAllowedNav} navigationOrder={navigationOrder} onSavedOrder={setNavigationOrder} personalHiddenTabs={personalHiddenTabs} onSavedPersonalVisibility={setPersonalHiddenTabs}/>}
  </div></div><footer><img src={LOGO} alt=""/><span>{APP_NAME} · {TAGLINE}</span></footer></main><QuickTacticalBoard open={quickBoardOpen} onClose={()=>setQuickBoardOpen(false)}/></>;
}
export default App;