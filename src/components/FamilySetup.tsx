import { useState } from 'react'
import { api } from '../api'
import type { FamilyState, User } from '../types'

export function FamilySetup({ user, onDone, onLogout }: { user: User; onDone: (s: FamilyState) => void; onLogout: () => void }) {
  const [familyName, setFamilyName] = useState('')
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<{ name: string; members: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = (p: Promise<FamilyState>) => p.then(onDone).catch((e) => setError(e.message))
  const check = () => api<{ name: string; members: string[] }>(`/family/preview?code=${encodeURIComponent(code)}`)
    .then((p) => { setPreview(p); setError(null) })
    .catch((e) => setError(e.message))

  if (preview) {
    return (
      <div className="center-screen">
        <div className="card">
          <h1 className="brand">¿Unirte a “{preview.name}”?</h1>
          <p>Al unirte, <b>{preview.members.join(', ')}</b> {preview.members.length === 1 ? 'verá' : 'verán'} tu ubicación en tiempo real, tu batería y tus alertas, y tú verás la de {preview.members.length === 1 ? 'esa persona' : 'ellos'}.</p>
          <p className="muted small">Puedes pausar tu ubicación o salir de la familia cuando quieras desde Ajustes. Únete sólo si conoces y confías en estas personas.</p>
          {error && <p className="error">{error}</p>}
          <button className="primary" onClick={() => run(api('/family/join', { body: { code } }))}>Sí, unirme</button>
          <button onClick={() => setPreview(null)}>Cancelar</button>
        </div>
      </div>
    )
  }

  return (
    <div className="center-screen">
      <div className="card">
        <h1 className="brand">¡Hola, {user.name}! 👋</h1>
        <p className="muted">Crea un círculo familiar o únete a uno con el código de invitación.</p>
        <h3>Crear familia</h3>
        <div className="row">
          <input value={familyName} onChange={(e) => setFamilyName(e.target.value)} placeholder="Ej. Familia Saucedo" />
          <button className="primary" onClick={() => run(api('/family', { body: { name: familyName } }))}>Crear</button>
        </div>
        <h3>Unirme con código</h3>
        <div className="row">
          <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABC123" maxLength={6} />
          <button className="primary" onClick={check} disabled={code.length < 6}>Continuar</button>
        </div>
        {error && <p className="error">{error}</p>}
        <button className="link" onClick={onLogout}>Cerrar sesión</button>
      </div>
    </div>
  )
}
