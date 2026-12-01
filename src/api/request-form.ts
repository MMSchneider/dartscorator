import { raw, type Request } from "express";
import { HttpError } from "../server/http-error.js";

export const smallFormBody = raw({
  type: ["application/x-www-form-urlencoded", "multipart/form-data"], limit: "64kb",
});

export async function formFields(request: Request): Promise<Map<string, string>> {
  const fields = new Map<string, string>();
  const type = request.get("content-type");
  if (request.method !== "POST" || !type || !Buffer.isBuffer(request.body)) return fields;
  const form = await new globalThis.Request("http://localhost", {
    method: "POST",
    headers: { "Content-Type": type },
    body: Uint8Array.from(request.body),
  }).formData().catch(() => { throw new HttpError(400, "Invalid form data"); });
  for (const [field, value] of form) {
    if (typeof value === "string") fields.set(field, value);
  }
  return fields;
}

export function queryField(request: Request, name: string): string | undefined {
  const value = request.query[name];
  const last = Array.isArray(value) ? value.at(-1) : value;
  return typeof last === "string" ? last : undefined;
}
