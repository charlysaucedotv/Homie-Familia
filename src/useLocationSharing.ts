import { useEffect, useRef, useState } from 'react'
import { api } from './api'

interface BatteryManager { level: number }

/** Comparte la ubicación del dispositivo mientras la app esté abierta. */
export function useLocationSharing(enabled: boolean) {
  const [error, setError] = useState<string | null>(null)
  const [position, setPosition] = useState<GeolocationPosition | null>(null)
  const lastSent = useRef<{ lat: number; lon: number; t: number } | null>(null)

  useEffect(() => {
    if (!enabled || !('geolocation' in navigator)) return

    const send = async (pos: GeolocationPosition) => {
      setPosition(pos)
      setError(null)
      const { latitude: lat, longitude: lon, accuracy, speed } = pos.coords
      const prev = lastSent.current
      // Limita el envío: cada 20 s o si se movió más de ~25 m.
      const moved = prev ? Math.hypot((lat - prev.lat) * 111000, (lon - prev.lon) * 111000 * Math.cos((lat * Math.PI) / 180)) : Infinity
      if (prev && Date.now() - prev.t < 20000 && moved < 25) return
      lastSent.current = { lat, lon, t: Date.now() }
      let battery: number | null = null
      try {
        const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> }
        if (nav.getBattery) battery = Math.round((await nav.getBattery()).level * 100)
      } catch { /* sin API de batería */ }
      api('/location', { body: { lat, lon, acc: accuracy, speed, battery } }).catch((e) => setError(e.message))
    }

    const id = navigator.geolocation.watchPosition(send, (e) => setError(e.message), {
      enableHighAccuracy: true, maximumAge: 10000, timeout: 30000,
    })
    // Reenvío periódico aunque no haya movimiento, para mantener "visto hace…" al día.
    const timer = setInterval(() => navigator.geolocation.getCurrentPosition(send, () => {}, { maximumAge: 60000 }), 60000)
    return () => { navigator.geolocation.clearWatch(id); clearInterval(timer) }
  }, [enabled])

  const unsupported = enabled && !('geolocation' in navigator)
  return { error: unsupported ? 'Este navegador no soporta geolocalización' : error, position }
}
