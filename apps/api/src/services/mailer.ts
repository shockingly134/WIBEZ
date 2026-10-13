import { isProduction } from "../env";
import nodemailer from "nodemailer";

/**
 * Sending mail.
 *
 * One interface for Resend, Gmail SMTP and development console delivery.
 *
 * The console transport refuses to run in production. A sign-in code printed to
 * a server log instead of delivered is not a degraded experience, it is a
 * security incident: anybody who can read the logs can sign in as anybody.
 */

export type Mail = {
  to: string;
  subject: string;
  text: string;
};

export interface Mailer {
  readonly name: string;
  send(mail: Mail): Promise<void>;
}

/** Development only. Refuses to exist in production. */
export const consoleMailer: Mailer = {
  name: "console",
  async send(mail) {
    if (isProduction()) {
      throw new Error(
        "The console mailer cannot run in production — a sign-in code in a log file " +
        "is readable by anybody with log access. Configure a real provider.",
      );
    }
    console.log(
      `\n────────── mail (development) ──────────\n` +
      `to:      ${mail.to}\n` +
      `subject: ${mail.subject}\n\n${mail.text}\n` +
      `────────────────────────────────────────\n`,
    );
  },
};

/**
 * Resend, when `RESEND_API_KEY` is set. No SDK — one HTTPS call, and a
 * dependency for that is not worth the supply chain.
 */
function resendMailer(apiKey: string, from: string): Mailer {
  return {
    name: "resend",
    async send(mail) {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text }),
      });
      if (!res.ok) {
        // The body can quote the recipient back, so it is logged, not returned.
        console.error(`[mail] resend rejected the send: ${res.status} ${await res.text()}`);
        throw new Error("Could not send the email");
      }
    },
  };
}

function gmailMailer(user: string, appPassword: string): Mailer {
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: appPassword },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    name: "gmail",
    async send(mail) {
      try {
        await transport.sendMail({
          from: { name: "WIBEZ", address: user },
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
        });
      } catch (error) {
        // Do not log SMTP credentials, message contents or recipient addresses.
        const smtp = error as { code?: string; responseCode?: number };
        console.error(`[mail] gmail SMTP failed: ${smtp.code ?? "unknown"} ${smtp.responseCode ?? ""}`.trim());
        throw new Error("Could not send the email");
      }
    },
  };
}

/**
 * Picked at call time rather than at import, so a test can set the environment
 * and get the transport it asked for.
 */
export function mailer(): Mailer {
  const provider = process.env.MAIL_PROVIDER?.trim().toLowerCase();
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.replace(/\s/g, "");

  if (provider && provider !== "gmail" && provider !== "resend") {
    throw new Error("MAIL_PROVIDER must be gmail or resend.");
  }
  if (provider === "gmail") {
    if (!smtpUser || !smtpPass) throw new Error("Gmail SMTP needs SMTP_USER and SMTP_PASS.");
    return gmailMailer(smtpUser, smtpPass);
  }
  if (provider === "resend" || key || from) {
    if (!key || !from) throw new Error("Resend needs RESEND_API_KEY and MAIL_FROM.");
    return resendMailer(key, from);
  }
  if (smtpUser || smtpPass) {
    if (!smtpUser || !smtpPass) throw new Error("Gmail SMTP needs SMTP_USER and SMTP_PASS.");
    return gmailMailer(smtpUser, smtpPass);
  }

  if (isProduction()) {
    throw new Error(
      "No mail provider is configured. Set MAIL_PROVIDER and its credentials.",
    );
  }
  return consoleMailer;
}

/** The sign-in email. Plain text on purpose: it is six digits. */
export const signInMail = (to: string, code: string, minutes: number, purpose: "registration" | "recovery" = "registration"): Mail => ({
  to,
  subject: `${code} is your WIBEZ code`,
  text:
    `Your WIBEZ ${purpose === "recovery" ? "password recovery" : "email verification"} code is ${code}.\n\n` +
    `It expires in ${minutes} minutes and can be used once.\n\n` +
    `If you didn't ask for this, you can ignore it — nobody can get in without the code.\n`,
});
