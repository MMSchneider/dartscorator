/*
 * Dart Scorator - Your darts night, on the big screen.
 * Copyright (C) 2026 Mike Schneider
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/** Deliver multipart reports with embedded images and private player recipient lists. */
import { createTransport } from "nodemailer";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { smtpSettings, validMailAddress, type SmtpConfig } from "./mail-settings.js";

/** Image identifiers match cid references in the HTML body. */
export interface ReportMessage {
  subject: string;
  html: string;
  text: string;
  trend?: Buffer;
  images?: { cid: string; content: Buffer }[];
}

function recipients(admin: string, from: string, playerEmails: string[]) {
  const administrator = validMailAddress(admin) ? admin : "";
  const to = administrator || from;
  const bcc = new Map<string, string>();
  for (const raw of playerEmails) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (validMailAddress(email) && key !== administrator.toLowerCase()) bcc.set(key, email);
  }
  if (!bcc.size && to === from) {
    throw new HttpError(500, "There is nobody to send the e-mail to: enter an administrator address on the settings page (Mail) or add e-mail addresses to the players.");
  }
  bcc.delete(to.toLowerCase());
  return { to, bcc: [...bcc.values()] };
}

/** Send only in-memory attachments and return the number of accepted recipients. */
export async function sendSmtpMessage(config: SmtpConfig, message: ReportMessage, to: string, bcc: string[] = [], timeLimit?: number) {
  const timeout = timeLimit ?? 30_000;
  const transport = createTransport({
    host: config.smtp_host,
    port: config.smtp_port,
    secure: config.smtp_secure === "ssl",
    requireTLS: config.smtp_secure === "tls",
    ignoreTLS: config.smtp_secure === "none",
    auth: config.smtp_username ? { user: config.smtp_username, pass: config.smtp_password } : undefined,
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  try {
    const { accepted, rejected } = await transport.sendMail({
      from: { name: config.from_name, address: config.from_email },
      to: { name: "", address: to },
      bcc: bcc.map(address => ({ name: "", address })),
      subject: message.subject.replace(/[\r\n\0]+/g, " "),
      html: message.html,
      text: message.text,
      signal: timeLimit === undefined ? undefined : AbortSignal.timeout(timeLimit),
      attachments: [
        ...(message.trend ? [{ cid: "trend", content: message.trend }] : []),
        ...(message.images ?? []),
      ].map(({ cid, content }) => ({ filename: `${cid}.png`, content, cid, contentType: "image/png" })),
    });
    if (rejected.length) throw new Error("Some recipients were rejected");
    return accepted.length;
  } finally {
    transport.close();
  }
}

export function reportMailer(dataDirectory: string, env: NodeJS.ProcessEnv = process.env) {
  const settings = smtpSettings(dataDirectory, env);
  return async (buildMessage: () => Promise<ReportMessage>, playerEmails: string[]) => {
    const config = await settings.config();
    const host = config.smtp_host.trim();
    const port = config.smtp_port;
    const from = config.from_email.trim();
    if (!host || !port || !from) {
      throw new HttpError(500, "Mail is not set up yet. Enter the mail server on the settings page, tab Mail.");
    }
    if (port < 1 || port > 65535 || !validMailAddress(from)) {
      throw new HttpError(500, "Check the mail server port and sender address on the settings page (Mail).");
    }
    const { to, bcc } = recipients(config.admin_email.trim(), from, playerEmails);
    const message = await buildMessage();
    try {
      return await sendSmtpMessage({ ...config, smtp_host: host, from_email: from }, message, to, bcc);
    } catch (error) {
      log("error", "report-email-delivery-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The report email could not be sent. Check the SMTP settings.");
    }
  };
}
