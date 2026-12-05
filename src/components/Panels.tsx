import { useEffect, useState } from 'react'
import { api, initials, timeAgo } from '../api'
import { statusText } from '../status'
import { disablePush, enablePush, getPushStatus, pushIsIOS, type PushStatus } from '../push'
import type { FamilyState, Member, Place, User } from '../types'

export function MembersPanel({ state, me, selectedId, onSelect }: { state: FamilyState; me: User; selectedId: number | null; onSelect: (m: Member) => void }) {
  return (
    <ul className="list">
      {state.members.map((m) => {
        const loc = m.location
        return (
          <li key={m.id} className={m.id === selectedId ? 'selected' : ''} onClick={() => onSelect(m)}>
            <div className="avatar" style={{ background: m.color }}>{initials(m.name)}</div>
            <div className="grow">
              <strong>{m.name}{m.id === me.id && ' (tú)'}</strong>
              <div className="muted small">{statusText(m)}{m.location ? ` · ${timeAgo(m.location.ts)}` : ''}</div>
            </div>
            {loc?.battery != null && <span className={`battery ${loc.battery <= 20 ? 'low' : ''}`}>🔋{loc.battery}%</span>}
          </li>
        )
      })}
    </ul>
  )
}

interface PlacesProps {
  state: FamilyState
  draft: { lat: number; lon: number; radius: number } | null
  setDraft: (d: { lat: number; lon: number; radius: number } | null) => void
  pickingOnMap: boolean
  setPickingOnMap: (b: boolean) => void
  myPosition: GeolocationPosition | null
  onState: (s: FamilyState) => void
  onFocus: (p: Place) => void
}

export function PlacesPanel({ state, draft, setDraft, pickingOnMap, setPickingOnMap, myPosition, onState, onFocus }: PlacesProps) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const radius = draft?.radius ?? 150

  const save = async () => {
    if (!draft || !name.trim()) { setError('Escribe un nombre y elige la ubicación'); return }
    try {
      onState(await api<FamilyState>('/places', { body: { name, ...draft } }))
      setName(''); setDraft(null); setPickingOnMap(false); setError(null)
    } catch (e) { setError((e as Error).message) }
  }

  return (
    <div>
      <ul className="list">
        {state.places.length === 0 && <li className="muted">Aún no hay lugares. Agrega “Casa”, “Escuela”, “Trabajo”… y recibirás avisos de llegada y salida.</li>}
        {state.places.map((p) => (
          <li key={p.id} onClick={() => onFocus(p)}>
            <div className="avatar place">📍</div>
            <div className="grow"><strong>{p.name}</strong>
              <div className="muted small">Radio {Math.round(p.radius)} m · {state.members.filter((m) => m.inPlaces.includes(p.id)).map((m) => m.name).join(', ') || 'nadie ahora'}</div>
            </div>
            <button className="icon" title="Eliminar" onClick={(e) => { e.stopPropagation(); if (confirm(`¿Eliminar “${p.name}”?`)) api<FamilyState>(`/places/${p.id}`, { method: 'DELETE' }).then(onState) }}>🗑️</button>
          </li>
        ))}
      </ul>
      <div className="form">
        <h3>Nuevo lugar</h3>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre (Casa, Escuela…)" />
        <div className="row">
          <button disabled={!myPosition} onClick={() => myPosition && setDraft({ lat: myPosition.coords.latitude, lon: myPosition.coords.longitude, radius })}>📍 Mi ubicación</button>
          <button className={pickingOnMap ? 'active' : ''} onClick={() => setPickingOnMap(!pickingOnMap)}>🗺️ {pickingOnMap ? 'Toca el mapa…' : 'Elegir en mapa'}</button>
        </div>
        <label className="small">Radio: {radius} m
          <input type="range" min={50} max={1000} step={25} value={radius} onChange={(e) => draft && setDraft({ ...draft, radius: Number(e.target.value) })} disabled={!draft} />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" onClick={save} disabled={!draft}>Guardar lugar</button>
      </div>
    </div>
  )
}

export function AlertsPanel({ state }: { state: FamilyState }) {
  const icon: Record<string, string> = { arrive: '🟢', leave: '🟠', sos: '🚨', join: '👋', 'leave-family': '🚪', battery: '🪫', speed: '🚗', checkin: '✅', help: '⚠️', stopped: '🚦', late: '⏰', overdue: '⏰', journey: '🚌', 'journey-done': '✅' }
  return (
    <ul className="list">
      {state.events.length === 0 && <li className="muted">Sin alertas por ahora.</li>}
      {state.events.map((e) => (
        <li key={e.id} className={['sos', 'help', 'late', 'overdue'].includes(e.type) ? 'sos' : ''}>
          <span className="event-icon">{icon[e.type] ?? '•'}</span>
          <div className="grow">{e.message}<div className="muted small">{new Date(e.ts).toLocaleString()}</div></div>
        </li>
      ))}
    </ul>
  )
}

export function SettingsPanel({ state, me, onMe, onState, onLeft, onLogout }: {
  state: FamilyState; me: User; onMe: (u: User) => void; onState: (s: FamilyState) => void; onLeft: () => void; onLogout: () => void
}) {
  const [copied, setCopied] = useState(false)
  const origin = window.location.origin
  const share = async () => {
    const text = `Únete a “${state.family.name}” en Homie Familia: ${origin}  — código: ${state.family.inviteCode}`
    if (navigator.share) await navigator.share({ text }).catch(() => {})
    else { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  }
  return (
    <div className="settings">
      <NotificationsSection />
      <section>
        <h3>{state.family.name}</h3>
        <p className="muted small">Código de invitación</p>
        <div className="invite">{state.family.inviteCode}</div>
        <div className="row">
          <button onClick={share}>{copied ? '¡Copiado!' : '📤 Compartir invitación'}</button>
          <button onClick={() => confirm('El código anterior dejará de funcionar. ¿Continuar?') && api<FamilyState>('/family/invite/regenerate', { body: {} }).then(onState)}>🔄 Nuevo código</button>
        </div>
      </section>
      <section>
        <label className="switch">
          <input type="checkbox" checked={me.sharing} onChange={(e) => api<{ user: User }>('/me', { method: 'PATCH', body: { sharing: e.target.checked } }).then((r) => onMe(r.user))} />
          Compartir mi ubicación con la familia
        </label>
      </section>
      <section>
        <h3>📱 Rastreo en segundo plano</h3>
        <p className="small">
          El navegador sólo envía tu ubicación con la app abierta. Para rastreo continuo (como Life360), instala la app gratuita
          {' '}<a href="https://owntracks.org" target="_blank" rel="noreferrer">OwnTracks</a> (iOS/Android) y configúrala así:
        </p>
        <ul className="small config">
          <li>Modo: <b>HTTP</b></li>
          <li>URL: <code>{origin}/api/owntracks</code></li>
          <li>Usuario: <code>{me.username}</code> · Contraseña: la de Homie</li>
        </ul>
        <p className="muted small">OwnTracks también mostrará a tu familia dentro de su propio mapa.</p>
      </section>
      <SpeedSection state={state} onState={onState} />
      <PasswordSection username={me.username} />
      <section className="row">
        <button onClick={() => confirm('¿Salir de esta familia?') && api('/family/leave', { body: {} }).then(onLeft)}>🚪 Salir de la familia</button>
        <button onClick={onLogout}>Cerrar sesión</button>
      </section>
    </div>
  )
}

function PasswordSection({ username }: { username: string }) {
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const save = async () => {
    try {
      await api('/me/password', { body: { password } })
      setPassword('')
      setMsg({ ok: true, text: '✅ Contraseña cambiada. Úsala también en OwnTracks.' })
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) }
  }
  return (
    <section>
      <h3>🔑 Mi cuenta</h3>
      <p className="small">Usuario: <code>{username}</code></p>
      <div className="row">
        <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Nueva contraseña (mín. 8)" autoComplete="off" autoCapitalize="none" />
        <button onClick={save} disabled={password.length < 8}>Cambiar</button>
      </div>
      {msg && <p className={msg.ok ? 'small' : 'error'}>{msg.text}</p>}
    </section>
  )
}

function NotificationsSection() {
  const [status, setStatus] = useState<PushStatus | 'loading'>('loading')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => { getPushStatus().then(setStatus).catch(() => setStatus('unsupported')) }, [])
  const run = async (fn: () => Promise<PushStatus>) => {
    setBusy(true); setMsg(null)
    try { setStatus(await fn()) } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }
  const test = async () => {
    const r = await api<{ sent: number }>('/push/test', { body: {} }).catch(() => ({ sent: 0 }))
    setMsg(r.sent ? 'Enviada. Debería llegarte en unos segundos.' : 'No se pudo enviar. Desactiva y vuelve a activar.')
  }
  return (
    <section>
      <h3>🔔 Notificaciones</h3>
      <p className="small">Recibe avisos de llegadas, salidas, SOS, batería baja y exceso de velocidad aunque Homie esté cerrado.</p>
      {status === 'loading' && <p className="muted small">Revisando…</p>}
      {status === 'needs-install' && (
        <div className="notice small">
          En iPhone primero agrega Homie a tu pantalla de inicio:<br />
          1. Abre esta página en <b>Safari</b>.<br />
          2. Toca <b>Compartir</b> (cuadro con flecha ↑) → <b>“Agregar a pantalla de inicio”</b>.<br />
          3. Abre Homie desde el ícono nuevo y vuelve aquí a activar las notificaciones.
        </div>
      )}
      {status === 'unsupported' && <p className="muted small">Este navegador no admite notificaciones.{pushIsIOS() ? ' Necesitas iOS 16.4 o más reciente.' : ''}</p>}
      {status === 'denied' && <p className="error">Bloqueaste las notificaciones. Actívalas en la configuración del teléfono para Homie y recarga.</p>}
      {status === 'off' && <button className="primary" disabled={busy} onClick={() => run(enablePush)}>Activar notificaciones en este teléfono</button>}
      {status === 'on' && (
        <div className="row">
          <span className="status on">● Activadas</span>
          <button onClick={test}>Probar</button>
          <button disabled={busy} onClick={() => run(disablePush)}>Desactivar</button>
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </section>
  )
}

function SpeedSection({ state, onState }: { state: FamilyState; onState: (s: FamilyState) => void }) {
  const [value, setValue] = useState(String(state.family.speedLimit ?? 120))
  const save = (v: number) => api<FamilyState>('/family', { method: 'PATCH', body: { speedLimit: v } }).then(onState).catch((e) => alert(e.message))
  return (
    <section>
      <h3>🚗 Aviso de exceso de velocidad</h3>
      <p className="small">Avisa a la familia si alguien va más rápido que este límite (necesita OwnTracks o la app abierta).</p>
      <div className="row">
        <select value={value} onChange={(e) => { setValue(e.target.value); save(Number(e.target.value)) }}>
          <option value="0">Desactivado</option>
          {[80, 90, 100, 110, 120, 130, 140].map((v) => <option key={v} value={v}>{v} km/h</option>)}
        </select>
      </div>
      <h3>🚦 Aviso de “sin moverse”</h3>
      <p className="small">Si alguien venía en camino y se detiene fuera de un lugar conocido (tráfico, descompostura, sin batería o sin señal), avisa a la familia después de:</p>
      <div className="row">
        <select value={String(state.family.stopAlertMinutes ?? 30)} onChange={(e) =>
          api<FamilyState>('/family', { method: 'PATCH', body: { stopAlertMinutes: Number(e.target.value) } }).then(onState).catch((er) => alert(er.message))}>
          <option value="0">Desactivado</option>
          {[15, 20, 30, 45, 60].map((v) => <option key={v} value={v}>{v} minutos</option>)}
        </select>
      </div>
      <p className="muted small">Consejo: guarda como lugares los sitios donde se quedan seguido (trabajo, escuela, casa de los abuelos) para evitar avisos de más.</p>
    </section>
  )
}
