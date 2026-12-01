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

import { mkdir, readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import isEmail from "validator/lib/isEmail.js";
import { HttpError } from "../server/http-error.js";
import { writeJsonFile } from "./json-file.js";
import { legacyIntCast, legacyText } from "./legacy-scalars.js";

const encryptionModes = ["none", "tls", "ssl"] as const;
type Encryption = typeof encryptionModes[number];

export interface SmtpConfig {
  smtp_host: string;
  smtp_port: number;
  smtp_secure: Encryption;
  smtp_username: string;
  smtp_password: string;
  from_email: string;
  from_name: string;
  admin_email: string;
}

function isEncryption(value: string): value is Encryption {
  return encryptionModes.some(mode => mode === value);
}

export function validMailAddress(address: string): boolean {
  return Buffer.byteLength(address) <= 254 && !/[\r\n\0]/.test(address) &&
    isEmail(address, { allow_utf8_local_part: false, allow_ip_domain: true });
}

export function mailFormAddress(value: string, label: string, required = true): string {
  if ((!value && !required) || validMailAddress(value)) return value;
  throw new HttpError(400, `${label} is not a valid e-mail address`);
}

function defaults(env: NodeJS.ProcessEnv) {
  const value = (key: string) => env[key] !== "0" ? env[key] || undefined : undefined;
  return {
    smtp_host: value("SMTP_HOST"), smtp_port: value("SMTP_PORT"), smtp_secure: value("SMTP_SECURE"),
    smtp_username: value("SMTP_USERNAME"), smtp_password: value("SMTP_PASSWORD"),
    from_email: value("SMTP_FROM_EMAIL"), from_name: value("SMTP_FROM_NAME"), admin_email: value("ADMIN_EMAIL"),
  };
}

function normalize(input: Record<keyof SmtpConfig, unknown>): SmtpConfig {
  const secure = legacyText(input.smtp_secure ?? "tls");
  return {
    smtp_host: legacyText(input.smtp_host), smtp_port: legacyIntCast(input.smtp_port ?? 587),
    smtp_secure: isEncryption(secure) ? secure : secure === "" ? "none" : "tls",
    smtp_username: legacyText(input.smtp_username), smtp_password: legacyText(input.smtp_password),
    from_email: legacyText(input.from_email), from_name: legacyText(input.from_name ?? "Dart Scorator"),
    admin_email: legacyText(input.admin_email),
  };
}

async function savedSettings(file: string) {
  const text = await readFile(file, "utf8").catch(() => undefined);
  const exists = text !== undefined || await stat(file).then(info => info.isFile()).catch(() => false);
  let values: Record<string, unknown> = {};
  if (text !== undefined) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") values = parsed;
    } catch {
      // Older installations can have a malformed settings file. Use the defaults until it is replaced.
    }
  }
  return { exists, values };
}

const badCredential = (value: string) => Buffer.byteLength(value) > 255 || /[\r\n\0]/.test(value);

function configFromForm(form: Map<string, string>, existing: SmtpConfig): SmtpConfig {
  const field = (name: string) => form.get(name)?.trim() ?? "";
  const host = field("host");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(host)) {
    throw new HttpError(400, "Enter the host name or IP address of the mail server");
  }
  const port = legacyIntCast(field("port"));
  if (port < 1 || port > 65535) throw new HttpError(400, "The port must be between 1 and 65535");
  const secure = field("secure");
  if (!isEncryption(secure)) throw new HttpError(400, "Unknown encryption");
  const username = form.get("username") ?? "";
  const password = form.get("password") ?? "";
  if (badCredential(username) || badCredential(password)) {
    throw new HttpError(400, "The user name or password contains invalid characters");
  }
  const name = field("from_name");
  if (Buffer.byteLength(name) > 100 || /[\r\n\0]/.test(name)) {
    throw new HttpError(400, "The sender name is too long or contains invalid characters");
  }
  return {
    smtp_host: host, smtp_port: port, smtp_secure: secure, smtp_username: username,
    smtp_password: username ? password || (username === existing.smtp_username ? existing.smtp_password : "") : "",
    from_email: mailFormAddress(field("from_email"), "The sender address"), from_name: name || "Dart Scorator",
    admin_email: mailFormAddress(field("admin_email"), "The administrator address", false),
  };
}

type SettingsSource = "saved" | "default" | "none";

function publicState(config: SmtpConfig, source: SettingsSource, saved: boolean) {
  return { settings: {
    host: config.smtp_host, port: config.smtp_port, secure: config.smtp_secure, username: config.smtp_username,
    from_email: config.from_email, from_name: config.from_name, admin_email: config.admin_email,
    password_set: config.smtp_password !== "",
  }, source, saved };
}

export function smtpSettings(dataDirectory: string, env: NodeJS.ProcessEnv = process.env) {
  const file = join(dataDirectory, "mail_settings.json");
  const defaultConfig = defaults(env);
  const fallback = normalize(defaultConfig);
  const defaultSource = fallback.smtp_host ? "default" : "none";
  let pendingWrite: Promise<unknown> = Promise.resolve();

  function write<T>(operation: () => Promise<T>): Promise<T> {
    const result = pendingWrite.then(operation, operation);
    pendingWrite = result;
    return result;
  }

  async function load() {
    const { values, exists } = await savedSettings(file);
    const source: SettingsSource = Object.keys(values).length ? "saved" : defaultSource;
    return { config: normalize({ ...defaultConfig, ...values }), exists, source };
  }

  return {
    async config() { return (await load()).config; },
    async state() {
      const { config, source, exists } = await load();
      return publicState(config, source, exists);
    },
    async fromForm(form: Map<string, string>) { return configFromForm(form, (await load()).config); },
    save(form: Map<string, string>) {
      return write(async () => {
        const config = configFromForm(form, (await load()).config);
        try {
          await mkdir(dataDirectory, { recursive: true, mode: 0o775 });
          await writeJsonFile(file, config, 2);
        } catch {
          throw new HttpError(500, "Cannot save the mail settings (no write permission for the data folder)");
        }
        return publicState(config, "saved", true);
      });
    },
    reset() {
      return write(async () => {
        try {
          if ((await savedSettings(file)).exists) await unlink(file);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new HttpError(500, "Cannot delete the saved settings");
        }
        return publicState(fallback, defaultSource, false);
      });
    },
  };
}
