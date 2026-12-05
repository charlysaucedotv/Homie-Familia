import { useState, type FormEvent } from 'react'
import { api, setToken } from '../api'
import type { User } from '../types'

export function AuthScreen({ onAuth }: { onAuth: (u: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const res = await api<{ token: string; user: User }>(mode === 'login' ? '/login' : '/register', {
        body: mode === 'login' ? { username, password } : { name, username, password },
      })
      setToken(res.token)
      onAuth(res.user)
    } catch (err) {
      setError((err as Error).message)
    } finally { setBusy(false) }
  }

  return (
    <div className="center-screen">
      <form className="card" onSubmit={submit}>
        <h1 className="brand">🏠 Homie Familia</h1>
        <p className="muted">Tu propio círculo familiar, en tu propio servidor.</p>
        <div className="tabs">
          <button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Entrar</button>
          <button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Crear cuenta</button>
        </div>
        {mode === 'register' && (
          <label>Tu nombre<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Mamá, Carlos…" required /></label>
        )}
        <label>Usuario<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" required /></label>
        <label>Contraseña<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} required /></label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>{mode === 'login' ? 'Entrar' : 'Crear cuenta'}</button>
      </form>
    </div>
  )
}
