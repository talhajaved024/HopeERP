import nodemailer, { type Transporter } from "nodemailer";
import { getEnv } from "../config/env";
import { logger, maskEmail } from "./logger";

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  attachments?: MailAttachment[];
}

/** Delivers one message. Called only by the email job (`jobs/email.worker.ts`), never by a request. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/**
 * Gmail (GMAIL_USER and GMAIL_APP_PASSWORD) when set, else SMTP_URL. Without either (allowed
 * outside production) messages are dropped with a warning. Bodies are
 * never logged because they carry single-use tokens.
 */
const notConfigured: Mailer = {
  async send(mail) {
    logger.warn(
      { to: maskEmail(mail.to), subject: mail.subject },
      "SMTP_URL is not set; message dropped",
    );
  },
};

const TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 };

/** "HOPE Club <no-reply@x>" → "HOPE Club"; a bare address → undefined. */
export function displayNameOf(mailFrom: string): string | undefined {
  const match = /^\s*"?([^"<]+?)"?\s*</.exec(mailFrom);
  return match?.[1]?.trim() || undefined;
}

function smtpMailer(transport: Transporter, from: string | { name: string; address: string }): Mailer {
  return {
    async send(mail) {
      await transport.sendMail({
        from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        attachments: mail.attachments,
      });
    },
  };
}

let current: Mailer | undefined;

export function getMailer(): Mailer {
  if (!current) {
    const env = getEnv();
    if (env.gmail) {
      // Gmail's SMTP server with an app password, over TLS from the start (port 465).
      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: env.gmail.user, pass: env.gmail.appPassword },
        ...TIMEOUTS,
      });
      current = smtpMailer(transport, { name: displayNameOf(env.mailFrom) ?? env.org.name, address: env.gmail.user });
    } else if (env.smtpUrl) {
      current = smtpMailer(nodemailer.createTransport({ url: env.smtpUrl, ...TIMEOUTS }), env.mailFrom);
    } else {
      current = notConfigured;
    }
  }
  return current;
}

/** Swapped by tests to capture outgoing mail. */
export function setMailer(mailer: Mailer): void {
  current = mailer;
}
