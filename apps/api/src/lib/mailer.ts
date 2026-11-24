import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let transport: Transporter | null = null;
if (env.SMTP_URL) transport = nodemailer.createTransport(env.SMTP_URL);

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Sends email via SMTP when configured; otherwise logs the message (development), so flows such as
 * invitations remain testable without an email provider. Failures never break the calling request.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (!transport) {
    logger.info({ to: mail.to, subject: mail.subject, text: mail.text }, 'mail (SMTP not configured)');
    return;
  }
  try {
    await transport.sendMail({ from: env.MAIL_FROM, ...mail });
  } catch (err) {
    logger.error({ err, to: mail.to }, 'failed to send mail');
  }
}
