import crypto from 'node:crypto'
import { db, getSetting, setSetting } from './db.js'
import { sha256 } from './security.js'

// Las sesiones se guardan como hash: si alguien copiara la base de datos, no podría usarlas.
const SESSION_IDLE_MS = 90 * 86400_000 // caduca tras 90 días sin usarse
if (getSetting('sessions_hashed') !== '1') {
  for (const { token } of db.prepare('SELECT token FROM sessions').all()) {
    db.prepare('UPDATE sessions SET token = ?, last_used = ? WHERE token = ?').run(sha256(token), Date.now(), token)
  }
  setSetting('sessions_hashed', '1')
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(password, salt, 64).toString('hex')
  return `${salt}:${hash}`
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':')
  const candidate = crypto.scryptSync(password, salt, 64)
  const expected = Buffer.from(hash, 'hex')
  return expected.length === candidate.length && crypto.timingSafeEqual(expected, candidate)
}

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO sessions (token, user_id, created_at, last_used) VALUES (?, ?, ?, ?)').run(sha256(token), userId, Date.now(), Date.now())
  return token
}

export function userFromToken(token) {
  if (!token) return null
  const h = sha256(token)
  const row = db.prepare('SELECT u.*, s.last_used AS session_last_used FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').get(h)
  if (!row) return null
  const t = Date.now()
  if (t - row.session_last_used > SESSION_IDLE_MS) { db.prepare('DELETE FROM sessions WHERE token = ?').run(h); return null }
  if (t - row.session_last_used > 3600_000) db.prepare('UPDATE sessions SET last_used = ? WHERE token = ?').run(t, h)
  delete row.session_last_used
  return row
}

export function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(sha256(token))
}

/** Cierra las sesiones de un usuario; si se indica, conserva la sesión actual. */
export function deleteOtherSessions(userId, keepToken = null) {
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, keepToken ? sha256(keepToken) : '')
}

/** Limpia sesiones viejas (se llama una vez al día). */
export const pruneSessions = () => db.prepare('DELETE FROM sessions WHERE last_used < ?').run(Date.now() - SESSION_IDLE_MS)

/** Middleware Express: exige "Authorization: Bearer <token>". */
export function requireAuth(req, res, next) {
  const header = req.get('authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : null
  const user = userFromToken(token)
  if (!user) return res.status(401).json({ error: 'No autorizado' })
  req.user = user
  req.token = token
  next()
}

/**
 * Para OwnTracks (modo HTTP): Basic auth con el usuario de Homie y, como contraseña,
 * la "clave de OwnTracks" (Ajustes) o —si no tiene verificación en dos pasos— la contraseña de Homie.
 */
export function userFromBasicAuth(req) {
  const header = req.get('authorization') || ''
  if (!header.startsWith('Basic ')) return null
  const [username, ...rest] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':')
  const password = rest.join(':')
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (!user) return null
  if (user.device_key_hash && crypto.timingSafeEqual(Buffer.from(sha256(password)), Buffer.from(user.device_key_hash))) return user
  if (!user.totp_enabled && verifyPassword(password, user.pass_hash)) return user
  return null
}

export function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (const b of crypto.randomBytes(6)) code += alphabet[b % alphabet.length]
  return code
}
