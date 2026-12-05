import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { api, getToken } from '../api'
import type { FamilyState, User } from '../types'

type Msg = { ok: boolean; text: string } | null
const Note = ({ msg }: { msg: Msg }) => (msg ? <p className={msg.ok ? 'small' : 'error'}>{msg.text}</p> : null)

/** Miembros de la familia: quien administra puede sacar a alguien o pasar la administración. */
export function MembersSection({ state, me, onState }: { state: FamilyState; me: User; onState: (s: FamilyState) => void }) {
  const isOwner = state.family.ownerId === me.id
  const owner = state.members.find((m) => m.id === state.family.ownerId)
  const act = (p: Promise<FamilyState>) => p.then(onState).catch((e) => alert(e.message))
  return (
    <section>
      <h3>👨‍👩‍👧 Quién ve tu ubicación</h3>
      <p className="small">Todas estas personas ven tu ubicación{me.sharing ? '' : ' (ahora está en pausa)'}:</p>
      <ul className="links">
        {state.members.filter((m) => m.id !== me.id).map((m) => (
          <li key={m.id}>
            <span className="grow small">{m.name}{m.id === state.family.ownerId && ' · administra'}</span>
            {isOwner && (
              <>
                <button className="link small" onClick={() => confirm(`¿Pasar la administración de la familia a ${m.name}?`) && act(api('/family/owner', { body: { userId: m.id } }))}>Hacer admin</button>
                <button className="link small danger" onClick={() => confirm(`¿Sacar a ${m.name} de la familia? Dejará de ver sus ubicaciones al instante.`) && act(api(`/family/members/${m.id}/remove`, { body: {} }))}>Sacar</button>
              </>
            )}
          </li>
        ))}
        {state.members.length === 1 && <li className="muted small">Nadie más todavía.</li>}
      </ul>
      {!isOwner && <p className="muted small">Administra la familia: {owner?.name ?? '—'}. Si alguien no debería estar aquí, pídele que lo saque, o sal tú de la familia.</p>}
    </section>
  )
}

/** OwnTracks: con verificación en dos pasos usa una clave propia en lugar de tu contraseña. */
export function OwnTracksSection({ me, onMe }: { me: User; onMe: (u: User) => void }) {
  const [key, setKey] = useState<string | null>(null)
  const origin = window.location.origin
  const create = () => {
    if (me.hasDeviceKey && !confirm('La clave anterior dejará de funcionar en OwnTracks. ¿Crear una nueva?')) return
    api<{ key: string; user: User }>('/me/device-key', { body: {} }).then((r) => { setKey(r.key); onMe(r.user) }).catch((e) => alert(e.message))
  }
  return (
    <section>
      <h3>📱 Rastreo en segundo plano</h3>
      <p className="small">
        El navegador sólo envía tu ubicación con la app abierta. Para rastreo continuo, instala la app gratuita
        {' '}<a href="https://owntracks.org" target="_blank" rel="noreferrer">OwnTracks</a> (iOS/Android) y configúrala así:
      </p>
      <ul className="small config">
        <li>Modo: <b>HTTP</b></li>
        <li>URL: <code>{origin}/api/owntracks</code></li>
        <li>Usuario: <code>{me.username}</code></li>
        <li>Contraseña: {me.twoFactor || me.hasDeviceKey ? <b>tu clave de OwnTracks</b> : 'la de Homie, o mejor una clave de OwnTracks'}</li>
      </ul>
      {key && (
        <div className="notice small">
          Tu clave de OwnTracks (cópiala ahora, no se vuelve a mostrar):<br /><code className="big">{key}</code>
        </div>
      )}
      <button onClick={create}>{me.hasDeviceKey ? '🔄 Nueva clave de OwnTracks' : '🔑 Crear clave de OwnTracks'}</button>
      {me.twoFactor && !me.hasDeviceKey && <p className="error">Con la verificación en dos pasos, OwnTracks necesita una clave de OwnTracks.</p>}
    </section>
  )
}

export function AccountSection({ me, onMe, onLogout }: { me: User; onMe: (u: User) => void; onLogout: () => void }) {
  return (
    <section>
      <h3>🔑 Mi cuenta</h3>
      <p className="small">Usuario: <code>{me.username}</code></p>
      <EmailBox me={me} onMe={onMe} />
      <PasswordBox />
      <TwoFactorBox me={me} onMe={onMe} />
      <h3>🗂️ Mis datos</h3>
      <div className="row">
        <button onClick={exportData}>⬇️ Descargar mis datos</button>
        <button onClick={() => confirm('¿Cerrar la sesión en todos tus otros teléfonos y computadoras?') &&
          api('/me/logout-all', { body: {} }).then(() => alert('Listo: sólo este dispositivo sigue conectado.')).catch((e) => alert(e.message))}>📵 Cerrar otras sesiones</button>
      </div>
      <DeleteBox onDeleted={onLogout} />
    </section>
  )
}

async function exportData() {
  const res = await fetch('/api/me/export', { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) { alert('No se pudo descargar. Intenta más tarde.'); return }
  const url = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = url
  a.download = `homie-mis-datos-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function EmailBox({ me, onMe }: { me: User; onMe: (u: User) => void }) {
  const [email, setEmail] = useState(me.email ?? '')
  const [msg, setMsg] = useState<Msg>(null)
  const save = () => api<{ user: User }>('/me', { method: 'PATCH', body: { email } })
    .then((r) => { onMe(r.user); setMsg({ ok: true, text: email ? '✅ Correo guardado.' : 'Correo eliminado.' }) })
    .catch((e) => setMsg({ ok: false, text: e.message }))
  return (
    <>
      <p className="small">Correo para recuperar tu contraseña{me.mailEnabled === false ? ' (la recuperación por correo aún no está activa en este servidor)' : ''}:</p>
      <div className="row">
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" autoCapitalize="none" />
        <button onClick={save} disabled={email === (me.email ?? '')}>Guardar</button>
      </div>
      <Note msg={msg} />
    </>
  )
}

function PasswordBox() {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<Msg>(null)
  const save = async () => {
    try {
      await api('/me/password', { body: { current, password } })
      setCurrent(''); setPassword('')
      setMsg({ ok: true, text: '✅ Contraseña cambiada. Se cerraron tus otras sesiones.' })
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) }
  }
  return (
    <>
      <p className="small">Cambiar contraseña:</p>
      <div className="stack">
        <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Contraseña actual" autoComplete="current-password" />
        <div className="row">
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Contraseña nueva (mín. 8)" autoComplete="new-password" />
          <button onClick={save} disabled={!current || password.length < 8}>Cambiar</button>
        </div>
      </div>
      <Note msg={msg} />
    </>
  )
}

function TwoFactorBox({ me, onMe }: { me: User; onMe: (u: User) => void }) {
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [msg, setMsg] = useState<Msg>(null)

  useEffect(() => {
    if (!setup) return
    let alive = true
    QRCode.toDataURL(setup.otpauth, { margin: 1, width: 200 }).then((u) => { if (alive) setQr(u) }).catch(() => {})
    return () => { alive = false }
  }, [setup])

  const start = () => api<{ secret: string; otpauth: string }>('/me/2fa/setup', { body: {} }).then((s) => { setSetup(s); setMsg(null) }).catch((e) => setMsg({ ok: false, text: e.message }))
  const enable = () => api<{ backupCodes: string[]; user: User }>('/me/2fa/enable', { body: { code } })
    .then((r) => { setCodes(r.backupCodes); setSetup(null); setQr(null); setCode(''); onMe(r.user) })
    .catch((e) => setMsg({ ok: false, text: e.message }))
  const disable = () => {
    const password = prompt('Para desactivar la verificación en dos pasos escribe tu contraseña:')
    if (!password) return
    api<{ user: User }>('/me/2fa/disable', { body: { password } }).then((r) => { onMe(r.user); setMsg({ ok: true, text: 'Verificación en dos pasos desactivada.' }) }).catch((e) => setMsg({ ok: false, text: e.message }))
  }

  return (
    <div className="twofa">
      <p className="small"><b>🛡️ Verificación en dos pasos</b> — además de tu contraseña, pide un código de 6 números de tu teléfono. Recomendado.</p>
      {codes && (
        <div className="notice small">
          <b>✅ Activada.</b> Guarda estos códigos de respaldo en un lugar seguro (por ejemplo, una captura de pantalla). Cada uno sirve una sola vez si pierdes tu teléfono:
          <div className="codes">{codes.map((c) => <code key={c}>{c}</code>)}</div>
          <button onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>Copiar códigos</button>{' '}
          <button onClick={() => setCodes(null)}>Ya los guardé</button>
        </div>
      )}
      {me.twoFactor && !codes && (
        <div className="row">
          <span className="status on">● Activada</span>
          <span className="muted small">{me.backupCodesLeft} códigos de respaldo</span>
          <button onClick={disable}>Desactivar</button>
        </div>
      )}
      {!me.twoFactor && !setup && <button onClick={start}>Activar verificación en dos pasos</button>}
      {setup && (
        <div className="tool-card">
          <div className="small">
            1. Abre tu app de verificación (en iPhone: <b>Ajustes → Contraseñas</b>; o Google Authenticator / Microsoft Authenticator) y escanea el código, o toca el enlace si estás en el mismo teléfono.
          </div>
          {qr && <img src={qr} alt="Código QR" width={200} height={200} className="qr" />}
          <a className="small" href={setup.otpauth}>Abrir en mi app de verificación</a>
          <div className="muted small">Clave manual: <code>{setup.secret.match(/.{1,4}/g)?.join(' ')}</code></div>
          <div className="small">2. Escribe el código de 6 números que aparece:</div>
          <div className="row">
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={7} />
            <button className="primary" onClick={enable} disabled={code.replace(/\s/g, '').length !== 6}>Activar</button>
            <button onClick={() => { setSetup(null); setQr(null) }}>Cancelar</button>
          </div>
        </div>
      )}
      <Note msg={msg} />
    </div>
  )
}

function DeleteBox({ onDeleted }: { onDeleted: () => void }) {
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<Msg>(null)
  const del = () => {
    if (!confirm('Esto borra para siempre tu cuenta, tu historial de ubicaciones, alertas, viajes y enlaces. ¿Continuar?')) return
    api('/me/delete', { body: { password } }).then(() => { alert('Tu cuenta y tus datos fueron borrados.'); onDeleted() }).catch((e) => setMsg({ ok: false, text: e.message }))
  }
  if (!open) return <button className="link small danger" onClick={() => setOpen(true)}>Borrar mi cuenta…</button>
  return (
    <div className="tool-card danger-card">
      <strong className="small">Borrar mi cuenta y todos mis datos</strong>
      <div className="muted small">Saldrás de tu familia y no se puede deshacer. Si sólo quieres dejar de compartir, mejor pausa tu ubicación.</div>
      <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Tu contraseña" autoComplete="current-password" />
      <div className="row">
        <button className="danger" onClick={del} disabled={!password}>Borrar mi cuenta</button>
        <button onClick={() => setOpen(false)}>Cancelar</button>
      </div>
      <Note msg={msg} />
    </div>
  )
}
