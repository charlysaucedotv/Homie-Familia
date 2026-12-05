import { useState } from 'react'
import { api } from '../api'
import type { Member, Place, Schedule } from '../types'

// Lunes primero; 0 = domingo como en JavaScript.
const DAYS: [number, string][] = [[1, 'L'], [2, 'M'], [3, 'M'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']]

function daysText(days: number[]) {
  const key = [...days].sort().join(',')
  if (key === '1,2,3,4,5') return 'lunes a viernes'
  if (key === '0,1,2,3,4,5,6') return 'todos los días'
  if (key === '0,6') return 'fines de semana'
  const names = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
  return DAYS.filter(([d]) => days.includes(d)).map(([d]) => names[d]).join(', ')
}

/** "Avísame si Yoanni no está en la Escuela a las 8:00". */
export function SchedulesSection({ member, places, schedules }: { member: Member; places: Place[]; schedules: Schedule[] }) {
  const mine = schedules.filter((s) => s.userId === member.id)
  const [open, setOpen] = useState(false)
  const [placeId, setPlaceId] = useState<number | ''>('')
  const [time, setTime] = useState('08:00')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [error, setError] = useState<string | null>(null)
  const placeName = (id: number) => places.find((p) => p.id === id)?.name ?? '—'

  const save = async () => {
    try {
      await api('/schedules', { body: { userId: member.id, placeId, time, days, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } })
      setOpen(false); setError(null)
    } catch (e) { setError((e as Error).message) }
  }
  const toggle = (d: number) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])

  return (
    <div className="schedules">
      <div className="row between">
        <strong className="small">🕗 Avisos con horario</strong>
        {!open && <button className="link small" onClick={() => setOpen(true)}>+ Agregar</button>}
      </div>
      {mine.length === 0 && !open && <p className="muted small">Ej.: avísame si {member.name} no está en la Escuela a las 8:00.</p>}
      <ul className="links">
        {mine.map((s) => (
          <li key={s.id}>
            <span className="grow small">Si no está en <b>{placeName(s.placeId)}</b> a las <b>{s.time}</b> · {daysText(s.days)}</span>
            <button className="icon" title="Eliminar" onClick={() => confirm('¿Eliminar este aviso?') && api(`/schedules/${s.id}`, { method: 'DELETE' })}>🗑️</button>
          </li>
        ))}
      </ul>
      {open && (
        <div className="tool-card">
          {places.length === 0 ? <p className="small">Primero guarda lugares (Casa, Escuela…) en 📍 Lugares.</p> : (
            <>
              <div className="small">Avisar a la familia si <b>{member.name}</b> no está en</div>
              <div className="row">
                <select value={placeId} onChange={(e) => setPlaceId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">Elige lugar…</option>
                  {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="time" />
              </div>
              <div className="day-picker">
                {DAYS.map(([d, l], i) => <button key={i} className={days.includes(d) ? 'active' : ''} onClick={() => toggle(d)}>{l}</button>)}
              </div>
            </>
          )}
          {error && <p className="error">{error}</p>}
          <div className="row">
            <button className="primary" onClick={save} disabled={!placeId || !days.length}>Guardar aviso</button>
            <button onClick={() => { setOpen(false); setError(null) }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}
