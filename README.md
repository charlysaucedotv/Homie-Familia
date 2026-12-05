# 🏠 Homie Familia

Tu propio “Life360”: rastreo familiar en tiempo real que **tú alojas**. Sin suscripciones, sin vender tus datos:
la ubicación de tu familia vive sólo en tu servidor.

## Funciones

- 🗺️ **Mapa en vivo** (OpenStreetMap + Leaflet) con la ubicación de cada miembro, actualizada en tiempo real (Socket.IO).
- 👨‍👩‍👧 **Círculo familiar** con código de invitación de 6 letras.
- 📍 **Lugares / geocercas** (Casa, Escuela, Trabajo…) con avisos de **llegada y salida**.
- 🔔 **Notificaciones push** aunque la app esté cerrada (llegadas, salidas, SOS, batería, velocidad).
- 🚨 **Botón SOS** que avisa a toda la familia con tu ubicación (notificación urgente).
- ✅ **“Estoy bien”**: avisa a todos con un toque.
- 🪫 **Aviso de batería baja** (≤ 15 %) antes de que alguien se quede sin teléfono.
- 🚗 **Aviso de exceso de velocidad** con límite configurable por familia.
- 🔋 Batería, velocidad, precisión y “visto hace…” de cada miembro.
- 📋 **Línea de tiempo por persona** (hoy, ayer y 7 días): lugares con hora de llegada y salida, trayectos con duración, distancia y velocidad máxima.
- 🚗 **Estado en vivo**: “En Escuela desde 8:05”, “En camino · 45 km/h” o “Sin moverse desde 17:10 (25 min)”.
- 🚦 **Aviso de “sin moverse”**: si alguien venía en camino y se detiene fuera de un lugar conocido (tráfico, descompostura, sin batería o sin señal).
- ⚠️ **“Tengo un problema”**: aviso no urgente (llanta ponchada, descompostura) con la ubicación.
- 🧭 **Cómo llegar**: abre Google Maps, Waze o Apple Maps con la ruta hasta esa persona.
- 🕗 **Avisos con horario**: “avísame si Yoanni no está en la Escuela a las 8:00 (lunes a viernes)”.
- 🚌 **Viaje vigilado**: “voy a Casa, llego en 40 min”. La familia ve el camino y la hora estimada de llegada; se cierra solo al llegar y, si no llega a tiempo, avisa a todos (y a quien viaja) con su ubicación.
- 🔗 **Enlace temporal**: comparte tu ubicación 1, 4 u 8 horas con alguien que no tiene Homie, sin cuenta; caduca solo y puedes cortarlo cuando quieras.
- ⏸️ Pausar la ubicación cuando quieras.
- 📱 **Rastreo en segundo plano** con la app gratuita [OwnTracks](https://owntracks.org) (iOS/Android).
- 📲 Instalable como app (PWA) desde el navegador del celular.
- 🔐 **Cuentas seguras:** verificación en dos pasos (app autenticadora + códigos de respaldo), recuperar contraseña por correo, cerrar otras sesiones, límite de intentos, sesiones guardadas con hash y cabeceras de seguridad (CSP).
- 🛡️ **Consentimiento y anti-acoso:** antes de unirse se muestra quién verá tu ubicación; quien administra la familia puede sacar a alguien al instante; los avisos con horario se anuncian a toda la familia.
- 📄 **Privacidad:** Aviso de Privacidad y Términos (`/privacidad`, `/terminos`), aceptar términos al registrarse, descargar mis datos y borrar mi cuenta con todos sus datos.
- 💾 **Respaldos diarios** de la base de datos (se guardan los últimos 7).

## Arquitectura

| Parte | Tecnología |
|---|---|
| Cliente | React 19 + TypeScript + Vite, Leaflet / react-leaflet |
| Servidor | Node.js ≥ 22.13, Express 5, Socket.IO |
| Base de datos | SQLite integrado en Node (`node:sqlite`), sin dependencias nativas |
| Despliegue | Docker + Caddy (HTTPS automático) |

```
server/
  index.js   API REST, tiempo real, geocercas, endpoint OwnTracks
  db.js      esquema SQLite
  auth.js    contraseñas (scrypt), sesiones, códigos de invitación
src/
  App.tsx                  pantalla principal y conexión en tiempo real
  useLocationSharing.ts    envía la ubicación del navegador
  components/              login, alta de familia, mapa y paneles
```

## Desarrollo local

```bash
npm install
npm run dev        # servidor en :3001 + Vite en :5173 (con proxy)
```

Abre http://localhost:5173, crea una cuenta, crea tu familia y comparte el código.
(`localhost` cuenta como contexto seguro, así que el GPS funciona sin HTTPS en tu computadora.)

## Ponerlo en producción

> **Importante:** los navegadores sólo entregan la ubicación en sitios **HTTPS**.

### Opción A — Docker (recomendada)

Necesitas un servidor (un VPS de ~5 USD/mes, una Raspberry Pi, etc.) y un dominio apuntando a él.

```bash
echo "DOMAIN=familia.tudominio.com" > .env
docker compose up -d
```

Caddy saca el certificado HTTPS solo. Los datos quedan en el volumen `homie-data`.

### Opción B — Node directo

```bash
npm ci && npm run build
PORT=3001 DATA_DIR=./data npm start
```

y ponlo detrás de un proxy con HTTPS (Caddy, Nginx, Cloudflare Tunnel…).

### Variables de entorno

| Variable | Por defecto | Descripción |
|---|---|---|
| `PORT` | `3001` | Puerto HTTP |
| `DATA_DIR` | `./data` | Carpeta de la base de datos SQLite |
| `RETENTION_DAYS` | `30` | Días que se guarda el historial de ubicaciones |
| `APP_URL` | — | Dirección pública (p. ej. `https://homie.tu-dominio.com`); necesaria para los enlaces de recuperar contraseña |
| `SMTP_URL` | — | Servidor de correo, p. ej. `smtps://usuario:clave@smtp.servidor.com:465`. Sin esto, no se envían correos |
| `MAIL_FROM` | — | Remitente, p. ej. `Homie Familia <no-responder@tu-dominio.com>` |
| `LEGAL_NAME`, `LEGAL_ADDRESS`, `LEGAL_EMAIL` | — | Responsable, domicilio y correo de privacidad que aparecen en el Aviso de Privacidad |
| `LEGAL_UPDATED` | — | Fecha de “última actualización” de los textos legales |
| `BACKUP_DAYS` | `7` | Respaldos diarios a conservar en `DATA_DIR/backups` (0 = sin respaldos) |
| `TZ_DEFAULT` | `America/Mexico_City` | Zona horaria si el teléfono no envía la suya (avisos con horario) |

## Notificaciones push

Se activan en **⚙️ Ajustes → 🔔 Notificaciones**, en cada teléfono.

- **Android (Chrome):** toca “Activar notificaciones”.
- **iPhone (iOS 16.4+):** primero abre Homie en **Safari** → Compartir → **Agregar a pantalla de inicio**, ábrelo desde ese ícono y luego actívalas. Apple sólo permite notificaciones web en apps agregadas a la pantalla de inicio.

Las claves VAPID se generan solas la primera vez y se guardan en la base de datos (`DATA_DIR`). Opcional: `VAPID_SUBJECT` (por defecto un `mailto:` genérico).

## Rastreo en segundo plano (OwnTracks)

Una página web no puede enviar la ubicación con el celular bloqueado. Para eso usa OwnTracks, que es libre y gratuita:

1. Instala **OwnTracks** (App Store / Google Play).
2. Ajustes → Conexión → Modo **HTTP**.
3. URL: `https://familia.tudominio.com/api/owntracks`
4. Usuario y contraseña: los mismos de tu cuenta de Homie.

Sus ubicaciones aparecen en el mapa de Homie con geocercas y alertas, y OwnTracks mostrará a tu familia en su propio mapa.
En Ajustes de la app web verás estos datos ya rellenados para cada persona.

## API (resumen)

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/register`, `/api/login` | Cuenta y sesión (token Bearer) |
| POST | `/api/family`, `/api/family/join` | Crear / unirse con código |
| GET | `/api/family/state` | Miembros, lugares y alertas |
| POST | `/api/location` | Enviar ubicación |
| GET | `/api/history/:userId?hours=24` | Recorrido |
| POST/DELETE | `/api/places` | Geocercas |
| POST | `/api/sos` | Alerta SOS |
| POST | `/api/checkin` | Aviso “Estoy bien” |
| POST | `/api/help` | Aviso “Tengo un problema” (`message` opcional) |
| GET | `/api/timeline/:userId?from=&to=` | Línea de tiempo (estancias y trayectos, máx. 2 días por consulta) |
| PATCH | `/api/family` | Ajustes de familia (`speedLimit` en km/h y `stopAlertMinutes`; 0 = apagado) |
| GET/POST | `/api/push/key`, `/api/push/subscribe`, `/api/push/unsubscribe`, `/api/push/test` | Notificaciones push |
| POST | `/api/owntracks` | Endpoint para OwnTracks (Basic auth) |
| POST/DELETE | `/api/schedules` | Avisos con horario (`userId`, `placeId`, `time` HH:MM, `days` 0-6, `tz`) |
| POST | `/api/journeys` | Iniciar viaje vigilado (`placeId`, `minutes`, `tz`) |
| POST | `/api/journeys/current/arrived\|extend\|cancel` | Terminar, pedir más tiempo (`minutes`) o cancelar |
| GET/POST/DELETE | `/api/share` | Mis enlaces temporales (`minutes`: 5 a 1440) |
| POST | `/api/password/forgot`, `/api/password/reset` | Recuperar contraseña por correo |
| POST | `/api/me/2fa/setup`, `/api/me/2fa/enable`, `/api/me/2fa/disable` | Verificación en dos pasos |
| POST | `/api/me/device-key` | Clave de OwnTracks (obligatoria con dos pasos) |
| POST | `/api/me/logout-all`, `/api/me/delete`, `/api/me/accept-terms` | Cerrar otras sesiones, borrar cuenta, aceptar términos |
| GET | `/api/me/export` | Descargar mis datos (JSON) |
| GET | `/api/family/preview?code=` | Ver la familia antes de unirse |
| POST | `/api/family/members/:id/remove`, `/api/family/owner` | Administración: sacar a alguien, pasar la administración |
| GET | `/api/public/share/:token` | Vista pública del enlace (sin cuenta); página en `/s/:token` |

## Privacidad

- Todo se guarda en tu propio SQLite; no hay servicios de terceros salvo las teselas del mapa de OpenStreetMap.
- Contraseñas con `scrypt`; el historial se borra automáticamente tras `RETENTION_DAYS`.
- Cada persona puede pausar su ubicación desde Ajustes.
