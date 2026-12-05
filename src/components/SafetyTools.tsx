import { useEffect, useState } from 'react'
import { api } from '../api'
import { km } from '../status'
import type { FamilyState, Member, ShareLink } from '../types'

const hm = (ts: number) => new Date(ts).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone
type Coords = GeolocationCoordinates | undefined
const here = (c: Coords) => (c ? { lat: c.latitude, lon: c.longitude, acc: c.accuracy } : {})

/** Viaje vigilado: "Voy a Casa, llego en 40 min". Si no llega a tiempo, la familia recibe aviso. */
export function JourneyCard({ me, state, coords, onClose }: { me: Member | undefined; state: FamilyState; coords: Coords; onClose: () => void }) {
  const [placeId, setPlaceId] = useState<number | ''>('')
  const [minutes, setMinutes] = useState(30)
  const [error, setError] = useState<string | null>(null)
  const j = me?.journey
  const run = (path: string, body: object = {}) => api(path, { body }).then(() => setError(null)).catch((e) => setError(e.message))

  if (j) {
    const late = j.overdue
    return (
      <div className={`tool-card journey ${late ? 'late' : ''}`}>
        <strong>🚌 Vas a {j.destName}</strong>
        <div className="small">
          {late ? `⏰ Ibas a llegar a las ${hm(j.eta)}` : `Llegas como a las ${hm(j.liveEta ?? j.eta)}`}
          {j.remainingM != null && ` · faltan ${km(j.remainingM)}`}
        </div>
        <div className="muted small">Tu familia ve tu camino. Al llegar se cierra solo; si no llegas a tiempo, les avisa.</div>
        <div className="row">
          <button className="primary" onClick={() => run('/journeys/current/arrived')}>✅ Llegué bien</button>
          <button onClick={() => run('/journeys/current/extend', { minutes: 15 })}>+15 min</button>
          <button onClick={() => confirm('¿Cancelar el viaje vigilado?') && run('/journeys/current/cancel')}>Cancelar</button>
        </div>
        {error && <p className="error">{error}</p>}
      </div>
    )
  }

  const start = async () => {
    if (!placeId) { setError('Elige a dónde vas'); return }
    await api('/journeys', { body: { placeId, minutes, tz: tz(), ...here(coords) } })
      .then(() => { setError(null); onClose() })
      .catch((e) => setError(e.message))
  }
  return (
    <div className="tool-card">
      <strong>🚌 Viaje vigilado</strong>
      <div className="muted small">Tu familia verá tu camino y la hora de llegada. Si no llegas a tiempo, les avisa con tu ubicación.</div>
      {state.places.length === 0 ? (
        <p className="small">Primero guarda tus lugares (Casa, Escuela…) en la pestaña 📍 Lugares.</p>
      ) : (
        <>
          <label className="small">Voy a
            <select value={placeId} onChange={(e) => setPlaceId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Elige…</option>
              {state.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="small">Llego en
            <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
              {[10, 15, 20, 30, 40, 45, 60, 75, 90, 120, 180].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`}</option>)}
            </select>
          </label>
        </>
      )}
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="primary" onClick={start} disabled={!state.places.length}>Empezar</button>
        <button onClick={onClose}>Cerrar</button>
      </div>
    </div>
  )
}

/** Enlace temporal para alguien que no tiene Homie (abuelos, una amiga, el taxi). */
export function ShareCard({ me, coords, onClose }: { me: Member | undefined; coords: Coords; onClose: () => void }) {
  const [links, setLinks] = useState<ShareLink[]>([])
  const [msg, setMsg] = useState<string | null>(null)
  const load = () => api<ShareLink[]>('/share').then(setLinks).catch(() => {})
  useEffect(() => { load() }, [])

  const url = (l: ShareLink) => `${window.location.origin}/s/${l.token}`
  const send = async (l: ShareLink) => {
    const text = `📍 Sigue mi ubicación en vivo hasta las ${hm(l.expiresAt)}: ${url(l)}`
    if (navigator.share) {
      // Algunos navegadores sólo permiten compartir justo después de un toque; si no, el usuario toca "Enviar".
      await navigator.share({ text }).catch((e) => { if (e?.name !== 'AbortError') setMsg('✅ Enlace creado. Toca “Enviar” para mandarlo por WhatsApp.') })
      return
    }
    await navigator.clipboard.writeText(text).then(() => setMsg('Enlace copiado. Pégalo en WhatsApp.')).catch(() => setMsg(url(l)))
  }
  const create = async (minutes: number) => {
    try {
      const l = await api<ShareLink>('/share', { body: { minutes, ...here(coords) } })
      await load()
      await send(l)
    } catch (e) { setMsg((e as Error).message) }
  }
  const stop = (l: ShareLink) => api(`/share/${l.token}`, { method: 'DELETE' }).then(load)

  return (
    <div className="tool-card">
      <strong>🔗 Compartir mi ubicación con alguien de fuera</strong>
      <div className="muted small">Crea un enlace que se puede abrir sin cuenta y deja de funcionar solo. No muestra a nadie más de la familia.</div>
      {!me?.sharing && <p className="error">Tu ubicación está en pausa: actívala en Ajustes para que el enlace muestre dónde estás.</p>}
      <div className="row">
        {[[60, '1 hora'], [240, '4 horas'], [480, '8 horas']].map(([m, label]) => (
          <button key={m} onClick={() => create(m as number)}>{label}</button>
        ))}
      </div>
      {links.length > 0 && (
        <ul className="links">
          {links.map((l) => (
            <li key={l.token}>
              <span className="grow small">Activo hasta las {hm(l.expiresAt)}</span>
              <button className="link small" onClick={() => send(l)}>Enviar</button>
              <button className="link small" onClick={() => stop(l)}>Dejar de compartir</button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p className="small">{msg}</p>}
      <div className="row"><button onClick={onClose}>Cerrar</button></div>
    </div>
  )
}
