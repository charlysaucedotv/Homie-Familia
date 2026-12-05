import crypto from 'node:crypto'
import { db } from './db.js'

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
  db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(token, userId, Date.now())
  return token
}

export function userFromToken(token) {
  if (!token) return null
  return db
    .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?')
    .get(token) ?? null
}

export function deleteSession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token)
}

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

/** Para OwnTracks (modo HTTP): usa Basic auth con usuario y contraseña de Homie. */
export function userFromBasicAuth(req) {
  const header = req.get('authorization') || ''
  if (!header.startsWith('Basic ')) return null
  const [username, ...rest] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':')
  const password = rest.join(':')
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username)
  if (!user || !verifyPassword(password, user.pass_hash)) return null
  return user
}

export function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (const b of crypto.randomBytes(6)) code += alphabet[b % alphabet.length]
  return code
}
