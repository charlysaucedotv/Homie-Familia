import { useState } from 'react'
import { api } from '../api'
import type { FamilyState, User } from '../types'

export function FamilySetup({ user, onDone, onLogout }: { user: User; onDone: (s: FamilyState) => void; onLogout: () => void }) {
  const [familyName, setFamilyName] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)

  const run = (p: Promise<FamilyState>) => p.then(onDone).catch((e) => setError(e.message))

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
          <button className="primary" onClick={() => run(api('/family/join', { body: { code } }))}>Unirme</button>
        </div>
        {error && <p className="error">{error}</p>}
        <button className="link" onClick={onLogout}>Cerrar sesión</button>
      </div>
    </div>
  )
}
