// Notificaciones push (Web Push / VAPID): llegan aunque Homie esté cerrado.
// En iPhone requieren iOS 16.4+ y tener Homie agregado a la pantalla de inicio.
import * as webpush from 'web-push'
import { db, getSetting, setSetting } from './db.js'

let keys = { publicKey: getSetting('vapid_public'), privateKey: getSetting('vapid_private') }
if (!keys.publicKey || !keys.privateKey) {
  keys = webpush.generateVAPIDKeys()
  setSetting('vapid_public', keys.publicKey)
  setSetting('vapid_private', keys.privateKey)
}
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:homie-familia@users.noreply.github.com', keys.publicKey, keys.privateKey)

export const vapidPublicKey = keys.publicKey

export function saveSubscription(userId, sub) {
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys?.auth) throw Object.assign(new Error('Suscripción inválida'), { status: 400 })
  db.prepare(`INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`)
    .run(sub.endpoint, userId, sub.keys.p256dh, sub.keys.auth, Date.now())
}

export function removeSubscription(endpoint) {
  db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint)
}

/** Envía una notificación a los usuarios indicados (todas sus suscripciones). */
export async function pushToUsers(userIds, payload, { urgent = false } = {}) {
  if (!userIds.length) return 0
  const subs = db.prepare(`SELECT * FROM push_subs WHERE user_id IN (${userIds.map(() => '?').join(',')})`).all(...userIds)
  const body = JSON.stringify(payload)
  const results = await Promise.allSettled(subs.map((s) =>
    webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
      TTL: urgent ? 3600 : 6 * 3600,
      urgency: urgent ? 'high' : 'normal',
    }).catch((err) => {
      // 404/410: el dispositivo ya no existe o revocó el permiso.
      if (err.statusCode === 404 || err.statusCode === 410) removeSubscription(s.endpoint)
      else console.warn('Push falló', err.statusCode ?? '', err.body ?? err.message)
      throw err
    })))
  return results.filter((r) => r.status === 'fulfilled').length
}
