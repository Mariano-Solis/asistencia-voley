import React, { useEffect, useState } from 'react'

const divisions = [
  ['female','sub12','Sub 12 femenino'], ['female','sub14','Sub 14 femenino'],
  ['female','sub16','Sub 16 femenino'], ['female','sub18','Sub 18 femenino'],
  ['female','mayores','Primera femenina'], ['male','sub14','Sub 14 masculino'],
  ['male','sub16','Sub 16 masculino'], ['male','sub18','Sub 18 masculino'],
  ['male','mayores','Primera masculina'],
]

export function JuninStandings() {
  const [division,setDivision] = useState(divisions[0])
  const [result,setResult] = useState(null)
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError(''); setResult(null)
    fetch(`/api/courtrack-standings?branch=${division[0]}&category=${division[1]}`, { signal:controller.signal })
      .then(async response => {
        const payload = await response.json()
        if (!response.ok || payload.error) throw new Error(payload.message || 'No se pudieron cargar las posiciones.')
        setResult(payload)
      }).catch(reason => { if (!controller.signal.aborted) setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  },[division])
  return <section><h2>Posiciones · Federación Mendocina de Vóley</h2>
    <p>Datos públicos de CourTrack. JNN, JNN B y JNN C son códigos de equipos distintos.</p>
    <label>Competencia<select value={`${division[0]}:${division[1]}`} onChange={event => setDivision(divisions.find(item => `${item[0]}:${item[1]}` === event.target.value))}>
      {divisions.map(item => <option key={`${item[0]}:${item[1]}`} value={`${item[0]}:${item[1]}`}>{item[2]}</option>)}
    </select></label>
    {loading && <p role="status">Consultando CourTrack…</p>}{error && <p role="alert">{error}</p>}
    {result && <><p>{result.tournament || division[2]} · {result.stage || 'Tabla de posiciones'}</p>
      <p>JNN: {result.positions.some(row => String(row.id_equipo || '').trim() === 'JNN') ? 'figura en esta tabla' : 'no figura en esta tabla'}</p>
      <ul>{result.positions.map((row,index) => <li key={`${row.id_equipo}:${index}`}><strong>{index+1}. {row.id_equipo || 'Equipo'}</strong></li>)}</ul>
      <small>Actualizado: {new Date(result.fetchedAt).toLocaleString('es-AR')}</small></>}
  </section>
}
