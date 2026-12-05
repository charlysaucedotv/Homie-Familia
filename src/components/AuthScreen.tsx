import { useState, type FormEvent } from 'react'
import { api, setToken } from '../api'
import type { User } from '../types'

type Mode = 'login' | 'register' | 'forgot'

export function AuthScreen({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<Mode>('login')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [accept, setAccept] = useState(false)
  const [code, setCode] = useState('')
  const [need2fa, setNeed2fa] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const go = (m: Mode) => { setMode(m); setError(null); setInfo(null); setNeed2fa(false); setCode('') }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null); setInfo(null)
    try {
      if (mode === 'forgot') {
        await api('/password/forgot', { body: { login: username } })
        setInfo('Si la cuenta tiene un correo registrado, te enviamos un enlace para crear una contraseña nueva. Revisa también la carpeta de spam.')
        return
      }
      const res = await api<{ token: string; user: User }>(mode === 'login' ? '/login' : '/register', {
        body: mode === 'login'
          ? { username, password, ...(need2fa ? { code } : {}) }
          : { name, username, password, email: email || undefined, acceptTerms: accept },
      })
      setToken(res.token)
      onAuth(res.user)
    } catch (err) {
      const e2 = err as Error & { data?: { need2fa?: boolean } }
      if (e2.data?.need2fa) setNeed2fa(true)
      setError(e2.message)
    } finally { setBusy(false) }
  }

  return (
    <div className="center-screen">
      <form className="card" onSubmit={submit}>
        <h1 className="brand">🏠 Homie Familia</h1>
        <p className="muted">Tu familia, siempre cerca.</p>
        {mode !== 'forgot' && (
          <div className="tabs">
            <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => go('login')}>Entrar</button>
            <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => go('register')}>Crear cuenta</button>
          </div>
        )}
        {mode === 'forgot' && <h3>Recuperar contraseña</h3>}
        {mode === 'register' && (
          <label>Tu nombre<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Mamá, Carlos…" required /></label>
        )}
        <label>{mode === 'forgot' ? 'Usuario o correo' : 'Usuario'}
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required />
        </label>
        {mode !== 'forgot' && (
          <label>Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} required /></label>
        )}
        {mode === 'login' && need2fa && (
          <label>Código de verificación
            <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456 o código de respaldo" autoFocus required />
          </label>
        )}
        {mode === 'register' && (
          <>
            <label>Correo (opcional, para recuperar tu contraseña)
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" />
            </label>
            <label className="switch small">
              <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
              <span>Acepto los <a href="/terminos" target="_blank">Términos</a> y el <a href="/privacidad" target="_blank">Aviso de Privacidad</a>. Entiendo que mi familia en Homie verá mi ubicación.</span>
            </label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        {info && <p className="small">{info}</p>}
        <button className="primary" disabled={busy || (mode === 'register' && !accept)}>
          {mode === 'login' ? 'Entrar' : mode === 'register' ? 'Crear cuenta' : 'Enviar enlace'}
        </button>
        {mode === 'login' && <button type="button" className="link small" onClick={() => go('forgot')}>¿Olvidaste tu contraseña?</button>}
        {mode === 'forgot' && <button type="button" className="link small" onClick={() => go('login')}>← Volver</button>}
        <p className="muted small legal-links"><a href="/privacidad">Privacidad</a> · <a href="/terminos">Términos</a></p>
      </form>
    </div>
  )
}

/** /restablecer?token=… — página del enlace que llega por correo. */
export function ResetPasswordPage() {
  const token = new URLSearchParams(window.location.search).get('token') || ''
  const [password, setPassword] = useState('')
  const [done, setDone] = useState<{ username: string; need2fa: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try { setDone(await api('/password/reset', { body: { token, password } })) } catch (err) { setError((err as Error).message) }
  }
  return (
    <div className="center-screen">
      <form className="card" onSubmit={submit}>
        <h1 className="brand">🔑 Nueva contraseña</h1>
        {done ? (
          <>
            <p>✅ Listo. Ya puedes entrar con el usuario <b>{done.username}</b> y tu contraseña nueva.{done.need2fa ? ' También te pediremos tu código de verificación.' : ''}</p>
            <p className="muted small">Si usas OwnTracks con tu contraseña de Homie, cámbiala también ahí.</p>
            <a className="button primary" href="/">Ir a Homie</a>
          </>
        ) : (
          <>
            <label>Contraseña nueva (mín. 8)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} autoComplete="new-password" required /></label>
            {error && <p className="error">{error}</p>}
            <button className="primary">Guardar</button>
          </>
        )}
      </form>
    </div>
  )
}

/** Cuentas creadas antes de que existieran los términos: los aceptan una vez. */
export function TermsGate({ user, onAccepted, onLogout }: { user: User; onAccepted: (u: User) => void; onLogout: () => void }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="center-screen">
      <div className="card">
        <h1 className="brand">Hola, {user.name} 👋</h1>
        <p>Actualizamos Homie para que sea más seguro. Antes de seguir, revisa y acepta:</p>
        <ul className="small">
          <li><a href="/terminos" target="_blank">Términos y Condiciones</a></li>
          <li><a href="/privacidad" target="_blank">Aviso de Privacidad</a></li>
        </ul>
        <p className="small muted">En resumen: tu ubicación sólo la ve tu familia en Homie, nunca se vende ni se usa para anuncios, y puedes pausarla, descargar tus datos o borrar tu cuenta cuando quieras.</p>
        {error && <p className="error">{error}</p>}
        <button className="primary" onClick={() => api<{ user: User }>('/me/accept-terms', { body: {} }).then((r) => onAccepted(r.user)).catch((e) => setError(e.message))}>Acepto</button>
        <button className="link" onClick={onLogout}>Cerrar sesión</button>
      </div>
    </div>
  )
}
