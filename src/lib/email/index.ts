/**
 * Outgoing email. Sends through Resend when `RESEND_API_KEY` is set;
 * otherwise only logs the would-be email, so local dev, CI and e2e never
 * send mail. Settings are read on every call so tests can change them.
 */
import { Resend } from "resend";

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Resend drops a second send with the same key within 24 h, so a retried
   * notification isn't delivered twice. Pattern: `<event>/<entity-id>`.
   */
  idempotencyKey?: string;
};

export interface EmailSender {
  /** Send one email; throws when it can't be sent. */
  send(email: Email): Promise<void>;
}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** Whether a real sender is configured; an empty value counts as unset. */
export function isEmailEnabled(): boolean {
  return env("RESEND_API_KEY") !== undefined;
}

/** Logs instead of sending: what runs without `RESEND_API_KEY`. */
export const logOnlySender: EmailSender = {
  async send(email) {
    console.info(
      `[email] not sent (RESEND_API_KEY is unset): to=${email.to} subject=${email.subject}`,
    );
  },
};

/** Sends through Resend from `EMAIL_FROM`. */
export function resendSender(apiKey: string, from: string): EmailSender {
  const resend = new Resend(apiKey);
  return {
    async send(email) {
      const { error } = await resend.emails.send(
        { from, to: email.to, subject: email.subject, html: email.html, text: email.text },
        email.idempotencyKey ? { idempotencyKey: email.idempotencyKey } : undefined,
      );
      if (error) throw new Error(`Resend refused the email (${error.name}): ${error.message}`);
    },
  };
}

/** The sender for the current environment. Throws when the key is set without `EMAIL_FROM`. */
export function getEmailSender(): EmailSender {
  const apiKey = env("RESEND_API_KEY");
  if (!apiKey) return logOnlySender;
  const from = env("EMAIL_FROM");
  if (!from) throw new Error("EMAIL_FROM must be set when RESEND_API_KEY is.");
  return resendSender(apiKey, from);
}
