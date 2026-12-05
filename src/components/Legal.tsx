import { useEffect, useState } from 'react'

interface LegalInfo { name: string; address: string; email: string; updated: string }

function useLegal() {
  const [info, setInfo] = useState<LegalInfo | null>(null)
  useEffect(() => { fetch('/api/legal').then((r) => r.json()).then(setInfo).catch(() => {}) }, [])
  return info ?? { name: '…', address: '…', email: '…', updated: '' }
}

function Page({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="legal">
      <a href="/" className="small">← Volver a Homie</a>
      <h1>{title}</h1>
      {children}
    </div>
  )
}

/** Aviso de Privacidad integral (borrador: debe revisarlo un abogado antes de publicar la app). */
export function PrivacyPage() {
  const l = useLegal()
  return (
    <Page title="Aviso de Privacidad">
      <p className="muted small">Última actualización: {l.updated}</p>

      <h2>1. Responsable</h2>
      <p><b>{l.name}</b>, con domicilio en {l.address} (“Homie Familia”, “nosotros”), es responsable del tratamiento de tus datos personales. Contacto de privacidad: <b>{l.email}</b>.</p>

      <h2>2. Datos que tratamos</h2>
      <ul>
        <li><b>Cuenta:</b> nombre o apodo, usuario, contraseña (guardada cifrada, nunca la vemos) y, si lo das, correo electrónico.</li>
        <li><b>Ubicación:</b> coordenadas, precisión, velocidad, hora y nivel de batería del teléfono, mientras compartes tu ubicación.</li>
        <li><b>Uso de la app:</b> lugares que guardas, alertas (llegadas, salidas, SOS, “Estoy bien”), viajes vigilados, avisos con horario y enlaces temporales.</li>
        <li><b>Técnicos:</b> dirección IP (para proteger la cuenta contra intentos de acceso) y datos de suscripción a notificaciones.</li>
      </ul>
      <p>La ubicación revela tus rutinas y lugares frecuentes; por eso la tratamos con medidas de seguridad reforzadas. No pedimos datos financieros, biométricos ni de salud.</p>

      <h2>3. Para qué los usamos</h2>
      <p><b>Finalidades necesarias:</b> crear y proteger tu cuenta; mostrar tu ubicación sólo a los miembros de tu familia en Homie (y a quien tú le mandes un enlace temporal); enviar alertas y notificaciones; generar tu línea de tiempo; recuperar tu contraseña; atender solicitudes y cumplir obligaciones legales.</p>
      <p><b>No usamos tus datos para publicidad, no los vendemos y no los compartimos con anunciantes ni con terceros para fines comerciales.</b></p>

      <h2>4. Con quién se comparten</h2>
      <ul>
        <li><b>Tu familia en Homie:</b> ve tu nombre, ubicación, batería, estado y alertas mientras compartas tu ubicación.</li>
        <li><b>Personas con un enlace temporal que tú creas:</b> ven tu nombre, ubicación y batería hasta que el enlace caduque o lo cortes.</li>
        <li><b>Proveedores que nos ayudan a operar</b> (encargados), sólo para prestar el servicio: hospedaje del servidor, envío de correos y servicios de notificaciones de Apple, Google o Mozilla. Algunos pueden estar fuera de México.</li>
        <li><b>Autoridades</b>, únicamente cuando una ley o una orden de autoridad competente lo exija.</li>
      </ul>

      <h2>5. Cuánto tiempo los guardamos</h2>
      <p>El historial de ubicaciones se borra automáticamente a los 30 días. Los datos de tu cuenta se conservan mientras la tengas; al borrarla se eliminan tu cuenta, ubicaciones, alertas, viajes y enlaces. Los respaldos de seguridad se sobrescriben en un máximo de 7 días.</p>

      <h2>6. Tus derechos (ARCO) y cómo ejercerlos</h2>
      <p>Puedes <b>Acceder</b> a tus datos, <b>Rectificarlos</b>, <b>Cancelarlos</b> u <b>Oponerte</b> a su tratamiento, así como revocar tu consentimiento:</p>
      <ul>
        <li>Desde la app (Ajustes → Mi cuenta): descargar tus datos, corregir tu nombre o correo, pausar tu ubicación, salir de la familia o <b>borrar tu cuenta</b>.</li>
        <li>Por correo a <b>{l.email}</b>, indicando tu usuario y tu solicitud. Responderemos en los plazos que marca la ley.</li>
      </ul>
      <p>Si consideras que tus derechos no fueron atendidos, puedes acudir ante la autoridad de protección de datos personales competente.</p>

      <h2>7. Menores de edad</h2>
      <p>Las cuentas de menores de 18 años deben crearse con el consentimiento y la supervisión de su madre, padre o tutor, quien es responsable de explicarles cómo funciona Homie.</p>

      <h2>8. Seguridad</h2>
      <p>Usamos conexiones cifradas (HTTPS), contraseñas y sesiones guardadas con hash, verificación en dos pasos opcional, límites de intentos de acceso y respaldos. Ningún sistema es infalible: protege tu contraseña y avísanos si notas algo raro.</p>

      <h2>9. Almacenamiento en tu teléfono</h2>
      <p>No usamos cookies de rastreo. La app guarda en tu teléfono únicamente tu sesión y la configuración de notificaciones.</p>

      <h2>10. Cambios a este aviso</h2>
      <p>Publicaremos cualquier cambio en esta página y, si es importante, te avisaremos dentro de la app.</p>
    </Page>
  )
}

/** Términos y Condiciones (borrador: debe revisarlo un abogado antes de publicar la app). */
export function TermsPage() {
  const l = useLegal()
  return (
    <Page title="Términos y Condiciones">
      <p className="muted small">Última actualización: {l.updated}</p>

      <h2>1. Qué es Homie Familia</h2>
      <p>Una herramienta para que familias compartan su ubicación entre sí, reciban alertas y se comuniquen en situaciones de riesgo. Al crear una cuenta aceptas estos términos y el <a href="/privacidad">Aviso de Privacidad</a>.</p>

      <h2>2. Uso con consentimiento</h2>
      <ul>
        <li>Sólo puedes ver la ubicación de personas que <b>aceptaron unirse</b> a tu familia en Homie. Cada persona puede pausar su ubicación o salir de la familia en cualquier momento.</li>
        <li><b>Está prohibido</b> usar Homie para vigilar, acosar, controlar o perseguir a alguien sin su conocimiento, instalarlo en el teléfono de otra persona sin su permiso o crear cuentas a nombre de otros. Suspenderemos esas cuentas y, si la ley lo exige, colaboraremos con las autoridades.</li>
        <li>Si eres madre, padre o tutor, eres responsable de las cuentas de tus hijos menores de edad.</li>
      </ul>

      <h2>3. Limitaciones importantes</h2>
      <p>Homie depende del GPS, la batería, la señal y la conexión a internet del teléfono, y de que tengas activos los permisos y notificaciones. <b>La ubicación puede ser imprecisa o no estar disponible, y las alertas pueden retrasarse o no llegar.</b></p>
      <p><b>Homie no es un servicio de emergencias ni sustituye al 911.</b> En una emergencia llama al 911. Homie no garantiza evitar accidentes, delitos ni desapariciones.</p>

      <h2>4. Tu cuenta</h2>
      <p>Eres responsable de mantener segura tu contraseña. Te recomendamos activar la verificación en dos pasos. Puedes borrar tu cuenta en cualquier momento desde Ajustes.</p>

      <h2>5. Servicio</h2>
      <p>Hacemos lo posible por mantener el servicio disponible y seguro, pero se ofrece “tal como está”, sin garantía de funcionamiento ininterrumpido. En la medida que permita la ley, no somos responsables por daños derivados de fallas de ubicación, alertas o disponibilidad.</p>

      <h2>6. Cambios</h2>
      <p>Podemos actualizar estos términos; publicaremos la nueva versión aquí y te avisaremos de cambios importantes.</p>

      <h2>7. Contacto y ley aplicable</h2>
      <p>Dudas: <b>{l.email}</b>. Estos términos se rigen por las leyes de los Estados Unidos Mexicanos.</p>
    </Page>
  )
}
