import { useEffect, useMemo, useState } from 'react'
import { api, initials, timeAgo } from '../api'
import type { Member, Place, Schedule, Timeline, TimelineItem } from '../types'
import { SchedulesSection } from './Schedules'
import { statusText } from '../status'

const hm = (ts: number) => new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

function duration(ms: number) {
  const min = Math.max(1, Math.round(ms / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`
}

function dayRange(offset: number) {
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - offset)
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return { from: start.getTime(), to: Math.min(end.getTime() - 1, Date.now()) }
}

function dayLabel(offset: number) {
  if (offset === 0) return 'Hoy'
  if (offset === 1) return 'Ayer'
  const d = new Date()
  d.setDate(d.getDate() - offset)
  return d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })
}

interface Props {
  member: Member
  places: Place[]
  schedules: Schedule[]
  onBack: () => void
  onFly: (lat: number, lon: number) => void
  onFit: (points: [number, number][]) => void
  onRoute: (points: [number, number][]) => void
  onSavePlace: (lat: number, lon: number) => void
}

export function MemberDetail({ member, places, schedules, onBack, onFly, onFit, onRoute, onSavePlace }: Props) {
  const [day, setDay] = useState(0)
  const [timeline, setTimeline] = useState<Timeline | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showDirections, setShowDirections] = useState(false)
  const loc = member.location
  // Se recarga al cambiar de día y cuando llega una ubicación nueva de esta persona.
  const lastTs = loc?.ts ?? 0

  useEffect(() => {
    let cancelled = false
    const { from, to } = dayRange(day)
    api<Timeline>(`/timeline/${member.id}?from=${from}&to=${to}`)
      .then((t) => { if (!cancelled) { setTimeline(t); setError(null); onRoute(t.points) } })
      .catch((e) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [member.id, day, lastTs, onRoute])

  const items = useMemo(() => [...(timeline?.items ?? [])].reverse(), [timeline]) // lo más reciente arriba
  const dest = loc ? `${loc.lat},${loc.lon}` : ''

  return (
    <div className="member-detail">
      <div className="detail-head">
        <button className="icon back" onClick={onBack} aria-label="Volver">←</button>
        <div className="avatar" style={{ background: member.color }}>{initials(member.name)}</div>
        <div className="grow">
          <strong>{member.name}</strong>
          <div className="small">{statusText(member)}</div>
          {loc && <div className="muted small">Actualizado {timeAgo(loc.ts)}{loc.battery != null ? ` · 🔋${loc.battery}%` : ''}</div>}
        </div>
      </div>

      {loc && (
        <div className="row detail-actions">
          <button onClick={() => onFly(loc.lat, loc.lon)}>🎯 Ver en mapa</button>
          <button className="primary" onClick={() => setShowDirections(!showDirections)}>🧭 Cómo llegar</button>
        </div>
      )}
      {showDirections && loc && (
        <div className="directions">
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=driving`} target="_blank" rel="noreferrer">Google Maps</a>
          <a href={`https://waze.com/ul?ll=${dest}&navigate=yes`} target="_blank" rel="noreferrer">Waze</a>
          <a href={`https://maps.apple.com/?daddr=${dest}&dirflg=d`} target="_blank" rel="noreferrer">Apple Maps</a>
        </div>
      )}

      <SchedulesSection member={member} places={places} schedules={schedules} />

      <div className="days">
        {[0, 1, 2, 3, 4, 5, 6].map((d) => (
          <button key={d} className={day === d ? 'active' : ''} onClick={() => setDay(d)}>{dayLabel(d)}</button>
        ))}
      </div>

      {error && <p className="error">{error}</p>}
      {timeline?.paused && <p className="muted small">{member.name} pausó su ubicación.</p>}
      {timeline && !timeline.paused && items.length === 0 && <p className="muted small">Sin movimientos registrados este día.</p>}

      <ul className="timeline">
        {items.map((it, k) => <TimelineRow key={k} item={it} onFly={onFly} onFit={onFit} onSavePlace={onSavePlace} />)}
      </ul>
    </div>
  )
}

function TimelineRow({ item, onFly, onFit, onSavePlace }: {
  item: TimelineItem; onFly: Props['onFly']; onFit: Props['onFit']; onSavePlace: Props['onSavePlace']
}) {
  const range = `${item.startedBefore ? 'desde antes' : hm(item.start)} – ${item.ongoing ? 'ahora' : hm(item.end)}`
  if (item.type === 'trip') {
    return (
      <li className={`trip ${item.ongoing ? 'ongoing' : ''}`} onClick={() => onFit(item.points)}>
        <span className="tl-icon">🚗</span>
        <div className="grow">
          <strong>{item.ongoing ? 'En camino' : 'Trayecto'}</strong>
          <div className="muted small">{range} · {duration(item.end - item.start)} · {(item.distanceM / 1000).toFixed(1)} km{item.maxKmh ? ` · máx ${item.maxKmh} km/h` : ''}</div>
        </div>
      </li>
    )
  }
  return (
    <li className={`stay ${item.ongoing ? 'ongoing' : ''}`} onClick={() => onFly(item.lat, item.lon)}>
      <span className="tl-icon">{item.placeName ? (/casa|home/i.test(item.placeName) ? '🏠' : '📍') : '❔'}</span>
      <div className="grow">
        <strong>{item.placeName ?? 'Lugar sin nombre'}</strong>
        <div className="muted small">{range} · {duration(item.end - item.start)}</div>
        {!item.placeName && (
          <button className="link small" onClick={(e) => { e.stopPropagation(); onSavePlace(item.lat, item.lon) }}>+ Guardar como lugar</button>
        )}
      </div>
    </li>
  )
}
