import { useCallback, useEffect, useRef, useState } from 'react'
import { io, type Socket } from 'socket.io-client'
import { api, getToken, setToken } from './api'
import type { FamilyEvent, FamilyState, Member, Place, Schedule, User } from './types'
import { AuthScreen, TermsGate } from './components/AuthScreen'
import { FamilySetup } from './components/FamilySetup'
import { FamilyMap } from './components/FamilyMap'
import { AlertsPanel, MembersPanel, PlacesPanel, SettingsPanel } from './components/Panels'
import { MemberDetail } from './components/MemberDetail'
import { JourneyCard, ShareCard } from './components/SafetyTools'
import { useLocationSharing } from './useLocationSharing'

type Tab = 'family' | 'places' | 'alerts' | 'settings'

// Las notificaciones del sistema llegan por push (service worker); aquí sólo vibramos en caso de SOS.
function notify(e: FamilyEvent) {
  if (e.type === 'sos' && 'vibrate' in navigator) navigator.vibrate([400, 200, 400, 200, 400])
}

export default function App() {
  const [me, setMe] = useState<User | null>(null)
  const [loading, setLoading] = useState(!!getToken())
  const [state, setState] = useState<FamilyState | null>(null)

  const logout = useCallback(() => {
    api('/logout', { body: {} }).catch(() => {})
    setToken(null); setMe(null); setState(null)
  }, [])

  useEffect(() => {
    if (!getToken()) return
    api<{ user: User }>('/me')
      .then(async ({ user }) => {
        setMe(user)
        if (user.familyId) setState(await api<FamilyState>('/family/state'))
      })
      .catch(() => setToken(null))
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <div className="center-screen"><p>Cargando…</p></div>
  if (!me) return <AuthScreen onAuth={async (user) => {
    if (user.familyId) setState(await api<FamilyState>('/family/state').catch(() => null))
    setMe(user)
  }} />
  if (me.termsAccepted === false) return <TermsGate user={me} onAccepted={setMe} onLogout={logout} />
  if (!state) return <FamilySetup user={me} onLogout={logout} onDone={(s) => { setState(s); setMe({ ...me, familyId: s.family.id }) }} />
  return <Home me={me} setMe={setMe} state={state} setState={setState} logout={logout} />
}

function Home({ me, setMe, state, setState, logout }: {
  me: User; setMe: (u: User) => void; state: FamilyState; setState: React.Dispatch<React.SetStateAction<FamilyState | null>>; logout: () => void
}) {
  const [tab, setTab] = useState<Tab>('family')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [flyTarget, setFlyTarget] = useState<[number, number] | null>(null)
  const [history, setHistory] = useState<[number, number][]>([])
  const [fitTarget, setFitTarget] = useState<[number, number][] | null>(null)
  const [draft, setDraft] = useState<{ lat: number; lon: number; radius: number } | null>(null)
  const [picking, setPicking] = useState(false)
  const [toast, setToast] = useState<FamilyEvent | null>(null)
  const [panelOpen, setPanelOpen] = useState(true)
  const [unread, setUnread] = useState(0)
  const [tool, setTool] = useState<'journey' | 'share' | null>(null)
  const socketRef = useRef<Socket | null>(null)
  const tabRef = useRef<Tab>(tab)
  useEffect(() => { tabRef.current = tab }, [tab])
  const { error: geoError, position } = useLocationSharing(me.sharing)

  // Tiempo real
  useEffect(() => {
    const socket = io({ auth: { token: getToken() } })
    socketRef.current = socket
    socket.on('member', (m: Member) => setState((s) => s && ({
      ...s, members: s.members.some((x) => x.id === m.id) ? s.members.map((x) => (x.id === m.id ? m : x)) : [...s.members, m],
    })))
    socket.on('member-removed', ({ id }: { id: number }) => setState((s) => s && ({ ...s, members: s.members.filter((m) => m.id !== id) })))
    socket.on('places', (places: Place[]) => setState((s) => s && ({ ...s, places })))
    socket.on('family', (family: FamilyState['family']) => setState((s) => s && ({ ...s, family })))
    // Te sacaron de la familia (o saliste desde otro teléfono): vuelve a la pantalla inicial.
    socket.on('removed', () => { setState(null); api<{ user: User }>('/me').then((r) => setMe(r.user)).catch(() => {}) })
    socket.on('schedules', (schedules: Schedule[]) => setState((s) => s && ({ ...s, schedules })))
    socket.on('event', (e: FamilyEvent) => {
      setState((s) => s && ({ ...s, events: [e, ...s.events].slice(0, 50) }))
      if (e.userId !== me.id || e.type === 'sos') { setToast(e); notify(e); if (tabRef.current !== 'alerts') setUnread((n) => n + 1) }
    })
    // Al reconectar, refresca todo el estado.
    socket.on('connect', () => api<FamilyState>('/family/state').then(setState).catch(() => {}))
    return () => { socket.disconnect() }
  }, [me.id, setState, setMe])


  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.type === 'sos' ? 15000 : 5000); return () => clearTimeout(t) }, [toast])

  const selectMember = useCallback((m: Member) => {
    setSelectedId(m.id)
    setTab('family')
    setPanelOpen(true)
    if (m.location) setFlyTarget([m.location.lat, m.location.lon])
  }, [])

  const closeMember = () => { setSelectedId(null); setHistory([]) }
  const selectedMember = state.members.find((m) => m.id === selectedId) ?? null
  const meMember = state.members.find((m) => m.id === me.id)

  // Al abrir desde una notificación (/?member=ID) enfoca a esa persona.
  const openedFromLink = useRef(false)
  useEffect(() => {
    if (openedFromLink.current) return
    const id = Number(new URLSearchParams(window.location.search).get('member'))
    const m = id ? state.members.find((x) => x.id === id) : undefined
    if (!m) return
    openedFromLink.current = true
    window.history.replaceState(null, '', '/')
    // eslint-disable-next-line react-hooks/set-state-in-effect
    selectMember(m)
  }, [state.members, selectMember])

  const checkin = () => {
    const c = position?.coords
    api('/checkin', { body: c ? { lat: c.latitude, lon: c.longitude, acc: c.accuracy } : {} })
      .then(() => setToast({ id: -1, userId: me.id, type: 'checkin', placeId: null, message: '✅ Avisaste a tu familia que estás bien', ts: Date.now() }))
      .catch((e) => alert(e.message))
  }

  const help = () => {
    const detail = prompt('¿Qué pasa? (opcional, por ejemplo: "se ponchó la llanta", "se descompuso el carro")')
    if (detail === null) return // canceló
    const c = position?.coords
    api('/help', { body: { message: detail, ...(c ? { lat: c.latitude, lon: c.longitude, acc: c.accuracy } : {}) } })
      .then(() => setToast({ id: -2, userId: me.id, type: 'help', placeId: null, message: '⚠️ Avisaste a tu familia. Verán dónde estás.', ts: Date.now() }))
      .catch((e) => alert(e.message))
  }

  const sos = () => {
    if (!confirm('¿Enviar alerta SOS a toda la familia?')) return
    const c = position?.coords
    api('/sos', { body: c ? { lat: c.latitude, lon: c.longitude, acc: c.accuracy } : {} })
  }

  return (
    <div className={`app ${picking ? 'picking' : ''}`}>
      <FamilyMap
        members={state.members} places={state.places} selectedId={selectedId} flyTarget={flyTarget}
        history={history} draftPlace={draft} fitTarget={fitTarget}
        onSelect={(id) => { const m = state.members.find((x) => x.id === id); if (m) selectMember(m) }}
        onMapClick={picking ? (lat, lon) => { setDraft({ lat, lon, radius: draft?.radius ?? 150 }); setPicking(false); setPanelOpen(true) } : undefined}
      />

      <header className="topbar">
        <strong>🏠 {state.family.name}</strong>
        <span className={`status ${me.sharing ? (geoError ? 'warn' : 'on') : 'off'}`} title={geoError ?? ''}
          onClick={() => geoError && alert(`No se pudo obtener tu ubicación (${geoError}).\n\n` +
            'En iPhone: abre esta página en Safari y, cuando lo pida, toca "Permitir". Si no lo pide: ' +
            'Configuración → Privacidad y seguridad → Localización → Sitios web de Safari → "Al usarse la app" y activa "Ubicación exacta".\n\n' +
            'En Android (Chrome): toca el candado junto a la dirección → Permisos → Ubicación → Permitir.')}>
          {me.sharing ? (geoError ? '⚠️ GPS (toca)' : '● Compartiendo') : '⏸ Pausado'}
        </span>
        <button className="sos" onClick={sos}>SOS</button>
      </header>

      {picking && <div className="hint">Toca el mapa para colocar el lugar</div>}
      {toast && <div className={`toast ${toast.type}`} onClick={() => setToast(null)}>{toast.message}</div>}

      <section className={`panel ${panelOpen ? 'open' : ''}`}>
        <button className="grabber" onClick={() => setPanelOpen(!panelOpen)} aria-label="Mostrar u ocultar panel" />
        <nav className="tabs">
          {([['family', '👨‍👩‍👧 Familia'], ['places', '📍 Lugares'], ['alerts', '🔔 Alertas'], ['settings', '⚙️ Ajustes']] as [Tab, string][]).map(([t, label]) => (
            <button key={t} className={tab === t ? 'active' : ''} onClick={() => { setTab(t); setPanelOpen(true); if (t === 'alerts') setUnread(0) }}>
              {label}{t === 'alerts' && tab !== 'alerts' && unread > 0 && <span className="badge">{unread}</span>}
            </button>
          ))}
        </nav>
        <div className="panel-body">
          {tab === 'family' && (selectedMember ? (
            <MemberDetail member={selectedMember} onBack={closeMember} places={state.places} schedules={state.schedules ?? []}
              onFly={(lat, lon) => { setFlyTarget([lat, lon]); if (window.innerWidth < 700) setPanelOpen(false) }}
              onFit={(pts) => { setFitTarget(pts); if (window.innerWidth < 700) setPanelOpen(false) }}
              onRoute={setHistory}
              onSavePlace={(lat, lon) => { setDraft({ lat, lon, radius: 150 }); setFlyTarget([lat, lon]); setTab('places') }} />
          ) : (
            <>
              <div className="row quick-actions">
                <button className="checkin" onClick={checkin}>✅ Estoy bien</button>
                <button className="help" onClick={help}>⚠️ Tengo un problema</button>
              </div>
              {meMember?.journey ? null : (
                <div className="row quick-actions">
                  <button className={tool === 'journey' ? 'active' : ''} onClick={() => setTool(tool === 'journey' ? null : 'journey')}>🚌 Voy a…</button>
                  <button className={tool === 'share' ? 'active' : ''} onClick={() => setTool(tool === 'share' ? null : 'share')}>🔗 Compartir enlace</button>
                </div>
              )}
              {(meMember?.journey || tool === 'journey') && <JourneyCard me={meMember} state={state} coords={position?.coords} onClose={() => setTool(null)} />}
              {tool === 'share' && <ShareCard me={meMember} coords={position?.coords} onClose={() => setTool(null)} />}
              <MembersPanel state={state} me={me} selectedId={selectedId} onSelect={selectMember} />
              <p className="muted small hint-text">Toca a alguien para ver su día, sus trayectos y cómo llegar.</p>
            </>
          ))}
          {tab === 'places' && (
            <PlacesPanel state={state} draft={draft} setDraft={(d) => { setDraft(d); if (d) setFlyTarget([d.lat, d.lon]) }}
              pickingOnMap={picking} setPickingOnMap={(b) => { setPicking(b); if (b && window.innerWidth < 700) setPanelOpen(false) }}
              myPosition={position} onState={setState} onFocus={(p) => setFlyTarget([p.lat, p.lon])} />
          )}
          {tab === 'alerts' && <AlertsPanel state={state} />}
          {tab === 'settings' && (
            <SettingsPanel state={state} me={me} onMe={setMe} onState={setState} onLogout={logout}
              onLeft={() => { setState(null); setMe({ ...me, familyId: null }) }} />
          )}
        </div>
      </section>
    </div>
  )
}
