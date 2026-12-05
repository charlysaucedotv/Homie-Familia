// Línea de tiempo: convierte los puntos de ubicación en "estancias" (lugares) y "trayectos",
// y calcula el estado actual de cada persona (en un lugar, en camino o sin moverse).
import { db } from './db.js'

const STAY_RADIUS = 120 // m: puntos dentro de este radio cuentan como el mismo sitio
const MIN_STAY = 5 * 60_000 // una estancia dura al menos 5 min
const GAP_AS_STAY = 10 * 60_000 // un hueco sin datos > 10 min en un mismo sitio = seguía ahí
const STOP_RADIUS = 100 // m: para decidir desde cuándo alguien no se mueve

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const toRad = (d) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

const dist = (a, b) => distanceMeters(a.lat, a.lon, b.lat, b.lon)

function placeAt(places, lat, lon) {
  let best = null
  for (const p of places) {
    const d = distanceMeters(lat, lon, p.lat, p.lon)
    if (d <= p.radius && (!best || d < best.d)) best = { place: p, d }
  }
  return best?.place ?? null
}

function loadPoints(userId, from, to) {
  return db.prepare('SELECT lat, lon, speed, acc, ts FROM locations WHERE user_id = ? AND ts >= ? AND ts <= ? ORDER BY ts')
    .all(userId, from, to)
    .filter((p) => p.acc == null || p.acc <= 200)
}

function pathLength(points) {
  let d = 0
  for (let i = 1; i < points.length; i++) d += dist(points[i - 1], points[i])
  return d
}

/** Agrupa puntos consecutivos cercanos. */
function clusterize(points, places) {
  const clusters = []
  let cur = null
  for (const p of points) {
    if (cur) {
      const place = placeAt(places, cur.lat, cur.lon)
      const radius = Math.max(STAY_RADIUS, place ? place.radius : 0)
      if (dist(cur, p) <= radius) {
        cur.points.push(p)
        const n = cur.points.length
        cur.lat += (p.lat - cur.lat) / n
        cur.lon += (p.lon - cur.lon) / n
        continue
      }
      clusters.push(cur)
    }
    cur = { points: [p], lat: p.lat, lon: p.lon }
  }
  if (cur) clusters.push(cur)
  return clusters
}

/**
 * Construye la línea de tiempo entre `from` y `to` (ms).
 * Devuelve { items, points } donde items son estancias y trayectos en orden.
 */
export function buildTimeline(userId, familyId, from, to, now = Date.now()) {
  const places = db.prepare('SELECT id, name, lat, lon, radius FROM places WHERE family_id = ?').all(familyId)
  // Cargamos 12 h antes para saber dónde estaba al empezar el día.
  const all = loadPoints(userId, from - 12 * 3600_000, Math.min(to, now))
  const clusters = clusterize(all, places)
  const live = to >= now - 5 * 60_000 // el periodo pedido llega hasta "ahora"

  // 1) Detectar estancias.
  const stays = []
  clusters.forEach((c, i) => {
    const first = c.points[0]
    const last = c.points[c.points.length - 1]
    const next = clusters[i + 1]?.points[0]
    let end = last.ts
    if (next && next.ts - last.ts > GAP_AS_STAY) end = next.ts // no hubo datos porque no se movía
    const isLast = i === clusters.length - 1
    const ongoing = isLast && live
    if (ongoing) end = now
    const single = c.points.length === 1
    const moving = single && (first.speed ?? 0) > 3
    if (!moving && end - first.ts >= MIN_STAY) {
      const place = placeAt(places, c.lat, c.lon)
      stays.push({ type: 'stay', start: first.ts, end, ongoing, lat: c.lat, lon: c.lon, placeId: place?.id ?? null, placeName: place?.name ?? null, clusterIndex: i })
    }
  })

  // Une estancias seguidas en el mismo sitio (p. ej. un pequeño salto del GPS).
  const merged = []
  for (const s of stays) {
    const prev = merged[merged.length - 1]
    if (prev && ((prev.placeId && prev.placeId === s.placeId) || dist(prev, s) < 200)) {
      prev.end = s.end; prev.ongoing = s.ongoing; prev.clusterIndex = s.clusterIndex
    } else merged.push({ ...s })
  }

  // 2) Trayectos entre estancias.
  const items = []
  const tripBetween = (startTs, endTs, fromPt, toPt, ongoing) => {
    const mid = all.filter((p) => p.ts > startTs && p.ts < endTs)
    const path = [fromPt, ...mid, toPt].filter(Boolean)
    const distanceM = pathLength(path)
    let maxMs = Math.max(0, ...mid.map((p) => p.speed ?? 0))
    for (let k = 1; k < path.length; k++) {
      const dt = (path[k].ts - path[k - 1].ts) / 1000
      if (dt >= 30) maxMs = Math.max(maxMs, dist(path[k - 1], path[k]) / dt)
    }
    if (distanceM < 150 && !ongoing) return null
    return { type: 'trip', start: startTs, end: endTs, ongoing, distanceM: Math.round(distanceM), maxKmh: Math.round(maxMs * 3.6), points: path.map((p) => [p.lat, p.lon]) }
  }

  if (merged.length === 0) {
    if (all.length) {
      const last = all[all.length - 1]
      const t = tripBetween(all[0].ts - 1, last.ts + 1, null, null, now - last.ts < 15 * 60_000 && live)
      if (t) items.push({ ...t, start: all[0].ts, end: last.ts })
    }
  } else {
    const firstStay = merged[0]
    if (all[0] && all[0].ts < firstStay.start) {
      const t = tripBetween(all[0].ts - 1, firstStay.start, null, firstStay, false)
      if (t) items.push({ ...t, start: all[0].ts })
    }
    merged.forEach((s, k) => {
      items.push(s)
      const next = merged[k + 1]
      if (next) {
        const t = tripBetween(s.end, next.start, s, next, false)
        if (t) items.push(t)
      }
    })
    const lastStay = merged[merged.length - 1]
    if (!lastStay.ongoing) {
      const after = all.filter((p) => p.ts > lastStay.end)
      if (after.length) {
        const last = after[after.length - 1]
        const ongoing = now - last.ts < 15 * 60_000 && live
        const t = tripBetween(lastStay.end, last.ts + 1, lastStay, null, ongoing)
        if (t) items.push({ ...t, end: ongoing ? now : last.ts })
      }
    }
  }

  // 3) Recortar al periodo pedido.
  const clipped = items
    .filter((it) => it.end >= from && it.start <= to)
    .map((it) => ({ ...it, startedBefore: it.start < from, start: Math.max(it.start, from), end: Math.min(it.end, to), clusterIndex: undefined }))

  const points = all.filter((p) => p.ts >= from && p.ts <= to).map((p) => [p.lat, p.lon])
  return { items: clipped, points }
}

/**
 * Estado actual: { kind: 'place' | 'moving' | 'stopped', since, placeName?, speedKmh?, traveledBeforeM? }
 */
export function currentStatus(userId, familyId, now = Date.now()) {
  const pts = loadPoints(userId, now - 3 * 3600_000, now)
  if (!pts.length) return null
  const last = pts[pts.length - 1]
  const places = db.prepare('SELECT id, name, lat, lon, radius FROM places WHERE family_id = ?').all(familyId)

  // Desde cuándo está dentro de un radio pequeño alrededor del último punto.
  let i = pts.length - 1
  while (i > 0 && dist(pts[i - 1], last) <= STOP_RADIUS) i--
  const stopSince = pts[i].ts
  const before = pts.filter((p) => p.ts >= stopSince - 3600_000 && p.ts <= stopSince)
  const traveledBeforeM = Math.round(pathLength(before))

  const place = placeAt(places, last.lat, last.lon)
  if (place) return { kind: 'place', placeName: place.name, since: stopSince }

  const age = now - last.ts
  const prev = pts[pts.length - 2]
  const recentlyMoved = prev && dist(prev, last) > STOP_RADIUS && last.ts - prev.ts < 10 * 60_000
  if (age < 5 * 60_000 && ((last.speed ?? 0) > 2 || recentlyMoved)) {
    return { kind: 'moving', since: stopSince, speedKmh: last.speed != null ? Math.round(last.speed * 3.6) : null }
  }
  return { kind: 'stopped', since: stopSince, traveledBeforeM }
}
