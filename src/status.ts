import type { Member } from './types'

const hm = (ts: number) => new Date(ts).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

export const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`)

function since(ts: number) {
  const min = Math.round((Date.now() - ts) / 60_000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h ${min % 60} min` : `${Math.floor(h / 24)} d`
}

/** Texto corto del estado actual: en un lugar, en camino o sin moverse. */
export function statusText(m: Member): string {
  if (!m.sharing) return '⏸️ Ubicación pausada'
  if (!m.location) return 'Sin ubicación todavía'
  const j = m.journey
  if (j) {
    if (Date.now() > j.eta) return `⏰ Va a ${j.destName} · debía llegar ${hm(j.eta)}${j.remainingM != null ? ` · a ${km(j.remainingM)}` : ''}`
    return `🚌 Va a ${j.destName} · llega ~${hm(j.liveEta ?? j.eta)}${j.remainingM != null ? ` · ${km(j.remainingM)}` : ''}`
  }
  const s = m.status
  if (!s) return 'Ubicación disponible'
  if (s.kind === 'place') return `📍 En ${s.placeName} · desde ${hm(s.since)}`
  if (s.kind === 'moving') return `🚗 En camino${s.speedKmh ? ` · ${s.speedKmh} km/h` : ''}`
  return `🚦 Sin moverse desde ${hm(s.since)} (${since(s.since)})`
}
