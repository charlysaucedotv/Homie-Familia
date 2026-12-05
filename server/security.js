// Seguridad: límite de intentos, cabeceras HTTP y verificación en dos pasos (TOTP, RFC 6238).
import crypto from 'node:crypto'

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex')

// ---------- límite de intentos (en memoria; suficiente para un solo servidor) ----------
const buckets = new Map()
setInterval(() => {
  const t = Date.now()
  for (const [k, b] of buckets) if (b.reset < t) buckets.delete(k)
}, 10 * 60_000).unref()

/** Devuelve true si la clave todavía tiene intentos disponibles en la ventana. */
export function hit(key, max, windowMs) {
  const t = Date.now()
  let b = buckets.get(key)
  if (!b || b.reset < t) { b = { n: 0, reset: t + windowMs }; buckets.set(key, b) }
  b.n++
  return b.n <= max
}
export const clearHits = (key) => buckets.delete(key)

/** Middleware: limita por IP. */
export const limitByIp = (name, max, windowMs) => (req, res, next) => {
  if (hit(`${name}:${req.ip}`, max, windowMs)) return next()
  res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' })
}

// ---------- cabeceras ----------
export function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    // Manda sólo el dominio (nunca la ruta) a otros sitios: así los enlaces /s/<token> no se filtran a los mapas.
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
      "connect-src 'self'",
      "font-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; '),
  })
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000')
  next()
}

// ---------- TOTP ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf) {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5 }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

function base32Decode(str) {
  let bits = 0, value = 0
  const out = []
  for (const c of str.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(c)
    if (i < 0) continue
    value = (value << 5) | i; bits += 5
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 }
  }
  return Buffer.from(out)
}

export function totpCode(secret, counter) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(counter))
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const o = h[h.length - 1] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Acepta el código de este periodo de 30 s y el anterior/siguiente (relojes desfasados). */
export function verifyTotp(secret, code, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return false
  const step = Math.floor(now / 30_000)
  return [-1, 0, 1].some((d) => crypto.timingSafeEqual(Buffer.from(totpCode(secret, step + d)), Buffer.from(c)))
}

export const newTotpSecret = () => base32Encode(crypto.randomBytes(20))

export const otpauthUrl = (secret, username) =>
  `otpauth://totp/${encodeURIComponent(`Homie Familia:${username}`)}?secret=${secret}&issuer=${encodeURIComponent('Homie Familia')}&algorithm=SHA1&digits=6&period=30`

/** 8 códigos de respaldo de un solo uso, p. ej. "k7m2-x9qp". */
export function newBackupCodes() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 8 }, () => {
    const b = crypto.randomBytes(8)
    const s = [...b].map((x) => alphabet[x % alphabet.length]).join('')
    return `${s.slice(0, 4)}-${s.slice(4)}`
  })
}
export const normalizeBackup = (c) => String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '')
