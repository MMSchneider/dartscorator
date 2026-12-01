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

import { join } from "node:path";
import { createTransport } from "nodemailer";
import isEmail from "validator/lib/isEmail.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { readJsonFile } from "./json-file.js";
import { legacyIntCast, legacyText } from "./legacy-scalars.js";

export interface ReportMessage {
  subject: string;
  html: string;
  text: string;
  trend?: Buffer;
}

async function loadMailSettings(dataDirectory: string, env: NodeJS.ProcessEnv) {
  const saved = await readJsonFile(join(dataDirectory, "mail_settings.json"));
  return {
    smtp_host: env.SMTP_HOST || "",
    smtp_port: env.SMTP_PORT || "587",
    smtp_secure: env.SMTP_SECURE || "tls",
    smtp_username: env.SMTP_USERNAME || "",
    smtp_password: env.SMTP_PASSWORD || "",
    from_email: env.SMTP_FROM_EMAIL || "",
    from_name: env.SMTP_FROM_NAME || "Dart Scorator",
    admin_email: env.ADMIN_EMAIL || "",
    ...(saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}),
  };
}

function validAddress(address: string): boolean {
  return !/[\r\n\0]/.test(address) && isEmail(address, { allow_utf8_local_part: false, allow_ip_domain: true });
}

function recipients(admin: string, from: string, playerEmails: string[]) {
  const administrator = validAddress(admin) ? admin : "";
  const to = administrator || from;
  const bcc = new Map<string, string>();
  for (const raw of playerEmails) {
    const email = raw.trim();
    const key = email.toLowerCase();
    if (validAddress(email) && key !== administrator.toLowerCase()) bcc.set(key, email);
  }
  if (!bcc.size && to === from) {
    throw new HttpError(500, "There is nobody to send the e-mail to: enter an administrator address on the settings page (Mail) or add e-mail addresses to the players.");
  }
  bcc.delete(to.toLowerCase());
  return { to, bcc: [...bcc.values()] };
}

export function reportMailer(dataDirectory: string, env: NodeJS.ProcessEnv = process.env) {
  return async (buildMessage: () => Promise<ReportMessage>, playerEmails: string[]) => {
    const settings = await loadMailSettings(dataDirectory, env);
    const host = legacyText(settings.smtp_host).trim();
    const port = legacyIntCast(settings.smtp_port);
    const from = legacyText(settings.from_email).trim();
    if (!host || !port || !from) {
      throw new HttpError(500, "Mail is not set up yet. Enter the mail server on the settings page, tab Mail.");
    }
    if (port < 1 || port > 65535 || !validAddress(from)) {
      throw new HttpError(500, "Check the mail server port and sender address on the settings page (Mail).");
    }
    const { to, bcc } = recipients(legacyText(settings.admin_email).trim(), from, playerEmails);
    const message = await buildMessage();
    const security = legacyText(settings.smtp_secure ?? "tls");
    const user = legacyText(settings.smtp_username);
    const transport = createTransport({
      host, port,
      secure: security === "ssl",
      requireTLS: security !== "ssl" && security !== "none" && security !== "",
      ignoreTLS: security === "none" || security === "",
      auth: user ? { user, pass: legacyText(settings.smtp_password) } : undefined,
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 30_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      const { accepted, rejected } = await transport.sendMail({
        from: { name: legacyText(settings.from_name ?? "Dart Scorator"), address: from },
        to: { name: "", address: to },
        bcc: bcc.map(address => ({ name: "", address })),
        subject: message.subject.replace(/[\r\n\0]+/g, " "),
        html: message.html,
        text: message.text,
        attachments: message.trend ? [{ filename: "trend.png", content: message.trend, cid: "trend", contentType: "image/png" }] : [],
      });
      if (rejected.length) throw new Error("Some recipients were rejected");
      return accepted.length;
    } catch (error) {
      log("error", "report-email-delivery-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(500, "The report email could not be sent. Check the SMTP settings.");
    } finally {
      transport.close();
    }
  };
}
