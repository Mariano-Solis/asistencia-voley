import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import "./training-schedule.css";

const WEEK = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

export default function TrainingSchedule() {
  const [days, setDays] = useState([]);
  const [slots, setSlots] = useState([]);
  const [selected, setSelected] = useState("Martes");
  const [newDay, setNewDay] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [admin, setAdmin] = useState(false);

  async function refresh() {
    const [d, s] = await Promise.all([
      supabase.from("schedule_days").select("day"),
      supabase.from("schedule_slots").select("id,day,start_time,end_time").order("start_time"),
    ]);
    if (d.error || s.error) { setMessage(d.error?.message || s.error?.message); return; }
    setDays((d.data || []).map(row => row.day).sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b)));
    setSlots(s.data || []);
  }

  useEffect(() => {
    let alive = true;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data?.user?.id) return;
      const { data: profile } = await supabase.from("profiles").select("role,active").eq("id", data.user.id).maybeSingle();
      if (alive) setAdmin(profile?.role === "super_admin" && profile?.active === true);
    });
    refresh();
    return () => { alive = false; };
  }, []);

  useEffect(() => { if (days.length && !days.includes(selected)) setSelected(days[0]); }, [days, selected]);
  const visible = slots.filter(row => row.day === selected);
  const availableDays = WEEK.filter(day => !days.includes(day));

  async function addDay() {
    if (!newDay) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.from("schedule_days").insert({ day: newDay });
    if (error) setMessage(error.code === "23505" ? "Ese día ya está agregado." : error.message);
    else { await refresh(); setSelected(newDay); setNewDay(""); }
    setBusy(false);
  }

  async function removeDay() {
    if (!window.confirm(`¿Quitar ${selected} y sus horarios?`)) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.from("schedule_days").delete().eq("day", selected);
    if (error) setMessage(error.message); else await refresh();
    setBusy(false);
  }

  async function saveSlot(event) {
    event.preventDefault();
    if (!start || !end || end <= start) { setMessage("La hora de fin debe ser posterior a la de inicio."); return; }
    setBusy(true); setMessage("");
    const values = { day: selected, start_time: start, end_time: end };
    const result = editing
      ? await supabase.from("schedule_slots").update(values).eq("id", editing)
      : await supabase.from("schedule_slots").insert(values);
    if (result.error) setMessage(result.error.message);
    else { setStart(""); setEnd(""); setEditing(null); await refresh(); }
    setBusy(false);
  }

  async function removeSlot(id) {
    if (!window.confirm("¿Quitar este horario?")) return;
    setBusy(true); setMessage("");
    const { error } = await supabase.from("schedule_slots").delete().eq("id", id);
    if (error) setMessage(error.message); else await refresh();
    setBusy(false);
  }

  return <section className="training-schedule">
    <div className="training-schedule-head"><div>
      <span className="training-schedule-eyebrow">🏐 Municipalidad de Junín - Voley</span>
      <h1>Horarios</h1><p>Días y horarios de entrenamiento.</p>
    </div></div>
    <div className="training-day-tabs" role="tablist" aria-label="Días de entrenamiento">
      {days.map(day => <button key={day} type="button" role="tab" aria-selected={selected === day} className={selected === day ? "active" : ""} onClick={() => { setSelected(day); setEditing(null); setStart(""); setEnd(""); }}>{day}</button>)}
    </div>
    {days.includes(selected) && <div className="training-day-card">
      <div className="training-day-title"><strong>{selected}</strong>{admin && <button type="button" disabled={busy} onClick={removeDay}>Quitar día</button>}</div>
      <div className="schedule-slots">
        {visible.length ? visible.map(row => <div className="schedule-slot" key={row.id}>
          <strong>{row.start_time.slice(0, 5)} a {row.end_time.slice(0, 5)}</strong>
          {admin && <span><button type="button" onClick={() => { setEditing(row.id); setStart(row.start_time.slice(0, 5)); setEnd(row.end_time.slice(0, 5)); }}>Editar</button><button type="button" disabled={busy} onClick={() => removeSlot(row.id)}>Quitar</button></span>}
        </div>) : <p>Todavía no hay horarios cargados para este día.</p>}
      </div>
      {admin && <form className="schedule-editor" onSubmit={saveSlot}>
        <label>Desde<input type="time" required value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>Hasta<input type="time" required value={end} onChange={e => setEnd(e.target.value)}/></label>
        <button type="submit" disabled={busy}>{editing ? "Guardar horario" : "+ Agregar horario"}</button>
        {editing && <button type="button" onClick={() => { setEditing(null); setStart(""); setEnd(""); }}>Cancelar</button>}
      </form>}
    </div>}
    {admin && availableDays.length > 0 && <div className="schedule-add-day"><label>Agregar día <select value={newDay} onChange={e => setNewDay(e.target.value)}><option value="">Elegí un día</option>{availableDays.map(day => <option key={day}>{day}</option>)}</select></label><button type="button" disabled={busy || !newDay} onClick={addDay}>+ Agregar día</button></div>}
    {message && <p className="schedule-message" role="alert">{message}</p>}
  </section>;
}
