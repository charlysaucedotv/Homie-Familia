// Ayudantes para avisos con horario, viajes vigilados y enlaces temporales.
import { db } from './db.js'
import { distanceMeters } from './timeline.js'

export const DEFAULT_TZ = process.env.TZ_DEFAULT || 'America/Mexico_City'

export function validTz(tz) {
  if (typeof tz !== 'string' || !tz) return DEFAULT_TZ
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return DEFAULT_TZ }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Fecha, minutos desde medianoche y día de la semana (0 = domingo) en la zona horaria dada. */
export function localClock(tz, ts = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(new Date(ts)).map((p) => [p.type, p.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  }
}

/** Hora local corta, p. ej. "8:15 a.m." */
export const hm = (ts, tz) => new Date(ts).toLocaleTimeString('es-MX', { timeZone: tz, hour: 'numeric', minute: '2-digit' })

export function ago(ts, now = Date.now()) {
  const min = Math.round((now - ts) / 60_000)
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`
}

export const parseTime = (t) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''))
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return Number(m[1]) * 60 + Number(m[2])
}

export const activeJourney = (userId) =>
  db.prepare("SELECT * FROM journeys WHERE user_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(userId) ?? null

/**
 * Vista de un viaje activo: distancia que falta y hora estimada de llegada.
 * La estimación usa la velocidad promedio de los últimos 10 min (si se está moviendo);
 * si no, se queda con la hora que la persona indicó.
 */
export function journeyView(j, now = Date.now()) {
  if (!j) return null
  const pts = db.prepare('SELECT lat, lon, ts FROM locations WHERE user_id = ? AND ts >= ? ORDER BY ts')
    .all(j.user_id, Math.max(j.start_ts, now - 10 * 60_000) - 60_000)
  const last = db.prepare('SELECT lat, lon, ts FROM locations WHERE user_id = ? ORDER BY ts DESC LIMIT 1').get(j.user_id)
  let remainingM = null
  let liveEta = null
  if (last) {
    remainingM = Math.round(distanceMeters(last.lat, last.lon, j.dest_lat, j.dest_lon))
    if (pts.length >= 2 && now - last.ts < 10 * 60_000) {
      let d = 0
      for (let i = 1; i < pts.length; i++) d += distanceMeters(pts[i - 1].lat, pts[i - 1].lon, pts[i].lat, pts[i].lon)
      const secs = (pts[pts.length - 1].ts - pts[0].ts) / 1000
      const speed = secs > 60 ? d / secs : 0
      // Las calles no son rectas: 1.3 × distancia en línea recta.
      if (speed > 1.5) liveEta = Math.round(last.ts + (remainingM * 1.3) / speed * 1000)
    }
  }
  return {
    id: j.id, placeId: j.place_id, destName: j.dest_name, destLat: j.dest_lat, destLon: j.dest_lon,
    startTs: j.start_ts, eta: j.eta, liveEta, remainingM, overdue: now > j.eta,
  }
}
