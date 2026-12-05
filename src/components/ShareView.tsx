import { useEffect, useState } from 'react'
import { MapContainer, TileLayer, Marker, Circle, Polyline, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { initials, timeAgo } from '../api'
import { km } from '../status'

interface Shared {
  name: string; color: string; sharing: boolean; expiresAt: number
  location: { lat: number; lon: number; acc: number | null; battery: number | null; ts: number } | null
  journey: { destName: string; destLat: number; destLon: number; eta: number; liveEta: number | null; remainingM: number | null } | null
}

const hm = (ts: number) => new Date(ts).toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' })

function Follow({ pos }: { pos: [number, number] | null }) {
  const map = useMap()
  const [lat, lon] = pos ?? [null, null]
  useEffect(() => { if (lat != null && lon != null) map.setView([lat, lon], Math.max(map.getZoom(), 15)) }, [lat, lon, map])
  return null
}

/** Página pública /s/:token — se abre sin cuenta y se actualiza sola. */
export function ShareView({ token }: { token: string }) {
  const [data, setData] = useState<Shared | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const res = await fetch(`/api/public/share/${encodeURIComponent(token)}`, { cache: 'no-store' })
        const body = await res.json().catch(() => ({}))
        if (stop) return
        if (!res.ok) { setError(body.error || 'Este enlace ya no funciona.'); setData(null); return }
        setData(body); setError(null)
      } catch { if (!stop) setError('Sin conexión. Reintentando…') }
    }
    load()
    const t = setInterval(load, 15_000)
    return () => { stop = true; clearInterval(t) }
  }, [token])

  if (error && !data) return <div className="center-screen"><div className="card"><h1 className="brand">🏠 Homie Familia</h1><p>{error}</p></div></div>
  if (!data) return <div className="center-screen"><p>Cargando…</p></div>

  const loc = data.location
  const pos: [number, number] | null = loc ? [loc.lat, loc.lon] : null
  const j = data.journey
  const icon = L.divIcon({ className: '', html: `<div class="avatar-pin" style="--c:${data.color}"><span>${initials(data.name)}</span></div>`, iconSize: [44, 52], iconAnchor: [22, 52] })

  return (
    <div className="app">
      <MapContainer center={pos ?? [19.4326, -99.1332]} zoom={pos ? 15 : 5} className="map" zoomControl={false}>
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Follow pos={pos} />
        {pos && <Marker position={pos} icon={icon} />}
        {pos && !!loc?.acc && <Circle center={pos} radius={loc.acc} pathOptions={{ color: data.color, weight: 1, fillOpacity: 0.08 }} />}
        {pos && j && <Polyline positions={[pos, [j.destLat, j.destLon]]} pathOptions={{ color: data.color, dashArray: '6 8', weight: 3 }} />}
      </MapContainer>
      <section className="panel open share-panel">
        <div className="panel-body">
          <div className="detail-head">
            <div className="avatar" style={{ background: data.color }}>{initials(data.name)}</div>
            <div className="grow">
              <strong>Ubicación de {data.name}</strong>
              {loc ? <div className="muted small">Actualizada {timeAgo(loc.ts)}{loc.battery != null ? ` · 🔋${loc.battery}%` : ''}</div>
                : <div className="muted small">{data.sharing ? 'Aún sin ubicación' : 'Pausó su ubicación'}</div>}
            </div>
          </div>
          {j && <p className="small">🚌 Va a <b>{j.destName}</b> · llega ~{hm(j.liveEta ?? j.eta)}{j.remainingM != null ? ` · faltan ${km(j.remainingM)}` : ''}</p>}
          {loc && (
            <div className="directions">
              <a href={`https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lon}`} target="_blank" rel="noreferrer">🧭 Cómo llegar</a>
            </div>
          )}
          <p className="muted small">Se comparte hasta las {hm(data.expiresAt)} · esta página se actualiza sola</p>
        </div>
      </section>
    </div>
  )
}
