// Envío de correos (recuperar contraseña). Se activa con SMTP_URL, p. ej.:
//   SMTP_URL=smtps://usuario:contraseña@smtp.servidor.com:465
//   MAIL_FROM="Homie Familia <no-responder@tu-dominio.com>"
import nodemailer from 'nodemailer'

const transport = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null

export const mailEnabled = () => !!transport && !!process.env.APP_URL

export async function sendMail(to, subject, text) {
  if (!transport) throw new Error('Correo no configurado')
  await transport.sendMail({ from: process.env.MAIL_FROM || 'Homie Familia <no-reply@localhost>', to, subject, text })
}
