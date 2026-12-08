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

import { Router } from "express";
import { mailTimestamp } from "../mail/report-format.js";
import { HttpError } from "../server/http-error.js";
import { log } from "../server/logger.js";
import { mailFormAddress, smtpSettings } from "../services/mail-settings.js";
import { sendSmtpMessage } from "../services/report-smtp.js";
import { formFields, queryField, smallFormBody } from "./request-form.js";

const testMessage = "This is a test e-mail from Dart Scorator.\nIf you can read this, the mail server settings are correct.";

function smtpTestError(code: string | undefined) {
  switch (code) {
    case "EAUTH": return "SMTP authentication failed. Check the user name and password.";
    case "EDNS": return "The SMTP server name could not be resolved.";
    case "ECONNECTION": case "ESOCKET": return "Could not connect to the SMTP server. Check the host, port and encryption.";
    case "ETIMEDOUT": case "EABORT": return "The SMTP test timed out.";
    default: return "The test e-mail could not be sent. Check the SMTP settings.";
  }
}

export function mailSettingsRoutes(dataDirectory: string): Router {
  const router = Router({ caseSensitive: true, strict: true });
  const settings = smtpSettings(dataDirectory);
  router.all("/php/mail_settings.php", smallFormBody, async (request, response) => {
    const form = await formFields(request);
    const action = form.get("action") ?? queryField(request, "action") ?? "get";
    if (action === "get") {
      response.json(await settings.state());
      return;
    }
    if (request.method !== "POST") throw new HttpError(405, "Use POST");
    if (action === "save") {
      response.json({ ok: true, ...await settings.save(form) });
      return;
    }
    if (action === "reset") {
      response.json({ ok: true, ...await settings.reset() });
      return;
    }
    if (action !== "test") throw new HttpError(400, "Unknown action");
    const to = mailFormAddress(form.get("to")?.trim() ?? "", "The test recipient");
    const config = await settings.fromForm(form);
    try {
      await sendSmtpMessage(config, {
        subject: "Dart Scorator - test e-mail",
        text: testMessage,
        html: '<p>This is a test e-mail from <b>Dart Scorator</b>.</p>' +
          '<p>If you can read this, the mail server settings are correct.</p>' +
          `<p style="color:#888">Sent ${mailTimestamp()}</p>`,
      }, to, [], 20_000);
    } catch (error) {
      log("error", "smtp-test-failed", { error: error instanceof Error ? error.name : "Unknown" });
      throw new HttpError(502, smtpTestError((error as NodeJS.ErrnoException).code));
    }
    response.json({ ok: true });
  });
  return router;
}
