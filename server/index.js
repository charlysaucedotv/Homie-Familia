// Servidor de Homie Familia: API REST + tiempo real (Socket.IO) + archivos del cliente.
import express from 'express'
import http from 'node:http'
import path from 'node:path'
import fs from 'node:fs'
import { randomBytes } from 'node:crypto'
import { Server } from 'socket.io'
import { db, DATA_DIR } from './db.js'
import { buildTimeline, currentStatus, distanceMeters } from './timeline.js'
import { validTz, localClock, hm, ago, parseTime, activeJourney, journeyView } from './safety.js'
import { vapidPublicKey, saveSubscription, removeSubscription, pushToUsers } from './push.js'
import {
  hashPassword, verifyPassword, createSession, deleteSession, deleteOtherSessions, pruneSessions,
  requireAuth, userFromToken, userFromBasicAuth, inviteCode,
} from './auth.js'
import {
  sha256, hit, clearHits, limitByIp, securityHeaders,
  verifyTotp, newTotpSecret, otpauthUrl, newBackupCodes, normalizeBackup,
} from './security.js'
import { mailEnabled, sendMail } from './mail.js'

const PORT = Number(process.env.PORT || 3001)
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 30)
const COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#ae3ec9', '#f59f00', '#0ca678', '#e64980', '#5f3dc4']

const app = express()
app.set('trust proxy', 1) // detrás del proxy de Railway/Caddy: IP real del cliente para el límite de intentos
app.disable('x-powered-by')
app.use(securityHeaders)
app.use(express.json({ limit: '100kb' }))
const server = http.createServer(app)
const io = new Server(server)

// ---------- utilidades ----------
const now = () => Date.now()
const room = (familyId) => `family:${familyId}`

const publicUser = (u) => ({ id: u.id, name: u.name, username: u.username, color: u.color, familyId: u.family_id, sharing: !!u.sharing })
// Lo que sólo ve la propia persona (nunca se manda a la familia).
const meView = (u) => ({
  ...publicUser(u), email: u.email ?? null, twoFactor: !!u.totp_enabled, hasDeviceKey: !!u.device_key_hash,
  backupCodesLeft: JSON.parse(u.backup_codes || '[]').length, mailEnabled: mailEnabled(),
  termsAccepted: !!u.terms_accepted_at,
})
const userRoom = (userId) => `user:${userId}`
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function lastLocation(userId) {
  return db.prepare('SELECT lat, lon, acc, speed, battery, source, ts FROM locations WHERE user_id = ? ORDER BY ts DESC LIMIT 1').get(userId) ?? null
}

function memberView(u) {
  const places = db.prepare('SELECT place_id FROM presence WHERE user_id = ?').all(u.id).map((r) => r.place_id)
  const status = u.sharing && u.family_id ? currentStatus(u.id, u.family_id) : null
  const journey = u.sharing ? journeyView(activeJourney(u.id)) : null
  return { ...publicUser(u), location: u.sharing ? lastLocation(u.id) : null, inPlaces: places, status, journey }
}

function familyState(familyId) {
  const family = db.prepare('SELECT id, name, invite_code AS inviteCode, speed_limit AS speedLimit, stop_alert_minutes AS stopAlertMinutes, owner_id AS ownerId FROM families WHERE id = ?').get(familyId)
  const members = db.prepare('SELECT * FROM users WHERE family_id = ? ORDER BY name').all(familyId).map(memberView)
  const places = db.prepare('SELECT id, name, lat, lon, radius FROM places WHERE family_id = ? ORDER BY name').all(familyId)
  const events = db.prepare('SELECT id, user_id AS userId, type, place_id AS placeId, message, ts FROM events WHERE family_id = ? ORDER BY ts DESC LIMIT 50').all(familyId)
  return { family, members, places, events, schedules: familySchedules(familyId) }
}

function familySchedules(familyId) {
  return db.prepare('SELECT id, user_id AS userId, place_id AS placeId, time, days, created_by AS createdBy FROM schedules WHERE family_id = ? ORDER BY time')
    .all(familyId).map((s) => ({ ...s, days: s.days.split(',').filter(Boolean).map(Number) }))
}

// Avisos que se quedan en pantalla hasta que alguien los toca.
const URGENT = new Set(['sos', 'help', 'late', 'overdue'])

function addEvent(familyId, userId, type, message, placeId = null) {
  const ts = now()
  const { lastInsertRowid } = db.prepare('INSERT INTO events (family_id, user_id, type, place_id, message, ts) VALUES (?, ?, ?, ?, ?, ?)')
    .run(familyId, userId, type, placeId, message, ts)
  const event = { id: Number(lastInsertRowid), userId, type, placeId, message, ts }
  io.to(room(familyId)).emit('event', event)
  // Notificación push a los demás miembros (al autor no le avisamos de lo que él mismo hizo).
  const recipients = db.prepare('SELECT id FROM users WHERE family_id = ? AND id IS NOT ?').all(familyId, userId).map((r) => r.id)
  const urgent = URGENT.has(type)
  pushToUsers(recipients, {
    title: type === 'sos' ? '🚨 SOS — Homie Familia' : type === 'help' ? '⚠️ Homie Familia' : urgent ? '⏰ Homie Familia' : 'Homie Familia',
    body: message,
    tag: urgent ? `sos-${ts}` : `${type}-${userId ?? 0}`,
    urgent,
    url: userId ? `/?member=${userId}` : '/',
  }, { urgent }).catch(() => {})
  return event
}

const broadcastMember = (userId) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId)
  if (u?.family_id) io.to(room(u.family_id)).emit('member', memberView(u))
}

// Geocercas: entrada si d <= radio, salida si d > radio + margen (evita rebotes por imprecisión del GPS).
function checkGeofences(user, lat, lon, acc, silentPlaceId = null) {
  if (!user.family_id || (acc != null && acc > 250)) return
  const places = db.prepare('SELECT * FROM places WHERE family_id = ?').all(user.family_id)
  const inside = new Set(db.prepare('SELECT place_id FROM presence WHERE user_id = ?').all(user.id).map((r) => r.place_id))
  for (const p of places) {
    const d = distanceMeters(lat, lon, p.lat, p.lon)
    if (!inside.has(p.id) && d <= p.radius) {
      db.prepare('INSERT OR IGNORE INTO presence (user_id, place_id, since) VALUES (?, ?, ?)').run(user.id, p.id, now())
      // Si acaba de terminar un viaje vigilado a este lugar ya se avisó con "llegó bien".
      if (p.id !== silentPlaceId) addEvent(user.family_id, user.id, 'arrive', `${user.name} llegó a ${p.name}`, p.id)
    } else if (inside.has(p.id) && d > p.radius + 30) {
      db.prepare('DELETE FROM presence WHERE user_id = ? AND place_id = ?').run(user.id, p.id)
      addEvent(user.family_id, user.id, 'leave', `${user.name} salió de ${p.name}`, p.id)
    }
  }
}

function saveLocation(staleUser, body, source) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(staleUser.id)
  const lat = Number(body.lat), lon = Number(body.lon)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw Object.assign(new Error('Coordenadas inválidas'), { status: 400 })
  }
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
  const ts = Math.min(num(body.ts) ?? now(), now())
  db.prepare('INSERT INTO locations (user_id, lat, lon, acc, speed, battery, source, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, lat, lon, num(body.acc), num(body.speed), num(body.battery), source, ts)
  if (user.sharing) {
    const arrivedAt = checkJourneyArrival(user, lat, lon, num(body.acc))
    checkGeofences(user, lat, lon, num(body.acc), arrivedAt)
    checkBattery(user, num(body.battery))
    checkSpeed(user, num(body.speed), num(body.acc))
    broadcastMember(user.id)
  }
}

// Viaje vigilado: si llegó al destino lo cierra y avisa. Devuelve el lugar al que llegó (o null).
function checkJourneyArrival(user, lat, lon, acc) {
  if (!user.family_id || (acc != null && acc > 250)) return null
  const j = activeJourney(user.id)
  if (!j || distanceMeters(lat, lon, j.dest_lat, j.dest_lon) > j.dest_radius) return null
  db.prepare("UPDATE journeys SET status = 'arrived', ended_at = ? WHERE id = ?").run(now(), j.id)
  addEvent(user.family_id, user.id, 'journey-done', `✅ ${user.name} llegó bien a ${j.dest_name}`, j.place_id)
  return j.place_id ?? -1
}

// Batería baja: avisa una vez al bajar de 15 % y se rearma al pasar de 30 %.
function checkBattery(user, battery) {
  if (!user.family_id || battery == null) return
  if (battery <= 15 && !user.low_battery_alerted) {
    db.prepare('UPDATE users SET low_battery_alerted = 1 WHERE id = ?').run(user.id)
    addEvent(user.family_id, user.id, 'battery', `🔋 A ${user.name} le queda poca batería (${battery}%)`)
  } else if (battery >= 30 && user.low_battery_alerted) {
    db.prepare('UPDATE users SET low_battery_alerted = 0 WHERE id = ?').run(user.id)
  }
}

// Exceso de velocidad: como máximo un aviso cada 15 min por persona; ignora lecturas imprecisas.
function checkSpeed(user, speedMs, acc) {
  if (!user.family_id || speedMs == null || (acc != null && acc > 50)) return
  const limit = db.prepare('SELECT speed_limit FROM families WHERE id = ?').get(user.family_id)?.speed_limit ?? 0
  const kmh = Math.round(speedMs * 3.6)
  if (!limit || kmh <= limit || kmh > 300) return
  if (now() - (user.last_speed_alert || 0) < 15 * 60_000) return
  db.prepare('UPDATE users SET last_speed_alert = ? WHERE id = ?').run(now(), user.id)
  addEvent(user.family_id, user.id, 'speed', `🚗 ${user.name} va a ${kmh} km/h (límite ${limit})`)
}

const handle = (fn) => async (req, res) => {
  try {
    const result = await fn(req, res)
    if (result !== undefined && !res.headersSent) res.json(result)
  } catch (err) {
    if (!res.headersSent) res.status(err.status || 500).json({ error: err.status ? err.message : 'Error interno', ...(err.extra || {}) })
    if (!err.status) console.error(err)
  }
}
const fail = (status, message) => { throw Object.assign(new Error(message), { status }) }
const needFamily = (user) => user.family_id || fail(400, 'Primero crea o únete a una familia')

// ---------- autenticación ----------
const checkPassword = (password) => {
  if (typeof password !== 'string' || password.length < 8) fail(400, 'La contraseña debe tener al menos 8 caracteres')
  if (password.length > 200) fail(400, 'Contraseña demasiado larga')
}
const cleanEmail = (email) => {
  const e = String(email ?? '').trim().toLowerCase()
  if (!e) return null
  if (e.length > 120 || !EMAIL_RE.test(e)) fail(400, 'Correo inválido')
  return e
}

app.post('/api/register', limitByIp('register', 10, 3600_000), handle((req) => {
  const { name, username, password, email, acceptTerms } = req.body || {}
  if (!name?.trim() || !username?.trim() || !password) fail(400, 'Faltan datos')
  if (acceptTerms !== true) fail(400, 'Debes aceptar los Términos y el Aviso de Privacidad')
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) fail(400, 'Usuario: 3-32 letras, números, . _ -')
  checkPassword(password)
  const mail = cleanEmail(email)
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'Ese usuario ya existe')
  if (mail && db.prepare('SELECT 1 FROM users WHERE email = ?').get(mail)) fail(409, 'Ese correo ya está registrado')
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c
  const { lastInsertRowid } = db.prepare('INSERT INTO users (name, username, pass_hash, color, email, terms_accepted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(name.trim().slice(0, 40), username, hashPassword(password), COLORS[count % COLORS.length], mail, now(), now())
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid)
  return { token: createSession(user.id), user: meView(user) }
}))

/** Código de dos pasos: TOTP de la app autenticadora o un código de respaldo (se gasta al usarlo). */
function checkSecondFactor(user, code) {
  if (verifyTotp(user.totp_secret, code)) return true
  const n = normalizeBackup(code)
  if (n.length !== 8) return false
  const codes = JSON.parse(user.backup_codes || '[]')
  const i = codes.indexOf(sha256(n))
  if (i < 0) return false
  codes.splice(i, 1)
  db.prepare('UPDATE users SET backup_codes = ? WHERE id = ?').run(JSON.stringify(codes), user.id)
  return true
}

app.post('/api/login', limitByIp('login', 30, 15 * 60_000), handle((req) => {
  const { username, password, code } = req.body || {}
  const key = `login-user:${String(username || '').toLowerCase()}`
  if (!hit(key, 10, 15 * 60_000)) fail(429, 'Demasiados intentos con este usuario. Espera 15 minutos.')
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username || '')
  if (!user || !verifyPassword(String(password || ''), user.pass_hash)) fail(401, 'Usuario o contraseña incorrectos')
  if (user.totp_enabled) {
    if (!code) throw Object.assign(new Error('Escribe el código de tu app de verificación'), { status: 401, extra: { need2fa: true } })
    if (!checkSecondFactor(user, code)) throw Object.assign(new Error('Código incorrecto'), { status: 401, extra: { need2fa: true } })
  }
  clearHits(key)
  return { token: createSession(user.id), user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }
}))

app.post('/api/logout', requireAuth, handle((req) => { deleteSession(req.token); return { ok: true } }))
app.get('/api/me', requireAuth, handle((req) => ({ user: meView(req.user) })))

app.patch('/api/me', requireAuth, handle((req) => {
  const { sharing, name, email } = req.body || {}
  if (typeof sharing === 'boolean') db.prepare('UPDATE users SET sharing = ? WHERE id = ?').run(sharing ? 1 : 0, req.user.id)
  if (typeof name === 'string' && name.trim()) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name.trim().slice(0, 40), req.user.id)
  if (email !== undefined) {
    const mail = cleanEmail(email)
    if (mail && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(mail, req.user.id)) fail(409, 'Ese correo ya está registrado')
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(mail, req.user.id)
  }
  broadcastMember(req.user.id)
  return { user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) }
}))

// Pide la contraseña actual: así nadie con el teléfono desbloqueado puede quedarse con la cuenta.
const needCurrentPassword = (user, password) => {
  if (!hit(`pw:${user.id}`, 10, 15 * 60_000)) fail(429, 'Demasiados intentos. Espera 15 minutos.')
  if (!verifyPassword(String(password || ''), user.pass_hash)) fail(403, 'La contraseña actual no es correcta')
}

app.post('/api/me/password', requireAuth, handle((req) => {
  needCurrentPassword(req.user, req.body?.current)
  checkPassword(req.body?.password)
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(req.body.password), req.user.id)
  deleteOtherSessions(req.user.id, req.token) // la sesión actual sigue activa
  return { ok: true }
}))

// Cuentas creadas antes de los términos: los aceptan al abrir la app.
app.post('/api/me/accept-terms', requireAuth, handle((req) => {
  db.prepare('UPDATE users SET terms_accepted_at = ? WHERE id = ?').run(now(), req.user.id)
  return { user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) }
}))

app.post('/api/me/logout-all', requireAuth, handle((req) => {
  deleteOtherSessions(req.user.id, req.token)
  io.in(userRoom(req.user.id)).disconnectSockets(true) // el teléfono actual se reconecta solo
  return { ok: true }
}))

// Verificación en dos pasos
app.post('/api/me/2fa/setup', requireAuth, handle((req) => {
  if (req.user.totp_enabled) fail(400, 'Ya está activada')
  const secret = newTotpSecret()
  db.prepare('UPDATE users SET totp_secret = ? WHERE id = ?').run(secret, req.user.id)
  return { secret, otpauth: otpauthUrl(secret, req.user.username) }
}))

app.post('/api/me/2fa/enable', requireAuth, handle((req) => {
  if (req.user.totp_enabled) fail(400, 'Ya está activada')
  if (!req.user.totp_secret || !verifyTotp(req.user.totp_secret, req.body?.code)) fail(400, 'Código incorrecto. Revisa que la hora del teléfono sea automática.')
  const codes = newBackupCodes()
  db.prepare('UPDATE users SET totp_enabled = 1, backup_codes = ? WHERE id = ?').run(JSON.stringify(codes.map((c) => sha256(normalizeBackup(c)))), req.user.id)
  deleteOtherSessions(req.user.id, req.token)
  return { backupCodes: codes, user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) }
}))

app.post('/api/me/2fa/disable', requireAuth, handle((req) => {
  needCurrentPassword(req.user, req.body?.password)
  db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = NULL, backup_codes = '[]' WHERE id = ?").run(req.user.id)
  return { user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) }
}))

// Clave para OwnTracks (necesaria si usas verificación en dos pasos). Se muestra una sola vez.
app.post('/api/me/device-key', requireAuth, handle((req) => {
  const key = randomBytes(12).toString('base64url')
  db.prepare('UPDATE users SET device_key_hash = ? WHERE id = ?').run(sha256(key), req.user.id)
  return { key, user: meView(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) }
}))

// Descargar mis datos (derecho de acceso).
app.get('/api/me/export', requireAuth, limitByIp('export', 10, 3600_000), handle((req, res) => {
  const id = req.user.id
  res.set('Content-Disposition', `attachment; filename="homie-mis-datos-${new Date().toISOString().slice(0, 10)}.json"`)
  return {
    exportedAt: new Date().toISOString(),
    account: { name: req.user.name, username: req.user.username, email: req.user.email, createdAt: req.user.created_at, termsAcceptedAt: req.user.terms_accepted_at, sharing: !!req.user.sharing, twoFactor: !!req.user.totp_enabled },
    family: req.user.family_id ? db.prepare('SELECT name, created_at AS createdAt FROM families WHERE id = ?').get(req.user.family_id) : null,
    locations: db.prepare('SELECT lat, lon, acc, speed, battery, source, ts FROM locations WHERE user_id = ? ORDER BY ts').all(id),
    events: db.prepare('SELECT type, message, ts FROM events WHERE user_id = ? ORDER BY ts').all(id),
    placesCreated: db.prepare('SELECT name, lat, lon, radius, created_at AS createdAt FROM places WHERE created_by = ?').all(id),
    journeys: db.prepare('SELECT dest_name AS destination, start_ts AS start, eta, status, ended_at AS endedAt FROM journeys WHERE user_id = ?').all(id),
    schedulesAboutMe: db.prepare('SELECT time, days FROM schedules WHERE user_id = ?').all(id),
    shareLinks: db.prepare('SELECT created_at AS createdAt, expires_at AS expiresAt FROM share_links WHERE user_id = ?').all(id),
  }
}))

// Borrar mi cuenta y todos mis datos (ubicaciones, alertas, viajes, enlaces…).
app.post('/api/me/delete', requireAuth, handle((req) => {
  needCurrentPassword(req.user, req.body?.password)
  if (req.user.family_id) removeFromFamily(req.user, req.user.family_id, `${req.user.name} borró su cuenta`)
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id) // borra en cascada sesiones, ubicaciones, etc.
  io.in(userRoom(req.user.id)).disconnectSockets(true)
  return { ok: true }
}))

// ---------- recuperar contraseña por correo ----------
app.post('/api/password/forgot', limitByIp('forgot', 5, 3600_000), handle(async (req) => {
  if (!mailEnabled()) fail(503, 'La recuperación por correo no está configurada en este servidor')
  const q = String(req.body?.login || '').trim().toLowerCase()
  const user = q && db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(q, q)
  // Siempre la misma respuesta: no revelamos si la cuenta o el correo existen.
  if (user?.email && hit(`forgot-user:${user.id}`, 3, 3600_000)) {
    const token = randomBytes(24).toString('base64url')
    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(user.id)
    db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), user.id, now() + 30 * 60_000)
    const link = `${process.env.APP_URL.replace(/\/$/, '')}/restablecer?token=${token}`
    await sendMail(user.email, 'Restablecer tu contraseña de Homie Familia',
      `Hola ${user.name}:\n\nPara crear una contraseña nueva abre este enlace (vale 30 minutos):\n${link}\n\nTu usuario es: ${user.username}\n\nSi tú no lo pediste, ignora este correo; tu contraseña no cambia.\n\n— Homie Familia`)
      .catch((e) => console.error('sendMail', e.message))
  }
  return { ok: true }
}))

app.post('/api/password/reset', limitByIp('reset', 10, 3600_000), handle((req) => {
  const row = db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(sha256(String(req.body?.token || '')))
  if (!row || row.expires_at < now()) fail(400, 'El enlace ya no es válido. Pide uno nuevo.')
  checkPassword(req.body?.password)
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(req.body.password), row.user_id)
  db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.user_id)
  deleteOtherSessions(row.user_id) // cierra todas las sesiones
  io.in(userRoom(row.user_id)).disconnectSockets(true)
  const u = db.prepare('SELECT username, totp_enabled FROM users WHERE id = ?').get(row.user_id)
  return { ok: true, username: u.username, need2fa: !!u.totp_enabled }
}))

// ---------- familia ----------
/** Saca a alguien de su familia: limpia su presencia, avisos y viajes; pasa la administración o borra la familia vacía. */
function removeFromFamily(user, familyId, message) {
  db.prepare('UPDATE users SET family_id = NULL WHERE id = ?').run(user.id)
  db.prepare('DELETE FROM presence WHERE user_id = ?').run(user.id)
  db.prepare('DELETE FROM schedules WHERE user_id = ? AND family_id = ?').run(user.id, familyId)
  db.prepare("UPDATE journeys SET status = 'cancelled', ended_at = ? WHERE user_id = ? AND status = 'active'").run(now(), user.id)
  // Deja de recibir al instante la información de esa familia.
  io.in(userRoom(user.id)).socketsLeave(room(familyId))
  io.to(userRoom(user.id)).emit('removed')
  const left = db.prepare('SELECT id FROM users WHERE family_id = ? ORDER BY created_at, id').all(familyId)
  if (!left.length) { db.prepare('DELETE FROM families WHERE id = ?').run(familyId); return }
  const fam = db.prepare('SELECT owner_id FROM families WHERE id = ?').get(familyId)
  if (fam.owner_id === user.id || !left.some((u) => u.id === fam.owner_id)) db.prepare('UPDATE families SET owner_id = ? WHERE id = ?').run(left[0].id, familyId)
  addEvent(familyId, null, 'leave-family', message)
  io.to(room(familyId)).emit('member-removed', { id: user.id })
  io.to(room(familyId)).emit('family', familyState(familyId).family)
}

app.post('/api/family', requireAuth, handle((req) => {
  if (req.user.family_id) fail(400, 'Primero sal de tu familia actual')
  const name = (req.body?.name || '').trim() || 'Mi familia'
  const { lastInsertRowid } = db.prepare('INSERT INTO families (name, invite_code, owner_id, created_at) VALUES (?, ?, ?, ?)').run(name.slice(0, 60), inviteCode(), req.user.id, now())
  db.prepare('UPDATE users SET family_id = ? WHERE id = ?').run(lastInsertRowid, req.user.id)
  db.prepare('DELETE FROM presence WHERE user_id = ?').run(req.user.id)
  return familyState(Number(lastInsertRowid))
}))

// Antes de unirse se muestra quiénes verán tu ubicación (consentimiento informado).
app.get('/api/family/preview', requireAuth, limitByIp('preview', 20, 15 * 60_000), handle((req) => {
  const family = db.prepare('SELECT * FROM families WHERE invite_code = ?').get(String(req.query.code || '').trim().toUpperCase())
  if (!family) fail(404, 'Código de invitación no válido')
  return { name: family.name, members: db.prepare('SELECT name FROM users WHERE family_id = ? ORDER BY name').all(family.id).map((u) => u.name) }
}))

app.post('/api/family/join', requireAuth, limitByIp('join', 20, 15 * 60_000), handle((req) => {
  if (req.user.family_id) fail(400, 'Primero sal de tu familia actual')
  const code = String(req.body?.code || '').trim().toUpperCase()
  const family = db.prepare('SELECT * FROM families WHERE invite_code = ?').get(code)
  if (!family) fail(404, 'Código de invitación no válido')
  db.prepare('UPDATE users SET family_id = ? WHERE id = ?').run(family.id, req.user.id)
  db.prepare('DELETE FROM presence WHERE user_id = ?').run(req.user.id)
  if (!family.owner_id) db.prepare('UPDATE families SET owner_id = ? WHERE id = ?').run(req.user.id, family.id)
  addEvent(family.id, req.user.id, 'join', `👋 ${req.user.name} se unió a la familia y ahora todos ven su ubicación (y ${req.user.name} la de ustedes)`)
  broadcastMember(req.user.id)
  return familyState(family.id)
}))

app.post('/api/family/leave', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  removeFromFamily(req.user, familyId, `${req.user.name} salió de la familia`)
  return { ok: true }
}))

// Sólo quien administra la familia puede sacar a alguien (p. ej. un ex o un teléfono perdido).
app.post('/api/family/members/:id/remove', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const fam = db.prepare('SELECT owner_id FROM families WHERE id = ?').get(familyId)
  if (fam.owner_id !== req.user.id) fail(403, 'Sólo quien administra la familia puede sacar a alguien')
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND family_id = ?').get(Number(req.params.id), familyId)
  if (!target || target.id === req.user.id) fail(400, 'Miembro no válido')
  removeFromFamily(target, familyId, `${req.user.name} sacó a ${target.name} de la familia`)
  return familyState(familyId)
}))

app.post('/api/family/owner', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const fam = db.prepare('SELECT owner_id FROM families WHERE id = ?').get(familyId)
  if (fam.owner_id !== req.user.id) fail(403, 'Sólo quien administra la familia puede pasar la administración')
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND family_id = ?').get(Number(req.body?.userId), familyId)
  if (!target) fail(400, 'Miembro no válido')
  db.prepare('UPDATE families SET owner_id = ? WHERE id = ?').run(target.id, familyId)
  const state = familyState(familyId)
  io.to(room(familyId)).emit('family', state.family)
  return state
}))

app.post('/api/family/invite/regenerate', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  if (db.prepare('SELECT owner_id FROM families WHERE id = ?').get(familyId).owner_id !== req.user.id) fail(403, 'Sólo quien administra la familia puede cambiar el código')
  db.prepare('UPDATE families SET invite_code = ? WHERE id = ?').run(inviteCode(), familyId)
  return familyState(familyId)
}))

app.get('/api/family/state', requireAuth, handle((req) => familyState(needFamily(req.user))))

// ---------- ubicaciones ----------
app.post('/api/location', requireAuth, handle((req) => { saveLocation(req.user, req.body || {}, 'web'); return { ok: true } }))

app.get('/api/history/:userId', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND family_id = ?').get(Number(req.params.userId), familyId)
  if (!target) fail(404, 'Miembro no encontrado')
  if (!target.sharing && target.id !== req.user.id) return { points: [] }
  const hours = Math.min(Math.max(Number(req.query.hours) || 24, 1), 24 * 7)
  const points = db.prepare('SELECT lat, lon, ts FROM locations WHERE user_id = ? AND ts >= ? ORDER BY ts')
    .all(target.id, now() - hours * 3600_000)
  return { points }
}))

// OwnTracks (modo HTTP): permite rastreo en segundo plano con la app nativa gratuita de iOS/Android.
// URL: https://tu-servidor/api/owntracks  —  Usuario/contraseña: los mismos de Homie.
app.post('/api/owntracks', handle((req, res) => {
  const user = userFromBasicAuth(req)
  if (!user) { res.set('WWW-Authenticate', 'Basic realm="Homie"'); return res.status(401).json([]) }
  const m = req.body || {}
  if (m._type === 'location') {
    saveLocation(user, { lat: m.lat, lon: m.lon, acc: m.acc, battery: m.batt, speed: m.vel != null ? m.vel / 3.6 : null, ts: m.tst ? m.tst * 1000 : undefined }, 'owntracks')
  }
  // OwnTracks espera un arreglo JSON; devolvemos a los demás miembros para que aparezcan en su mapa.
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)
  if (!fresh.family_id) return []
  return db.prepare('SELECT * FROM users WHERE family_id = ? AND id != ? AND sharing = 1').all(fresh.family_id, user.id)
    .map((u) => ({ u, loc: lastLocation(u.id) }))
    .filter(({ loc }) => loc)
    .flatMap(({ u, loc }) => {
      const tid = u.name.slice(0, 2).toUpperCase()
      return [
        { _type: 'location', lat: loc.lat, lon: loc.lon, tst: Math.floor(loc.ts / 1000), acc: loc.acc ?? undefined, batt: loc.battery ?? undefined, tid, topic: `owntracks/${u.username}/homie` },
        { _type: 'card', name: u.name, tid, topic: `owntracks/${u.username}/homie` },
      ]
    })
}))

// ---------- lugares ----------
app.post('/api/places', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const { name, lat, lon, radius } = req.body || {}
  if (!name?.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) fail(400, 'Datos del lugar inválidos')
  const r = Math.min(Math.max(Number(radius) || 150, 50), 5000)
  db.prepare('INSERT INTO places (family_id, name, lat, lon, radius, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(familyId, name.trim().slice(0, 40), lat, lon, r, req.user.id, now())
  const state = familyState(familyId)
  io.to(room(familyId)).emit('places', state.places)
  return state
}))

app.delete('/api/places/:id', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  db.prepare('DELETE FROM places WHERE id = ? AND family_id = ?').run(Number(req.params.id), familyId)
  const state = familyState(familyId)
  io.to(room(familyId)).emit('places', state.places)
  return state
}))

// ---------- ajustes de familia ----------
app.patch('/api/family', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const { speedLimit, name, stopAlertMinutes } = req.body || {}
  if (stopAlertMinutes !== undefined) {
    const v = Number(stopAlertMinutes)
    if (!Number.isFinite(v) || v < 0 || v > 240) fail(400, 'Tiempo de aviso inválido')
    db.prepare('UPDATE families SET stop_alert_minutes = ? WHERE id = ?').run(Math.round(v), familyId)
  }
  if (speedLimit !== undefined) {
    const v = Number(speedLimit)
    if (!Number.isFinite(v) || v < 0 || v > 250) fail(400, 'Límite de velocidad inválido')
    db.prepare('UPDATE families SET speed_limit = ? WHERE id = ?').run(Math.round(v), familyId)
  }
  if (typeof name === 'string' && name.trim()) db.prepare('UPDATE families SET name = ? WHERE id = ?').run(name.trim().slice(0, 60), familyId)
  const state = familyState(familyId)
  io.to(room(familyId)).emit('family', state.family)
  return state
}))

// ---------- notificaciones push ----------
app.get('/api/push/key', (_req, res) => res.json({ key: vapidPublicKey }))
app.post('/api/push/subscribe', requireAuth, handle((req) => { saveSubscription(req.user.id, req.body?.subscription); return { ok: true } }))
app.post('/api/push/unsubscribe', requireAuth, handle((req) => { removeSubscription(String(req.body?.endpoint || '')); return { ok: true } }))
app.post('/api/push/test', requireAuth, async (req, res) => {
  const sent = await pushToUsers([req.user.id], { title: 'Homie Familia', body: '✅ Las notificaciones funcionan en este dispositivo', tag: 'test', url: '/' })
  res.json({ sent })
})

// ---------- línea de tiempo ----------
app.get('/api/timeline/:userId', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const target = db.prepare('SELECT * FROM users WHERE id = ? AND family_id = ?').get(Number(req.params.userId), familyId)
  if (!target) fail(404, 'Miembro no encontrado')
  if (!target.sharing && target.id !== req.user.id) return { items: [], points: [], paused: true }
  const to = Number(req.query.to) || now()
  const from = Math.max(Number(req.query.from) || to - 24 * 3600_000, now() - RETENTION_DAYS * 86400_000)
  if (to - from > 2 * 86400_000) fail(400, 'Máximo 2 días por consulta')
  return buildTimeline(target.id, familyId, from, to)
}))

// ---------- "Tengo un problema" (no es emergencia) ----------
app.post('/api/help', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  if (req.body?.lat != null) saveLocation(req.user, req.body, 'web')
  const detail = String(req.body?.message || '').trim().slice(0, 140)
  addEvent(familyId, req.user.id, 'help', `⚠️ ${req.user.name} tiene un problema${detail ? `: ${detail}` : ''}. Toca para ver dónde está.`)
  return { ok: true }
}))

// ---------- "Estoy bien" ----------
app.post('/api/checkin', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  if (req.body?.lat != null) saveLocation(req.user, req.body, 'web')
  const where = db.prepare('SELECT p.name FROM presence pr JOIN places p ON p.id = pr.place_id WHERE pr.user_id = ? LIMIT 1').get(req.user.id)?.name
  addEvent(familyId, req.user.id, 'checkin', `✅ ${req.user.name} avisó que está bien${where ? ` (en ${where})` : ''}`)
  return { ok: true }
}))

// ---------- SOS ----------
app.post('/api/sos', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  if (req.body?.lat != null) saveLocation(req.user, req.body, 'web')
  addEvent(familyId, req.user.id, 'sos', `🚨 ${req.user.name} pidió ayuda (SOS)`)
  return { ok: true }
}))

// ---------- avisos con horario ----------
// "Avísame si Yoanni no está en la Escuela a las 8:00 (lunes a viernes)".
app.post('/api/schedules', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const { userId, placeId, time, days, tz } = req.body || {}
  const target = db.prepare('SELECT id FROM users WHERE id = ? AND family_id = ?').get(Number(userId), familyId)
  const place = db.prepare('SELECT id FROM places WHERE id = ? AND family_id = ?').get(Number(placeId), familyId)
  if (!target || !place) fail(400, 'Elige a la persona y el lugar')
  const mins = parseTime(time)
  if (mins == null) fail(400, 'Hora inválida')
  const dayList = [...new Set((Array.isArray(days) ? days : []).map(Number).filter((d) => d >= 0 && d <= 6))].sort()
  if (!dayList.length) fail(400, 'Elige al menos un día')
  if (db.prepare('SELECT COUNT(*) AS c FROM schedules WHERE family_id = ?').get(familyId).c >= 100) fail(400, 'Demasiados avisos')
  const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
  db.prepare('INSERT INTO schedules (family_id, user_id, place_id, time, days, tz, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(familyId, target.id, place.id, hhmm, dayList.join(','), validTz(tz), req.user.id, now())
  // Transparencia: todos (incluida la persona vigilada) saben que existe el aviso.
  const who = db.prepare('SELECT name FROM users WHERE id = ?').get(target.id).name
  const placeName = db.prepare('SELECT name FROM places WHERE id = ?').get(place.id).name
  addEvent(familyId, req.user.id, 'schedule', `🕗 ${req.user.name} creó un aviso: si ${target.id === req.user.id ? `${who} (a sí mismo)` : who} no está en ${placeName} a las ${hhmm}, la familia recibe una alerta`, place.id)
  const schedules = familySchedules(familyId)
  io.to(room(familyId)).emit('schedules', schedules)
  return { schedules }
}))

app.delete('/api/schedules/:id', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  db.prepare('DELETE FROM schedules WHERE id = ? AND family_id = ?').run(Number(req.params.id), familyId)
  const schedules = familySchedules(familyId)
  io.to(room(familyId)).emit('schedules', schedules)
  return { schedules }
}))

// ---------- viaje vigilado ----------
app.post('/api/journeys', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const { placeId, minutes, tz } = req.body || {}
  const place = db.prepare('SELECT * FROM places WHERE id = ? AND family_id = ?').get(Number(placeId), familyId)
  if (!place) fail(400, 'Elige a dónde vas')
  const mins = Number(minutes)
  if (!Number.isFinite(mins) || mins < 1 || mins > 600) fail(400, 'Tiempo inválido')
  if (req.body?.lat != null) saveLocation(req.user, req.body, 'web')
  const zone = validTz(tz)
  db.prepare("UPDATE journeys SET status = 'cancelled', ended_at = ? WHERE user_id = ? AND status = 'active'").run(now(), req.user.id)
  const eta = now() + Math.round(mins) * 60_000
  db.prepare('INSERT INTO journeys (user_id, family_id, place_id, dest_name, dest_lat, dest_lon, dest_radius, tz, start_ts, eta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.id, familyId, place.id, place.name, place.lat, place.lon, Math.max(place.radius, 100), zone, now(), eta)
  addEvent(familyId, req.user.id, 'journey', `🚌 ${req.user.name} va a ${place.name}. Llega como a las ${hm(eta, zone)}; si no llega, Homie les avisa.`, place.id)
  broadcastMember(req.user.id)
  return { ok: true }
}))

app.post('/api/journeys/current/:action', requireAuth, handle((req) => {
  const familyId = needFamily(req.user)
  const j = activeJourney(req.user.id)
  if (!j) fail(404, 'No tienes un viaje activo')
  const { action } = req.params
  if (action === 'extend') {
    const mins = Math.min(Math.max(Number(req.body?.minutes) || 15, 5), 180)
    const eta = Math.max(j.eta, now()) + mins * 60_000
    db.prepare('UPDATE journeys SET eta = ?, overdue_alerted = 0 WHERE id = ?').run(eta, j.id)
    addEvent(familyId, req.user.id, 'journey', `🕒 ${req.user.name} necesita ${mins} min más; ahora llega a ${j.dest_name} como a las ${hm(eta, j.tz)}`, j.place_id)
  } else if (action === 'arrived') {
    db.prepare("UPDATE journeys SET status = 'arrived', ended_at = ? WHERE id = ?").run(now(), j.id)
    addEvent(familyId, req.user.id, 'journey-done', `✅ ${req.user.name} llegó bien a ${j.dest_name}`, j.place_id)
  } else if (action === 'cancel') {
    db.prepare("UPDATE journeys SET status = 'cancelled', ended_at = ? WHERE id = ?").run(now(), j.id)
    addEvent(familyId, req.user.id, 'journey-done', `${req.user.name} canceló su viaje a ${j.dest_name}`, j.place_id)
  } else fail(400, 'Acción no válida')
  broadcastMember(req.user.id)
  return { ok: true }
}))

// ---------- enlace temporal para alguien que no está en Homie ----------
const shareView = (l) => ({ token: l.token, expiresAt: l.expires_at, createdAt: l.created_at })

app.get('/api/share', requireAuth, handle((req) =>
  db.prepare('SELECT * FROM share_links WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC').all(req.user.id, now()).map(shareView)))

app.post('/api/share', requireAuth, handle((req) => {
  const minutes = Number(req.body?.minutes)
  if (!Number.isFinite(minutes) || minutes < 5 || minutes > 24 * 60) fail(400, 'Duración inválida')
  if (req.body?.lat != null) saveLocation(req.user, req.body, 'web')
  const token = randomBytes(18).toString('base64url')
  db.prepare('INSERT INTO share_links (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(token, req.user.id, now() + Math.round(minutes) * 60_000, now())
  return shareView(db.prepare('SELECT * FROM share_links WHERE token = ?').get(token))
}))

app.delete('/api/share/:token', requireAuth, handle((req) => {
  db.prepare('DELETE FROM share_links WHERE token = ? AND user_id = ?').run(String(req.params.token), req.user.id)
  return { ok: true }
}))

// Público (sin cuenta): sólo nombre, color, última ubicación, batería y viaje en curso. Nada de la familia.
app.get('/api/public/share/:token', handle((req, res) => {
  res.set('Cache-Control', 'no-store')
  const link = db.prepare('SELECT * FROM share_links WHERE token = ?').get(String(req.params.token))
  if (!link || link.expires_at <= now()) fail(410, 'Este enlace ya expiró o ya no se comparte.')
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(link.user_id)
  if (!u) fail(410, 'Este enlace ya expiró o ya no se comparte.')
  const loc = u.sharing ? lastLocation(u.id) : null
  const j = u.sharing ? journeyView(activeJourney(u.id)) : null
  return {
    name: u.name, color: u.color, sharing: !!u.sharing, expiresAt: link.expires_at,
    location: loc && { lat: loc.lat, lon: loc.lon, acc: loc.acc, battery: loc.battery, ts: loc.ts },
    journey: j && { destName: j.destName, destLat: j.destLat, destLon: j.destLon, eta: j.eta, liveEta: j.liveEta, remainingM: j.remainingM },
  }
}))

app.get('/api/health', (_req, res) => res.json({ ok: true }))

// Datos del responsable para el Aviso de Privacidad (variables de entorno, no van en el código).
app.get('/api/legal', (_req, res) => res.json({
  name: process.env.LEGAL_NAME || '[Nombre del responsable]',
  address: process.env.LEGAL_ADDRESS || '[Domicilio del responsable]',
  email: process.env.LEGAL_EMAIL || '[Correo de contacto de privacidad]',
  updated: process.env.LEGAL_UPDATED || '5 de diciembre de 2026',
}))

app.use('/api', (_req, res) => res.status(404).json({ error: 'No encontrado' }))

// ---------- tiempo real ----------
io.use((socket, next) => {
  const user = userFromToken(socket.handshake.auth?.token)
  if (!user) return next(new Error('No autorizado'))
  socket.data.userId = user.id
  next()
})
io.on('connection', (socket) => {
  const join = () => {
    const u = db.prepare('SELECT family_id FROM users WHERE id = ?').get(socket.data.userId)
    for (const r of socket.rooms) if (r.startsWith('family:')) socket.leave(r)
    if (u?.family_id) socket.join(room(u.family_id))
  }
  socket.join(userRoom(socket.data.userId))
  join()
  socket.on('rejoin', join) // tras crear/unirse a una familia
})

// ---------- cliente compilado ----------
const dist = path.resolve('dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist))
  app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
}

// Vigilante de paradas: avisa si alguien venía en camino y lleva N min sin moverse fuera de un lugar conocido
// (tráfico, descompostura, sin batería o sin señal). Un solo aviso por cada parada.
function checkStops() {
  const families = db.prepare('SELECT id, stop_alert_minutes AS mins FROM families WHERE stop_alert_minutes > 0').all()
  for (const f of families) {
    for (const u of db.prepare('SELECT * FROM users WHERE family_id = ? AND sharing = 1').all(f.id)) {
      const st = currentStatus(u.id, f.id)
      if (!st || st.kind !== 'stopped') continue
      const minutes = Math.floor((now() - st.since) / 60_000)
      if (minutes < f.mins || minutes > f.mins + 60) continue // ventana: no avisar de paradas viejas
      if (st.traveledBeforeM < 1000 || u.stop_alert_for === st.since) continue
      db.prepare('UPDATE users SET stop_alert_for = ? WHERE id = ?').run(st.since, u.id)
      addEvent(f.id, u.id, 'stopped', `🚦 ${u.name} lleva ${minutes} min sin moverse fuera de un lugar conocido (tráfico, una parada o sin señal). Toca para ver dónde.`)
    }
  }
}
// Avisos con horario: a la hora indicada, si la persona no está en el lugar, avisa a la familia (una vez al día).
function checkSchedules() {
  for (const s of db.prepare('SELECT s.*, u.name, u.sharing, p.name AS place_name FROM schedules s JOIN users u ON u.id = s.user_id JOIN places p ON p.id = s.place_id').all()) {
    const clock = localClock(s.tz)
    const at = parseTime(s.time)
    if (s.last_date === clock.date || clock.minutes < at) continue
    db.prepare('UPDATE schedules SET last_date = ? WHERE id = ?').run(clock.date, s.id)
    // Sólo en los días elegidos, y no avisamos tarde (p. ej. si el servidor estuvo apagado o el aviso se creó después de la hora).
    if (!s.days.split(',').map(Number).includes(clock.weekday) || clock.minutes - at > 30) continue
    const inPlace = db.prepare('SELECT 1 FROM presence WHERE user_id = ? AND place_id = ?').get(s.user_id, s.place_id)
    if (inPlace && s.sharing) continue
    const loc = lastLocation(s.user_id)
    const extra = !s.sharing ? ' Su ubicación está en pausa.'
      : !loc ? ' Aún no tiene ubicación.'
      : now() - loc.ts > 15 * 60_000 ? ` Su última ubicación es de hace ${ago(loc.ts)}.` : ''
    addEvent(s.family_id, s.user_id, 'late', `⏰ ${s.name} no está en ${s.place_name} y ya son las ${s.time}.${extra} Toca para ver dónde está.`, s.place_id)
  }
}

// Viajes vigilados: si se pasó la hora de llegada (+5 min de tolerancia), avisa a la familia y a quien viaja.
function checkJourneys() {
  for (const j of db.prepare("SELECT j.*, u.name FROM journeys j JOIN users u ON u.id = j.user_id WHERE j.status = 'active'").all()) {
    if (now() - j.start_ts > 12 * 3600_000) { // olvidado: se cierra solo
      db.prepare("UPDATE journeys SET status = 'cancelled', ended_at = ? WHERE id = ?").run(now(), j.id)
      broadcastMember(j.user_id)
      continue
    }
    if (j.overdue_alerted || now() < j.eta + 5 * 60_000) continue
    db.prepare('UPDATE journeys SET overdue_alerted = 1 WHERE id = ?').run(j.id)
    const v = journeyView(j)
    const far = v.remainingM != null ? `; está a ${v.remainingM >= 1000 ? `${(v.remainingM / 1000).toFixed(1)} km` : `${v.remainingM} m`}` : ''
    addEvent(j.family_id, j.user_id, 'overdue', `⏰ ${j.name} no ha llegado a ${j.dest_name} (debía llegar a las ${hm(j.eta, j.tz)})${far}. Toca para ver dónde está.`, j.place_id)
    pushToUsers([j.user_id], {
      title: '⏰ ¿Llegaste bien?',
      body: `Tu familia recibió aviso de que no has llegado a ${j.dest_name}. Abre Homie para confirmar o pedir más tiempo.`,
      tag: `journey-${j.id}`, urgent: true, url: '/',
    }, { urgent: true }).catch(() => {})
    broadcastMember(j.user_id)
  }
}

setInterval(() => {
  for (const [name, fn] of [['checkStops', checkStops], ['checkSchedules', checkSchedules], ['checkJourneys', checkJourneys]]) {
    try { fn() } catch (e) { console.error(name, e) }
  }
}, 60_000).unref()

// Limpieza diaria del historial antiguo.
// Mantenimiento diario: historial viejo, sesiones caducadas, enlaces vencidos y respaldo.
const BACKUP_DAYS = Number(process.env.BACKUP_DAYS ?? 7) // 0 = sin respaldos
function backup() {
  if (!BACKUP_DAYS) return
  const dir = path.join(DATA_DIR, 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `homie-${new Date().toISOString().slice(0, 10)}.db`)
  if (!fs.existsSync(file)) db.prepare('VACUUM INTO ?').run(file) // copia consistente aunque el servidor esté en uso
  const files = fs.readdirSync(dir).filter((f) => /^homie-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort()
  for (const f of files.slice(0, Math.max(0, files.length - BACKUP_DAYS))) fs.rmSync(path.join(dir, f))
}
function daily() {
  for (const [name, fn] of [
    ['prune', () => db.prepare('DELETE FROM locations WHERE ts < ?').run(now() - RETENTION_DAYS * 86400_000)],
    ['sessions', pruneSessions],
    ['links', () => db.prepare('DELETE FROM share_links WHERE expires_at < ?').run(now() - 86400_000)],
    ['resets', () => db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now())],
    ['backup', backup],
  ]) { try { fn() } catch (e) { console.error(name, e) } }
}
daily()
setInterval(daily, 86400_000).unref()

server.listen(PORT, () => console.log(`Homie Familia escuchando en http://localhost:${PORT}`))
