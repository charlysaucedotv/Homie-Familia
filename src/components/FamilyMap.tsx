import { useEffect, useState } from 'react'
import { MapContainer, TileLayer, Marker, Circle, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { initials, timeAgo } from '../api'
import type { Member, Place } from '../types'

const avatarIcon = (m: Member, selected: boolean, stale: boolean) =>
  L.divIcon({
    className: '',
    html: `<div class="avatar-pin${selected ? ' selected' : ''}${stale ? ' stale' : ''}" style="--c:${m.color}"><span>${initials(m.name)}</span></div>`,
    iconSize: [44, 52],
    iconAnchor: [22, 52],
  })

function FlyTo({ target }: { target: [number, number] | null }) {
  const map = useMap()
  useEffect(() => { if (target) map.flyTo(target, Math.max(map.getZoom(), 15), { duration: 0.8 }) }, [target, map])
  return null
}

function FitTo({ target }: { target: [number, number][] | null }) {
  const map = useMap()
  useEffect(() => {
    if (!target || target.length === 0) return
    if (target.length === 1) map.flyTo(target[0], 16, { duration: 0.8 })
    else map.flyToBounds(L.latLngBounds(target), { padding: [50, 50], maxZoom: 16, duration: 0.8 })
  }, [target, map])
  return null
}

function FitOnce({ points }: { points: [number, number][] }) {
  const map = useMap()
  const has = points.length > 0
  useEffect(() => {
    if (!has) return
    if (points.length === 1) map.setView(points[0], 15)
    else map.fitBounds(L.latLngBounds(points), { padding: [60, 60], maxZoom: 16 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [has, map])
  return null
}

function ClickHandler({ onClick }: { onClick?: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (e) => onClick?.(e.latlng.lat, e.latlng.lng) })
  return null
}

interface Props {
  members: Member[]
  places: Place[]
  selectedId: number | null
  flyTarget: [number, number] | null
  history: [number, number][]
  draftPlace: { lat: number; lon: number; radius: number } | null
  fitTarget?: [number, number][] | null
  onSelect: (id: number) => void
  onMapClick?: (lat: number, lon: number) => void
}

// "Ahora" se actualiza cada minuto para marcar ubicaciones viejas sin leer el reloj durante el render.
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t) }, [intervalMs])
  return now
}

export function FamilyMap({ members, places, selectedId, flyTarget, history, draftPlace, fitTarget = null, onSelect, onMapClick }: Props) {
  const located = members.filter((m) => m.location)
  const points = located.map((m) => [m.location!.lat, m.location!.lon] as [number, number])
  const selected = members.find((m) => m.id === selectedId)
  const now = useNow()

  return (
    <MapContainer center={[19.4326, -99.1332]} zoom={5} className="map" zoomControl={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitOnce points={points} />
      <FlyTo target={flyTarget} />
      <FitTo target={fitTarget} />
      <ClickHandler onClick={onMapClick} />
      {places.map((p) => (
        <Circle key={p.id} center={[p.lat, p.lon]} radius={p.radius} pathOptions={{ color: '#5f3dc4', weight: 2, fillOpacity: 0.1 }}>
          <Tooltip direction="center" permanent className="place-label">{p.name}</Tooltip>
        </Circle>
      ))}
      {draftPlace && (
        <Circle center={[draftPlace.lat, draftPlace.lon]} radius={draftPlace.radius} pathOptions={{ color: '#e8590c', dashArray: '6', fillOpacity: 0.15 }} />
      )}
      {history.length > 1 && selected && (
        <Polyline positions={history} pathOptions={{ color: selected.color, weight: 4, opacity: 0.7 }} />
      )}
      {located.map((m) => {
        const stale = now - m.location!.ts > 30 * 60_000
        return (
          <Marker key={m.id} position={[m.location!.lat, m.location!.lon]} icon={avatarIcon(m, m.id === selectedId, stale)}
            eventHandlers={{ click: () => onSelect(m.id) }} zIndexOffset={m.id === selectedId ? 1000 : 0}>
            <Tooltip direction="top" offset={[0, -50]}>{m.name} · {timeAgo(m.location!.ts)}</Tooltip>
          </Marker>
        )
      })}
      {/* Viaje vigilado: línea punteada hasta el destino */}
      {located.filter((m) => m.journey).map((m) => (
        <Polyline key={`j${m.id}`} positions={[[m.location!.lat, m.location!.lon], [m.journey!.destLat, m.journey!.destLon]]}
          pathOptions={{ color: m.color, dashArray: '6 8', weight: 3, opacity: 0.8 }} />
      ))}
      {!!selected?.location?.acc && (
        <Circle center={[selected.location.lat, selected.location.lon]} radius={selected.location.acc}
          pathOptions={{ color: selected.color, weight: 1, fillOpacity: 0.08 }} />
      )}
    </MapContainer>
  )
}
